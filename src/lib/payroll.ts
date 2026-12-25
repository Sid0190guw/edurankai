// src/lib/payroll.ts — SALARY STRUCTURE AS CONFIGURED COMPONENTS, and the payroll run that uses them.
//
// =================================================================================================
// WHY THIS FILE EXISTS, AND WHAT IT DELIBERATELY REFUSES TO DO
// =================================================================================================
//
// /admin/hr/payroll/index.astro computed every payslip from statutory rates WRITTEN INTO THE CODE:
//
//     const pfEmployee = Math.min(basic * 0.12, 1800);            // "PF: 12% ... capped at 1800"
//     const esicEmployee = gross < 21000 ? gross * 0.0075 : 0;    // "ESIC: 0.75% if gross < 21000"
//     let professionalTax = 0;                                     // "(Karnataka/Maharashtra standard)"
//     if (gross > 15000) professionalTax = 200;
//
// and src/lib/hr-payslip.ts then PRINTED those numbers under the labels "PF (Employee 12%)" and
// "ESIC (0.75%)" on a document handed to an employee.
//
// THAT IS A COMPLIANCE CLAIM THIS PRODUCT IS NOT ENTITLED TO MAKE. Provident fund, employees' state
// insurance, professional tax and withholding are jurisdiction-specific, they change, they differ by
// state and by wage band, and this platform operates for people in more than one country. A rate
// frozen in a TypeScript file in 2026 is not the law; it is a guess that looks like the law, printed
// on a payslip, with a percentage next to it.
//
// So this module models them as WHAT THEY ACTUALLY ARE HERE: configurable components whose rates an
// administrator sets, whose labels the administrator writes, and which do not exist at all until
// somebody records them. The catalogue ships EMPTY. There is no seed, no "sensible default", and no
// helper that offers to fill in the four Indian rates — a one-click button that writes 12% / 0.75% /
// Rs 200 would be the same hardcoding with an extra step.
//
// NOTHING IN THIS FILE, AND NOTHING ON ANY SCREEN THAT READS IT, CLAIMS COMPLIANCE. `statutory` on a
// component is a LABELLING flag — it means "the administrator marked this as a statutory line so it
// groups with the others on the payslip" — and it confers no calculation and no correctness.
//
// =================================================================================================
// WHAT IT DOES NOT DUPLICATE
// =================================================================================================
//
//   hr_salary_structures    ALREADY EXISTS (db/hr-schema.sql:186) and is still the source of `basic`,
//                           the currency, and the legacy fixed allowance/deduction columns. No second
//                           salary table is created. Components are ADDITIVE to it.
//   hr_payroll_runs         ALREADY EXISTS. generateRun() writes to it; no second run table.
//   hr_payslips             ALREADY EXISTS, with fixed columns. Still written, so every existing
//                           reader (/portal/payslip/[id], /admin/hr/payslip/[id],
//                           src/lib/hr-wallet.ts creditPayrollRun) keeps working unchanged.
//   src/lib/hr-wallet.ts    IS THE WALLET. Payroll never writes hr_wallet_txn itself; the admin page
//                           calls creditPayrollRun() exactly as it does today.
//   src/lib/audit.ts        IS THE AUDIT LOG. logAudit(), no second one.
//
// TWO NEW TABLES, and each answers a question no existing table can:
//   payroll_components          the component catalogue: code, label, earning or deduction, how it is
//                               calculated, the rate an ADMIN set, the employer share, the gross band
//                               it applies in. There is nowhere in this schema to record "this is how
//                               PF is calculated for us" — hr_salary_structures has a `pf_employee`
//                               NUMBER, which is the computed answer, not the rule.
//   hr_payslip_lines            one row per component on one payslip, so the printed document shows
//                               each component with its own label and rate instead of six hardcoded
//                               column names. hr_payslips cannot grow a column per component.
//
// Per-employee variation lives in payroll_employee_component (an override of value/enabled for one
// person), because TDS is genuinely per-person and a component catalogue with one global TDS number
// would be wrong for everybody.
//
// =================================================================================================
// HOUSE RULES OBSERVED HERE
// =================================================================================================
//   - postgres-js returns PLAIN ARRAYS. rows() below; never `r.rows[0]`.
//   - the real Postgres reason is on e.cause; logFail() logs `e?.cause?.message || e?.message`.
//   - every `const` is declared ABOVE the function that reads it. `const` is not hoisted, and a
//     later declaration has taken pages down on this project.
//   - self-bootstrapping DDL only: CREATE TABLE IF NOT EXISTS / ADD COLUMN IF NOT EXISTS inside an
//     ensureOnce guard that RESETS on failure, so a transient error does not permanently mark the
//     schema as provisioned.
//   - no exception is swallowed in a write path: every writer returns { ok, error } and logs the
//     cause.
import { operatorRun } from '@/lib/schema-bootstrap';
import { db } from '@/lib/db';
import { sql } from 'drizzle-orm';
import { logAudit } from '@/lib/audit';
// LOANS AND BONUSES ARE READ FROM THEIR OWN MODULES, NEVER RECOMPUTED HERE.
//
// src/lib/loans.ts owns the loan agreement and the recovery ledger; src/lib/payroll-bonuses.ts owns
// the award and the payout ledger. This file asks each of them what a person's pay should gain or
// lose this month and records the answer against the payslip it just wrote. It does not query
// hr_salary_loans or hr_bonus_awards directly and it must not start to: a second arithmetic over one
// ledger is how an employee's loan screen and their payslip end up disagreeing by a few hundred
// rupees with no way to say which is wrong.
//
// The dependency runs ONE WAY — payroll imports loans, loans never imports payroll.
import {
  plannedRecoveries,
  recordRecovery,
  syncLoanApprovals,
  closeClearedLoans,
  type LoanCharge,
} from '@/lib/loans';
import { plannedBonuses, recordBonusPayout, type BonusCharge } from '@/lib/payroll-bonuses';
import { round2, sumMoney } from '@/lib/money';

// -------------------------------------------------------------------------------------------------
// MODULE CONSTANTS — all above the functions that use them.
// -------------------------------------------------------------------------------------------------

/** postgres-js resolves to a PLAIN ARRAY, never `{ rows }`. `r.rows[0]` is always a bug here. */
const rows = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows || []));

/** The real Postgres reason lives on `e.cause`; `e.message` is only the SQL that failed. */
const logFail = (tag: string, e: any) =>
  console.error('[payroll] ' + tag, e?.cause?.message || e?.message);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID_RE.test(v);

/** What a person is shown when a write fails. The database's own words go to the log, not to them. */
const WRITE_FAILED = 'Something went wrong saving that. Nothing was changed. Try again in a moment.';

export const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
] as const;

/** Is this component money coming to the employee, or money withheld from them? */
export const COMPONENT_KINDS = ['earning', 'deduction'] as const;
export type ComponentKind = (typeof COMPONENT_KINDS)[number];

export const KIND_LABELS: Record<ComponentKind, string> = {
  earning: 'Earning',
  deduction: 'Deduction',
};

/**
 * HOW ONE COMPONENT IS CALCULATED.
 *
 *   fixed              a flat amount for the month. `value` is that amount.
 *   percent_of_basic   `value` percent of the basic salary.
 *   percent_of_gross   `value` percent of GROSS EARNINGS (basic + every earning component).
 *
 * percent_of_gross IS REFUSED FOR EARNINGS, and saveComponent() says so rather than silently
 * accepting it: an earning that is a percentage of the gross it is itself part of has no fixed point,
 * and the "obvious" reading (percent of the gross so far) makes the answer depend on the order rows
 * happen to come back in. Deductions are computed after gross is final, so there is no such problem.
 */
export const COMPONENT_BASES = ['fixed', 'percent_of_basic', 'percent_of_gross'] as const;
export type ComponentBasis = (typeof COMPONENT_BASES)[number];

export const BASIS_LABELS: Record<ComponentBasis, string> = {
  fixed: 'Fixed amount each month',
  percent_of_basic: 'Percentage of basic',
  percent_of_gross: 'Percentage of gross earnings',
};

/**
 * The legacy columns on hr_salary_structures, carried onto every payslip as components so that an
 * employee whose structure predates this module does not silently lose their allowances.
 *
 * A component in the catalogue with the SAME CODE takes precedence and the legacy column is dropped —
 * that is the migration path: record `hra` as a component, and the column stops being read for
 * everybody.
 *
 * `pf_employee`, `esic_employee` and `professional_tax` are NOT in this list, deliberately and at the
 * cost of changing what a new run computes. Those three columns hold numbers the hardcoded statutory
 * formulas produced; carrying them forward would be carrying the hardcoded rates forward under a new
 * name. `tds` and `other_deductions` ARE carried, because those two were typed in by a human on the
 * salary form rather than computed from a rate.
 */
const LEGACY_EARNINGS: readonly { code: string; column: string; label: string }[] = [
  { code: 'hra', column: 'hra', label: 'House rent allowance' },
  { code: 'da', column: 'da', label: 'Dearness allowance' },
  { code: 'special_allowance', column: 'special_allowance', label: 'Special allowance' },
  { code: 'transport_allowance', column: 'transport_allowance', label: 'Transport allowance' },
  { code: 'medical_allowance', column: 'medical_allowance', label: 'Medical allowance' },
  { code: 'other_allowances', column: 'other_allowances', label: 'Other allowances' },
];

const LEGACY_DEDUCTIONS: readonly { code: string; column: string; label: string }[] = [
  { code: 'tds', column: 'tds', label: 'Tax deducted at source' },
  { code: 'other_deductions', column: 'other_deductions', label: 'Other deductions' },
];

/** Which hr_payslips column, if any, a component code writes to as well as its own line row. */
const LEGACY_PAYSLIP_COLUMN: Record<string, string> = {
  hra: 'hra',
  da: 'da',
  special_allowance: 'special_allowance',
  transport_allowance: 'transport_allowance',
  medical_allowance: 'medical_allowance',
  other_allowances: 'other_allowances',
  pf_employee: 'pf_employee',
  pf: 'pf_employee',
  esic_employee: 'esic_employee',
  esi: 'esic_employee',
  professional_tax: 'professional_tax',
  pt: 'professional_tax',
  tds: 'tds',
  other_deductions: 'other_deductions',
};

const CODE_RE = /^[a-z][a-z0-9_]{1,38}$/;

// ROUNDING IS SHARED, NOT RE-DECLARED — see the import of round2/sumMoney at the top of this file.
//
// What stood here was a local copy of
//   Math.round((Number(n) || 0) * 100) / 100
// which rounds a half paisa the wrong way: 1.005 * 100 is 100.49999999999999 in IEEE754, so it
// answered 1.00 where the decimal value says 1.01, and it did so consistently AGAINST the employee.
// Five other modules carried the identical copy. src/lib/money.ts explains the arithmetic and is now
// the only implementation of it.

// -------------------------------------------------------------------------------------------------
// SCHEMA — self-bootstrapping, and the guard resets on failure.
// -------------------------------------------------------------------------------------------------

let ready: Promise<void> | null = null;

export function ensurePayrollSchema(): Promise<void> {
  if (ready && !operatorRun()) return ready;
  ready = (async () => {
    try {
      await db.execute(sql`CREATE TABLE IF NOT EXISTS payroll_components (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        code TEXT NOT NULL,
        label TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'earning',
        basis TEXT NOT NULL DEFAULT 'fixed',
        employee_value NUMERIC(14,4) NOT NULL DEFAULT 0,
        employer_value NUMERIC(14,4) NOT NULL DEFAULT 0,
        cap_amount NUMERIC(14,2),
        employer_cap_amount NUMERIC(14,2),
        min_gross NUMERIC(14,2),
        max_gross NUMERIC(14,2),
        statutory BOOLEAN NOT NULL DEFAULT false,
        jurisdiction_note TEXT NOT NULL DEFAULT '',
        sort_order INT NOT NULL DEFAULT 100,
        is_active BOOLEAN NOT NULL DEFAULT true,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_by UUID)`);
      await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS payroll_components_code
        ON payroll_components (code)`);

      await db.execute(sql`CREATE TABLE IF NOT EXISTS payroll_employee_component (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        employee_id UUID NOT NULL,
        component_id UUID NOT NULL,
        employee_value NUMERIC(14,4),
        enabled BOOLEAN NOT NULL DEFAULT true,
        note TEXT NOT NULL DEFAULT '',
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_by UUID)`);
      await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS payroll_employee_component_pair
        ON payroll_employee_component (employee_id, component_id)`);

      await db.execute(sql`CREATE TABLE IF NOT EXISTS hr_payslip_lines (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        payslip_id UUID NOT NULL,
        code TEXT NOT NULL,
        label TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'earning',
        basis TEXT NOT NULL DEFAULT 'fixed',
        rate NUMERIC(14,4) NOT NULL DEFAULT 0,
        amount NUMERIC(14,2) NOT NULL DEFAULT 0,
        employer_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
        statutory BOOLEAN NOT NULL DEFAULT false,
        sort_order INT NOT NULL DEFAULT 100,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS hr_payslip_lines_slip
        ON hr_payslip_lines (payslip_id, sort_order)`);
      await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS hr_payslip_lines_slip_code
        ON hr_payslip_lines (payslip_id, code)`);

      // Employer cost is the number a payslip cannot show without it: gross plus every employer
      // share. Additive to the existing table so nothing that reads hr_payslips today changes.
      await db.execute(sql`ALTER TABLE hr_payslips
        ADD COLUMN IF NOT EXISTS employer_cost NUMERIC(14,2) NOT NULL DEFAULT 0`);

      // LOSS OF PAY, PROVISIONED BY THE MODULE THAT WRITES IT. These two columns are in the payslip
      // INSERT in generateRun() below and in db/hr-schema.sql, and the only place they were ever
      // added at runtime was /admin/hr/payroll/index.astro — two ALTERs run on EVERY Create-run POST
      // and both ending in `.catch(() => {})`. A DDL failure there was invisible, and its actual
      // consequence was every payslip in the month landing in generateRun()'s `failed[]` with a
      // message about the INSERT rather than about the column that is missing. Moved here so it runs
      // once behind the same guard as the rest of the schema, and so a failure throws where
      // ensurePayrollSchema() already logs the Postgres cause and resets `ready` for a retry.
      await db.execute(sql`ALTER TABLE hr_payslips
        ADD COLUMN IF NOT EXISTS lop_days NUMERIC(6,2) NOT NULL DEFAULT 0`);
      await db.execute(sql`ALTER TABLE hr_payslips
        ADD COLUMN IF NOT EXISTS lop_deduction NUMERIC(14,2) NOT NULL DEFAULT 0`);

      // =========================================================================================
      // WHAT A RUN COULD NOT DO, KEPT AFTER THE FLASH MESSAGE HAS GONE
      // =========================================================================================
      //
      // generateRun() has always returned `failed` and `ledgerWarnings`, and the payroll console
      // printed them ONCE — in the response to the POST that created the run. Approve and Mark Paid
      // happen on a LATER page load, usually a different day and often a different person, and by
      // then every one of those sentences is gone. The run header says "42 employees" and nothing on
      // the screen where the money is released says a forty-third was left out, or why.
      //
      // These rows are that record: written after the payslips, read beside the Approve and Mark
      // Paid buttons, and deleted by nothing here. Additive table; no existing one is altered.
      await db.execute(sql`CREATE TABLE IF NOT EXISTS hr_payroll_run_notices (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        payroll_run_id UUID NOT NULL,
        employee_id UUID,
        employee_name TEXT NOT NULL DEFAULT '',
        severity TEXT NOT NULL DEFAULT 'warning',
        message TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS hr_payroll_run_notices_run
        ON hr_payroll_run_notices (payroll_run_id, created_at)`);

      // ===========================================================================================
      // THE TWO INVARIANTS generateRun() ALREADY CLAIMS, ASSERTED WHERE THEY CAN ACTUALLY HOLD
      // ===========================================================================================
      //
      // The doc comment on generateRun() says "hr_payroll_runs carries a unique constraint on the
      // period" and its payslip INSERT ends in ON CONFLICT (payroll_run_id, employee_id). Both of
      // those are declared ONLY as inline CONSTRAINTs inside CREATE TABLE IF NOT EXISTS in
      // db/hr-schema.sql — and hr_payroll_runs and hr_payslips PRE-DATE that file (the header of this
      // module says so). On a table that already existed, CREATE TABLE IF NOT EXISTS does nothing at
      // all, so neither constraint was ever created and nothing here added it.
      //
      // What that costs, if they are in fact absent on the live database:
      //   * two Generate clicks landing together both pass the existence read below and both insert a
      //     run. Loan recovery is idempotent on (loan_id, payroll_run_id) and bonus payout on
      //     (bonus_id, payroll_run_id) — but the two run ids DIFFER, so every instalment is recovered
      //     twice and every one-off bonus is paid twice, by the very keys that were supposed to stop it.
      //   * the payslip ON CONFLICT raises 42P10 ("no unique or exclusion constraint matching") for
      //     every employee, so the whole company lands in `failed[]` with a generic message.
      //
      // CREATE UNIQUE INDEX IF NOT EXISTS is the additive, idempotent form: it satisfies ON CONFLICT
      // exactly as a table constraint does, it is a no-op when the constraint is already there, and it
      // drops nothing. Same shape attendance-schema.ts:298 already uses for hr_attendance.
      //
      // EACH IN ITS OWN try/catch, AND NEITHER IS FATAL. If a live table already holds two runs for one
      // month, or two payslips for one employee on one run, the index cannot be built — and a payroll
      // module that refuses to load is worse than one that runs with the pre-existing sequential
      // guards. The failure is logged in full because it means somebody has already been paid twice.
      //
      // TO CHECK BEFORE THIS CAN SUCCEED, if either line below keeps logging (run these yourself; this
      // process never connects to production):
      //   SELECT month, year, COUNT(*) FROM hr_payroll_runs GROUP BY 1,2 HAVING COUNT(*) > 1;
      //   SELECT payroll_run_id, employee_id, COUNT(*) FROM hr_payslips GROUP BY 1,2 HAVING COUNT(*) > 1;
      // Anything returned is a duplicate that has to be netted off by a human before the invariant can
      // be enforced. Nothing here deletes it.
      try {
        await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS hr_payroll_runs_period_uniq
          ON hr_payroll_runs (month, year)`);
      } catch (e: any) {
        console.error('[payroll] could not create the UNIQUE index on hr_payroll_runs (month, year) —'
          + ' there may already be more than one run for a single month, which means loan instalments'
          + ' and bonuses have been recovered or paid more than once:', e?.cause?.message || e?.message);
      }
      try {
        await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS hr_payslips_run_emp_uniq
          ON hr_payslips (payroll_run_id, employee_id)`);
      } catch (e: any) {
        console.error('[payroll] could not create the UNIQUE index on hr_payslips (payroll_run_id,'
          + ' employee_id) — there may already be more than one payslip for an employee on one run:',
          e?.cause?.message || e?.message);
      }
    } catch (e: any) {
      logFail('ensurePayrollSchema', e);
      // RESET, so the next call retries. A guard that stays set after a failure means every later
      // read runs against tables that were never created.
      ready = null;
      throw e;
    }
  })();
  return ready;
}

/**
 * Provision, but never throw into a reader — a read that cannot run returns an empty list.
 *
 * THE FALSE IS LOGGED NOW. This used to be a bare `catch { return false }`: a DDL failure took every
 * component read down to an empty array and left no line anywhere, so "the catalogue could not be
 * provisioned" and "no component has been configured" were the same silence. The boolean is what
 * callers act on; the reason is what a person needs in order to fix it.
 */
async function safeEnsure(): Promise<boolean> {
  try {
    await ensurePayrollSchema();
    return true;
  } catch (e: any) {
    logFail('safeEnsure', e);
    return false;
  }
}

// -------------------------------------------------------------------------------------------------
// THE COMPONENT CATALOGUE
// -------------------------------------------------------------------------------------------------

export interface PayrollComponent {
  id: string;
  code: string;
  label: string;
  kind: ComponentKind;
  basis: ComponentBasis;
  employeeValue: number;
  employerValue: number;
  capAmount: number | null;
  employerCapAmount: number | null;
  minGross: number | null;
  maxGross: number | null;
  statutory: boolean;
  jurisdictionNote: string;
  sortOrder: number;
  isActive: boolean;
}

function mapComponent(r: any): PayrollComponent {
  const num = (v: any): number | null =>
    v === null || v === undefined || v === '' ? null : Number(v);
  return {
    id: String(r?.id ?? ''),
    code: String(r?.code ?? ''),
    label: String(r?.label ?? ''),
    kind: (String(r?.kind) === 'deduction' ? 'deduction' : 'earning'),
    basis: (COMPONENT_BASES.indexOf(r?.basis) >= 0 ? r.basis : 'fixed') as ComponentBasis,
    employeeValue: Number(r?.employee_value) || 0,
    employerValue: Number(r?.employer_value) || 0,
    capAmount: num(r?.cap_amount),
    employerCapAmount: num(r?.employer_cap_amount),
    minGross: num(r?.min_gross),
    maxGross: num(r?.max_gross),
    statutory: r?.statutory === true,
    jurisdictionNote: String(r?.jurisdiction_note ?? ''),
    sortOrder: Number(r?.sort_order) || 100,
    isActive: r?.is_active !== false,
  };
}

/**
 * The outcome of a catalogue read, keeping the difference between "nothing is configured" and "the
 * catalogue could not be read".
 *
 * AN EMPTY CATALOGUE IS A STATEMENT ABOUT SOMEBODY'S PAY. Every statutory deduction in this product
 * lives in payroll_components: with none of them computePay() writes a payslip whose net is the
 * whole gross, and the admin screen prints "No component is configured yet". Both sentences are
 * true of a catalogue nobody has filled in and FALSE of a catalogue that refused to answer — and
 * the second hands an employee more money than they are owed, on a document that says it is right.
 */
export interface ComponentRead {
  /** False when the schema could not be provisioned or the SELECT failed. */
  ok: boolean;
  components: PayrollComponent[];
}

/** Every configured component, carrying whether the read actually happened. */
export async function readComponents(
  opts: { includeInactive?: boolean } = {},
): Promise<ComponentRead> {
  if (!(await safeEnsure())) return { ok: false, components: [] };
  try {
    const activeFilter = opts.includeInactive ? sql`` : sql`WHERE is_active = true`;
    const r = await db.execute(sql`
      SELECT * FROM payroll_components ${activeFilter}
       ORDER BY (kind = 'deduction'), sort_order ASC, label ASC`);
    return { ok: true, components: rows(r).map(mapComponent) };
  } catch (e: any) {
    logFail('listComponents', e);
    return { ok: false, components: [] };
  }
}

/**
 * Every configured component. `includeInactive` for the admin screen; readers want the default.
 *
 * Kept for callers that genuinely cannot act on a failure. Anything that computes money, or that
 * prints a sentence about what is configured, must use readComponents() instead.
 */
export async function listComponents(
  opts: { includeInactive?: boolean } = {},
): Promise<PayrollComponent[]> {
  return (await readComponents(opts)).components;
}

export interface SaveComponentInput {
  id?: string | null;
  code: string;
  label: string;
  kind: string;
  basis: string;
  employeeValue: number;
  employerValue: number;
  capAmount: number | null;
  employerCapAmount: number | null;
  minGross: number | null;
  maxGross: number | null;
  statutory: boolean;
  jurisdictionNote: string;
  sortOrder: number;
  isActive: boolean;
}

export interface WriteResult {
  ok: boolean;
  error?: string;
  id?: string;
}

/**
 * Create or update one component.
 *
 * VALIDATION IS A SENTENCE, NOT A THROW. Every refusal below names what to change; a payroll screen
 * that answers "invalid input" makes somebody guess which of eleven fields it meant.
 */
export async function saveComponent(
  input: SaveComponentInput,
  actorUserId: string | null,
): Promise<WriteResult> {
  const code = String(input?.code || '').trim().toLowerCase();
  const label = String(input?.label || '').trim();
  const kind: ComponentKind = input?.kind === 'deduction' ? 'deduction' : 'earning';
  const basis = (COMPONENT_BASES as readonly string[]).indexOf(String(input?.basis)) >= 0
    ? (String(input.basis) as ComponentBasis)
    : 'fixed';

  if (!CODE_RE.test(code)) {
    return {
      ok: false,
      error: 'The code must be lowercase letters, digits and underscores, start with a letter and be '
        + 'between 2 and 39 characters — for example provident_fund.',
    };
  }
  if (!label) return { ok: false, error: 'Give the component a label. It is printed on the payslip exactly as you write it.' };
  if (kind === 'earning' && basis === 'percent_of_gross') {
    return {
      ok: false,
      error: 'An earning cannot be a percentage of gross, because it would be a percentage of a total '
        + 'it is itself part of. Use a percentage of basic, or a fixed amount.',
    };
  }

  const num = (v: any): number => {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  };
  const optNum = (v: any): number | null => {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : null;
  };

  const employeeValue = num(input?.employeeValue);
  const employerValue = num(input?.employerValue);
  if (employeeValue < 0 || employerValue < 0) {
    return { ok: false, error: 'Rates and amounts cannot be negative. A deduction is entered as a positive number.' };
  }
  if (basis !== 'fixed' && (employeeValue > 100 || employerValue > 100)) {
    return { ok: false, error: 'A percentage cannot be above 100.' };
  }

  const minGross = optNum(input?.minGross);
  const maxGross = optNum(input?.maxGross);
  if (minGross !== null && maxGross !== null && maxGross < minGross) {
    return { ok: false, error: 'The upper gross limit must be at or above the lower one.' };
  }

  const capAmount = optNum(input?.capAmount);
  const employerCapAmount = optNum(input?.employerCapAmount);
  const jurisdictionNote = String(input?.jurisdictionNote || '').trim().slice(0, 500);
  const sortOrder = Math.max(0, Math.min(9999, Math.round(num(input?.sortOrder)) || 100));
  const statutory = input?.statutory === true;
  const isActive = input?.isActive !== false;
  const id = isUuid(input?.id) ? String(input.id) : null;

  try {
    await ensurePayrollSchema();

    // Codes are unique because a payslip line is keyed on the code; two components sharing one code
    // would collide on hr_payslip_lines_slip_code and the second would silently not be written.
    const clash = rows(await db.execute(sql`
      SELECT id FROM payroll_components WHERE code = ${code} LIMIT 1`));
    if (clash.length && String(clash[0].id) !== id) {
      return { ok: false, error: 'A component with the code "' + code + '" already exists. Edit that one, or choose another code.' };
    }

    if (id) {
      const wrote = rows(await db.execute(sql`
        UPDATE payroll_components
           SET code = ${code}, label = ${label}, kind = ${kind}, basis = ${basis},
               employee_value = ${employeeValue}, employer_value = ${employerValue},
               cap_amount = ${capAmount}, employer_cap_amount = ${employerCapAmount},
               min_gross = ${minGross}, max_gross = ${maxGross},
               statutory = ${statutory}, jurisdiction_note = ${jurisdictionNote},
               sort_order = ${sortOrder}, is_active = ${isActive},
               updated_at = NOW(), updated_by = ${actorUserId}::uuid
         WHERE id = ${id}::uuid
        RETURNING id`));
      if (!wrote.length) return { ok: false, error: 'That component no longer exists. Reload the page.' };
      await logAudit({
        userId: actorUserId, action: 'payroll.component.updated', entity: 'payroll_component',
        entityId: id,
        diff: { code, label, kind, basis, employeeValue, employerValue, capAmount, minGross, maxGross, statutory, isActive },
      });
      return { ok: true, id };
    }

    const ins = rows(await db.execute(sql`
      INSERT INTO payroll_components
        (code, label, kind, basis, employee_value, employer_value, cap_amount, employer_cap_amount,
         min_gross, max_gross, statutory, jurisdiction_note, sort_order, is_active, updated_by)
      VALUES
        (${code}, ${label}, ${kind}, ${basis}, ${employeeValue}, ${employerValue}, ${capAmount},
         ${employerCapAmount}, ${minGross}, ${maxGross}, ${statutory}, ${jurisdictionNote},
         ${sortOrder}, ${isActive}, ${actorUserId}::uuid)
      RETURNING id`));
    if (!ins.length) return { ok: false, error: WRITE_FAILED };
    const newId = String(ins[0].id);
    await logAudit({
      userId: actorUserId, action: 'payroll.component.created', entity: 'payroll_component',
      entityId: newId,
      diff: { code, label, kind, basis, employeeValue, employerValue, capAmount, minGross, maxGross, statutory },
    });
    return { ok: true, id: newId };
  } catch (e: any) {
    // NOT SWALLOWED. The cause goes to the log; the caller gets a sentence and an ok:false it must
    // handle. A payroll write that fails silently is a month of wrong pay.
    logFail('saveComponent', e);
    return { ok: false, error: WRITE_FAILED };
  }
}

/** Retire a component without deleting the payslip history that references its code. */
export async function setComponentActive(
  id: string,
  active: boolean,
  actorUserId: string | null,
): Promise<WriteResult> {
  if (!isUuid(id)) return { ok: false, error: 'That component no longer exists. Reload the page.' };
  try {
    await ensurePayrollSchema();
    const wrote = rows(await db.execute(sql`
      UPDATE payroll_components SET is_active = ${active === true}, updated_at = NOW(),
             updated_by = ${actorUserId}::uuid
       WHERE id = ${id}::uuid RETURNING id, code`));
    if (!wrote.length) return { ok: false, error: 'That component no longer exists. Reload the page.' };
    await logAudit({
      userId: actorUserId,
      action: active ? 'payroll.component.reactivated' : 'payroll.component.retired',
      entity: 'payroll_component', entityId: id, diff: { code: String(wrote[0].code) },
    });
    return { ok: true, id };
  } catch (e: any) {
    logFail('setComponentActive', e);
    return { ok: false, error: WRITE_FAILED };
  }
}

// -------------------------------------------------------------------------------------------------
// PER-EMPLOYEE OVERRIDES
// -------------------------------------------------------------------------------------------------

export interface EmployeeOverride {
  componentId: string;
  code: string;
  label: string;
  kind: ComponentKind;
  /** null means "use the catalogue value". */
  employeeValue: number | null;
  enabled: boolean;
  note: string;
}

/** An override read, carrying whether it happened. See ComponentRead for why the flag exists. */
export interface OverrideRead {
  ok: boolean;
  overrides: EmployeeOverride[];
}

/**
 * One person's overrides, carrying whether the read actually happened.
 *
 * AN OVERRIDE THAT DID NOT LOAD IS NOT AN OVERRIDE THAT DOES NOT EXIST. `enabled: false` is how a
 * component is switched OFF for one person, and a non-null employeeValue is how their rate differs;
 * losing either to a failed read applies the catalogue's figure to their pay instead, silently.
 */
export async function readEmployeeOverrides(employeeId: string): Promise<OverrideRead> {
  if (!isUuid(employeeId)) return { ok: true, overrides: [] };
  if (!(await safeEnsure())) return { ok: false, overrides: [] };
  try {
    const r = await db.execute(sql`
      SELECT o.component_id, o.employee_value, o.enabled, o.note,
             c.code, c.label, c.kind
        FROM payroll_employee_component o
        JOIN payroll_components c ON c.id = o.component_id
       WHERE o.employee_id = ${employeeId}::uuid
       ORDER BY c.sort_order ASC`);
    return {
      ok: true,
      overrides: rows(r).map((x) => ({
        componentId: String(x.component_id),
        code: String(x.code),
        label: String(x.label),
        kind: (String(x.kind) === 'deduction' ? 'deduction' : 'earning') as ComponentKind,
        employeeValue: x.employee_value === null || x.employee_value === undefined ? null : Number(x.employee_value),
        enabled: x.enabled !== false,
        note: String(x.note || ''),
      })),
    };
  } catch (e: any) {
    logFail('employeeOverrides', e);
    return { ok: false, overrides: [] };
  }
}

/** Kept for readers that only display overrides. Anything computing money uses readEmployeeOverrides(). */
export async function employeeOverrides(employeeId: string): Promise<EmployeeOverride[]> {
  return (await readEmployeeOverrides(employeeId)).overrides;
}

/** Set — or clear — one person's override of one component. */
export async function saveEmployeeOverride(
  employeeId: string,
  componentId: string,
  value: number | null,
  enabled: boolean,
  actorUserId: string | null,
): Promise<WriteResult> {
  if (!isUuid(employeeId) || !isUuid(componentId)) {
    return { ok: false, error: 'That employee or component no longer exists. Reload the page.' };
  }
  const v = value === null || value === undefined || !Number.isFinite(Number(value)) ? null : Number(value);
  if (v !== null && v < 0) return { ok: false, error: 'An override cannot be negative.' };
  try {
    await ensurePayrollSchema();
    await db.execute(sql`
      INSERT INTO payroll_employee_component (employee_id, component_id, employee_value, enabled, updated_by)
      VALUES (${employeeId}::uuid, ${componentId}::uuid, ${v}, ${enabled === true}, ${actorUserId}::uuid)
      ON CONFLICT (employee_id, component_id) DO UPDATE
        SET employee_value = EXCLUDED.employee_value,
            enabled = EXCLUDED.enabled,
            updated_at = NOW(),
            updated_by = EXCLUDED.updated_by`);
    await logAudit({
      userId: actorUserId, action: 'payroll.override.saved', entity: 'hr_employee',
      entityId: employeeId, diff: { componentId, value: v, enabled: enabled === true },
    });
    return { ok: true };
  } catch (e: any) {
    logFail('saveEmployeeOverride', e);
    return { ok: false, error: WRITE_FAILED };
  }
}

// -------------------------------------------------------------------------------------------------
// COMPUTATION
// -------------------------------------------------------------------------------------------------

export interface PayLine {
  code: string;
  label: string;
  kind: ComponentKind;
  basis: ComponentBasis;
  /** The rate or fixed amount actually applied, so the payslip can show WHY the number is what it is. */
  rate: number;
  amount: number;
  employerAmount: number;
  statutory: boolean;
  sortOrder: number;
}

export interface PayComputation {
  employeeId: string;
  currency: string;
  basic: number;
  earnings: PayLine[];
  deductions: PayLine[];
  grossEarnings: number;
  totalDeductions: number;
  net: number;
  /** Gross plus every employer share — what the employee costs the company for the month. */
  employerCost: number;
  /**
   * GROSS BEFORE ANY BONUS — basic plus the recurring earning components, and nothing else.
   *
   * This is the figure loss of pay and every percentage-of-gross deduction are computed against, and
   * the separation is deliberate. A person who was absent two days has not forfeited two days of a
   * one-off award they were given for something entirely different, and an administrator who set a
   * percentage against a monthly salary did not set it against an award that happens once. Folding a
   * bonus into that base would quietly change both numbers in the month somebody was rewarded, which
   * is the month they are most likely to check.
   */
  regularGross: number;
  /** Every approved bonus and incentive falling in this month. Part of gross, outside the base above. */
  bonusTotal: number;
  /** Loan and salary-advance recovery deducted this month. */
  loanRecovery: number;
  /**
   * True when a loan repayment had to be REDUCED because the month's pay could not carry it.
   *
   * A deduction is never allowed to push net pay below zero, and the ledger records what was actually
   * taken rather than what was planned — otherwise a loan would show as repaid by money the person
   * never had, and the shortfall would vanish. The screen must say this out loud when it happens.
   */
  loanRecoveryReduced: boolean;
  /**
   * True when ANY deduction had to be reduced because the month's pay could not carry it.
   *
   * The counterpart to loanRecoveryReduced for everything that is not a loan. A screen that shows a
   * payslip must be able to say "tax was reduced from 5,000 to 0 because there was no pay to withhold
   * it from" rather than printing a figure that silently disagrees with the salary structure behind
   * it. See the deduction-order table above fitDeductionsToGross().
   */
  deductionsReduced: boolean;
  /** Every line that was reduced, with what was planned and what the month could carry. */
  deductionReductions: DeductionReduction[];
  /** The awards that produced the bonus lines, for the caller to write into the payout ledger. */
  bonusCharges: BonusCharge[];
  /** The loans that produced the recovery lines, at the amounts ACTUALLY applied. */
  loanCharges: LoanCharge[];
  lopDays: number;
  lopDeduction: number;
  daysWorked: number;
  daysLeave: number;
  daysAbsent: number;
  /** True when the component catalogue has no active statutory component at all. Not an error — an
   *  honest fact a screen must be able to state rather than imply a deduction was calculated. */
  noStatutoryComponents: boolean;
  /**
   * IS THERE A SALARY ON THIS PERSON'S RECORD AT ALL?
   *
   * FALSE means NOTHING WAS EVER RECORDED — hr_employees.base_salary is NULL *and* the employee has
   * no row in hr_salary_structures. That is exactly the state the candidate signing path leaves
   * behind: completeHire() deliberately refuses to parse an offer letter's free-text compensation
   * into a number, so a new joiner exists with no pay figure anywhere until a human types one.
   *
   * IT IS NOT THE SAME AS A SALARY OF ZERO. A structure whose basic is 0, or a base_salary column
   * explicitly set to 0, is a DECISION somebody recorded — an unpaid internship engagement is a real
   * arrangement on this platform — and a run must go on producing that payslip without complaint. A
   * missing record is an ABSENCE, and an absence paid out looks on the row exactly like a deliberate
   * zero. The two must never be told apart by reading a number, which is why this is its own flag
   * and not `grossEarnings > 0`.
   *
   * TRUE when the read failed, too. An unreadable structure is reported through `gaps` and must not
   * be mistaken for a missing one — refusing to pay somebody because the database hiccuped would be
   * the same silent harm in the other direction.
   */
  salaryOnRecord: boolean;
  /**
   * THE SENTENCE THAT REFUSES A PAYSLIP, or null when one may be written.
   *
   * Derived from salaryOnRecord above and from whether the structure read actually answered. Two
   * states set it, and both mean the same thing about the figures underneath: every one of them is 0
   * because nothing was FOUND, not because nothing is owed.
   *
   *   * no salary on record at all — the state the candidate signing path leaves behind.
   *   * the structure read failed AND nothing else on the month adds up to any pay, so the only
   *     payslip that could be written is a zero one produced by a database error.
   *
   * A RECORDED ZERO NEVER SETS IT. An unpaid engagement entered deliberately is a decision somebody
   * made, and payroll goes on producing that payslip without complaint.
   *
   * generateRun() skips the person, names them in the run summary and writes the reason to
   * hr_payroll_run_notices, so the omission is visible on the screen where the money is released
   * rather than only in the flash message of the POST that created the run. A preview screen shows
   * this sentence in place of the zeros.
   */
  unpayableReason: string | null;
  /** Named things that could not be read, in words. Never an empty list dressed up as a zero. */
  gaps: string[];
}

/** Whether a deduction applies at this gross. Both bounds are inclusive; either may be absent. */
function withinBand(c: PayrollComponent, gross: number): boolean {
  if (c.minGross !== null && gross < c.minGross) return false;
  if (c.maxGross !== null && gross > c.maxGross) return false;
  return true;
}

function applyCap(amount: number, cap: number | null): number {
  if (cap === null) return round2(amount);
  return round2(Math.min(amount, cap));
}

// -------------------------------------------------------------------------------------------------
// THE ORDER DEDUCTIONS COME OFF PAY — written down here because a payslip has to be reconstructable.
// -------------------------------------------------------------------------------------------------
//
// A month's pay can be smaller than the sum of everything somebody wants to take out of it. Full loss
// of pay leaves nothing to withhold tax from; a big typed-in "other deduction" plus a loan instalment
// can exceed what is left. SOMETHING has to give, and which thing gives is a policy decision, not an
// accident of the order two `for` loops happen to run in.
//
// WHAT WENT WRONG BEFORE. Only loan recovery was fitted to the money available. Everything else was
// summed unconditionally, and `net` was then clamped with Math.max(0, ...). So a payslip could be
// written — and PRINTED by src/lib/hr-payslip.ts, which shows all three figures — reading:
//
//     gross 40,000    total deductions 45,000    net 0
//
// Three numbers on one document that do not make an equation. An employee cannot check it, an
// accountant cannot reconcile it, and nothing in the product said the 5,000 had gone anywhere.
//
// THE ORDER, LEAST PROTECTED FIRST. Anything that must be reduced is reduced from the top of this
// list downwards, and a line reduced to nothing is dropped rather than printed as a zero:
//
//   4  LOAN AND ADVANCE RECOVERY   — money owed to the employer. The employer can wait a month; the
//                                    balance stays on the loan ledger and is recovered next run.
//   3  VOLUNTARY DEDUCTIONS        — anything an administrator configured that is not marked
//                                    statutory. Elective, so it yields before anything compulsory.
//   2  TYPED-IN TAX AND OTHER      — the legacy hr_salary_structures.tds / other_deductions columns.
//                                    A withholding figure typed against a full month's salary is not
//                                    owed on a month that was not paid.
//   1  STATUTORY COMPONENTS        — provident fund and the like, computed from the catalogue. Almost
//                                    never reduced, and only when there is genuinely no pay left.
//   0  LOSS OF PAY                 — NEVER reduced. It is not a deduction taken out of earnings; it is
//                                    the absence of earnings, and it can never exceed regular gross by
//                                    construction (lopDays is capped at the days in the month).
//
// AFTER THIS PASS, total deductions cannot exceed gross, so net is a subtraction rather than a clamp
// and gross - deductions = net holds on the row, on the payslip and on every screen that adds them up.
//
// WHAT THE EMPLOYEE IS TOLD. Every reduction is returned in `deductionReductions` with the planned
// and applied figures, so the screen can name the line that was cut and by how much instead of
// showing a number that quietly disagrees with the instruction behind it.

/** Lower is more protected. See the table above; this is the only place the ranking is expressed. */
function deductionRank(line: PayLine): number {
  if (line.code === 'loss_of_pay') return 0;
  if (line.statutory) return 1;
  if (line.code === 'tds' || line.code === 'other_deductions') return 2;
  if (line.code.startsWith('loan:')) return 4;
  return 3;
}

export interface DeductionReduction {
  code: string;
  label: string;
  /** What the configuration or the typed column asked for. */
  planned: number;
  /** What the month could actually carry. Zero means the line was dropped entirely. */
  applied: number;
}

/**
 * Reduce deductions, least protected first, until they fit inside `gross`.
 *
 * MUTATES the lines it is given and returns what it changed. Called with the deductions assembled so
 * far and the gross they are being taken from; loan recovery is fitted separately and afterwards,
 * into the room this pass leaves behind, so the two mechanisms cannot disagree.
 */
function fitDeductionsToGross(lines: PayLine[], gross: number): DeductionReduction[] {
  const reductions: DeductionReduction[] = [];
  let over = round2(sumMoney(lines.map((l) => l.amount)) - gross);
  if (over <= 0) return reductions;

  // Highest rank first, and within a rank the largest line first — so one big elective deduction
  // absorbs the shortfall before several small ones are each disturbed.
  const order = lines
    .map((l, i) => ({ l, i }))
    .sort((a, b) => deductionRank(b.l) - deductionRank(a.l) || b.l.amount - a.l.amount);

  for (const { l } of order) {
    if (over <= 0) break;
    if (deductionRank(l) === 0) continue; // loss of pay is never reduced
    if (l.amount <= 0) continue;
    const cut = round2(Math.min(l.amount, over));
    const applied = round2(l.amount - cut);
    reductions.push({ code: l.code, label: l.label, planned: l.amount, applied });
    l.amount = applied;
    l.rate = l.basis === 'fixed' ? applied : l.rate;
    over = round2(over - cut);
  }

  return reductions;
}

/**
 * WHAT THIS PERSON IS PAID FOR THIS MONTH, and every component that made it up.
 *
 * READ-ONLY. It writes nothing, so a screen can show a preview of a run before anybody commits to
 * one — which is the difference between "generate payroll and see what happened" and "look at what
 * payroll would do".
 */
export async function computePay(
  employeeId: string,
  opts: { month: number; year: number },
): Promise<PayComputation> {
  const month = Math.max(1, Math.min(12, Math.round(Number(opts?.month) || 0)));
  const year = Math.max(1970, Math.min(9999, Math.round(Number(opts?.year) || 0)));
  const gaps: string[] = [];

  const empty: PayComputation = {
    employeeId, currency: 'INR', basic: 0, earnings: [], deductions: [],
    grossEarnings: 0, totalDeductions: 0, net: 0, employerCost: 0,
    regularGross: 0, bonusTotal: 0, loanRecovery: 0, loanRecoveryReduced: false,
    deductionsReduced: false, deductionReductions: [],
    bonusCharges: [], loanCharges: [],
    lopDays: 0, lopDeduction: 0, daysWorked: 0, daysLeave: 0, daysAbsent: 0,
    // TRUE on the empty shape on purpose. `empty` is returned when the id is not an employee id at
    // all, and answering "this person has no salary recorded" about somebody who is not an employee
    // would put a name on a payroll refusal list that has no business being there.
    noStatutoryComponents: true, salaryOnRecord: true, unpayableReason: null, gaps,
  };
  if (!isUuid(employeeId)) {
    gaps.push('this account is not linked to an employee record');
    return empty;
  }

  // The length of the month being paid. DECLARED HERE, above the structure read that now uses it —
  // `const` is not hoisted and this value moved upwards when the structure query started asking about
  // the payroll period instead of about today. Both the construction and the getDate() below are
  // local-time, so the answer is the same in every zone.
  const daysInMonth = new Date(year, month, 0).getDate();

  // ---- the structure: basic, currency, and the legacy fixed columns --------------------------------
  //
  // THE SALARY STRUCTURE OF THE MONTH BEING PAID, NOT THE ONE IN FORCE TODAY.
  //
  // This joined on `effective_from <= CURRENT_DATE AND (effective_to IS NULL OR effective_to >=
  // CURRENT_DATE)` — the structure in force on the day somebody happened to press the button. Every
  // caller that asks about a month which is not the current one therefore priced it wrongly:
  //
  //   * a run generated late, or regenerated, for an earlier month took today's basic. Somebody
  //     raised in July had their March payslip computed at the July salary.
  //   * src/lib/settlement.ts settlementFacts() calls computePay() for the month of the LAST WORKING
  //     DAY to prorate a leaver's final salary. A structure superseded since the exit priced the
  //     final month — the one number on a full-and-final statement — off a row that was not in force
  //     for a single day of it.
  //   * CURRENT_DATE is also the DATABASE SESSION's date, which is a second, different clock from
  //     the `month`/`year` this function was asked about.
  //
  // The LATERAL below prefers the structure whose effective window OVERLAPS the payroll month, and
  // orders the rest by effective_from DESC. That second arm is deliberate and it is why this is not a
  // regression: when NO structure covers the month — a first structure recorded on the 1st of the
  // following month with the default effective_from, which is an ordinary way to record one — the
  // latest structure is used exactly as CURRENT_DATE used to choose it. Nothing that computed a
  // figure before computes a smaller one now; only a run over a month with its own structure changes,
  // and it changes to that month's own numbers.
  let structure: any = null;
  let baseSalary = 0;
  let currency = 'INR';
  // See PayComputation.salaryOnRecord. Optimistic default: only a SUCCESSFUL read that finds neither
  // a structure row nor a non-NULL base_salary is allowed to set this false, so a failed read can
  // never take somebody off a payroll run.
  let salaryOnRecord = true;
  // SEPARATE FROM salaryOnRecord ON PURPOSE. That flag stays optimistic through a failed read, so a
  // database hiccup can never assert "this person has no salary". But a read that did not answer
  // still leaves `basic` at 0, and a zero payslip written out of a failure is the same silent harm
  // in document form — so the failure is remembered here and refused below only when it would
  // otherwise produce a payslip of nothing.
  let structureReadFailed = false;
  try {
    const r = await db.execute(sql`
      SELECT ss.*, e.base_salary, e.currency AS emp_currency,
             (e.base_salary IS NOT NULL) AS has_base_salary,
             (ss.id IS NOT NULL)         AS has_structure
        FROM hr_employees e
        LEFT JOIN LATERAL (
          SELECT s.*
            FROM hr_salary_structures s
           WHERE s.employee_id = e.id
           ORDER BY (
                   s.effective_from <= make_date(${year}, ${month}, ${daysInMonth})
               AND (s.effective_to IS NULL OR s.effective_to >= make_date(${year}, ${month}, 1))
                 ) DESC,
                 s.effective_from DESC
           LIMIT 1
        ) ss ON TRUE
       WHERE e.id = ${employeeId}::uuid
       LIMIT 1`);
    structure = rows(r)[0] || null;
    baseSalary = Number(structure?.base_salary) || 0;
    currency = String(structure?.currency || structure?.emp_currency || 'INR');
    // A row came back for a real employee. If it says neither a structure nor a base salary exists,
    // nothing was ever recorded for this person and that is a fact, not a reading failure. `structure`
    // being null here means the employee id matched nothing at all, which is not an absent salary.
    if (structure) {
      salaryOnRecord = Boolean(structure.has_structure) || Boolean(structure.has_base_salary);
    }
  } catch (e: any) {
    logFail('computePay.structure', e);
    structureReadFailed = true;
    gaps.push('the salary structure on file');
  }

  const basic = round2(Number(structure?.basic) || baseSalary || 0);

  // ---- the catalogue and this person's overrides ---------------------------------------------------
  //
  // A FAILED CATALOGUE READ USED TO PAY SOMEBODY MORE THAN THEY ARE OWED, SILENTLY. Both of these
  // were `listComponents()` / `employeeOverrides()`, each of which logs and hands back an empty
  // array. Every statutory deduction in this product lives in that catalogue, so a refused read
  // produced a payslip with NO provident fund, NO state insurance, NO professional tax and NO
  // withholding — a net equal to the whole gross — which reconciles perfectly (nothing was deducted,
  // so gross - 0 == net), fires no ledger warning, is approved, and is then marked paid. The
  // employee is over-paid, the deduction is never remitted, and the only outward sign is a payslip
  // that looks like a payslip. The salary-structure read three blocks above was hardened for exactly
  // this shape; these two were left on the silent form.
  //
  // NAMED, NOT REFUSED, for the reason written out at the zero-gross block below: aborting would
  // take everybody off the run for one transient failure. The gap travels onto the payslip, into the
  // run summary and onto the screen of the person about to press Approve.
  const catalogueRead = await readComponents();
  const overrideRead = await readEmployeeOverrides(employeeId);
  const catalogue = catalogueRead.components;
  const overrides = overrideRead.overrides;
  const overrideBy = new Map<string, EmployeeOverride>();
  for (const o of overrides) overrideBy.set(o.componentId, o);
  if (!catalogueRead.ok) {
    gaps.push(
      'the salary component catalogue - every configured earning and every statutory deduction is '
      + 'absent from this payslip because that read did not answer, not because none is configured. '
      + 'The net below is the whole gross. Do not mark this run paid until it reads again',
    );
  }
  if (!overrideRead.ok) {
    gaps.push(
      "this employee's own component overrides - a component switched off for them, or set to a "
      + 'different rate, has been computed at the catalogue rate instead',
    );
  }

  const configuredCodes = new Set<string>(catalogue.map((c) => c.code));

  const earnings: PayLine[] = [];
  const deductions: PayLine[] = [];

  // Legacy allowance columns first, and only where no component has claimed the code.
  for (const l of LEGACY_EARNINGS) {
    if (configuredCodes.has(l.code)) continue;
    const amount = round2(Number(structure?.[l.column]) || 0);
    if (amount <= 0) continue;
    earnings.push({
      code: l.code, label: l.label, kind: 'earning', basis: 'fixed',
      rate: amount, amount, employerAmount: 0, statutory: false, sortOrder: 20,
    });
  }

  // Configured EARNINGS. percent_of_gross is refused at save time, so only two bases arrive here.
  for (const c of catalogue) {
    if (c.kind !== 'earning') continue;
    const o = overrideBy.get(c.id);
    if (o && !o.enabled) continue;
    const value = o && o.employeeValue !== null ? o.employeeValue : c.employeeValue;
    const amount = c.basis === 'percent_of_basic'
      ? applyCap(basic * (value / 100), c.capAmount)
      : applyCap(value, c.capAmount);
    if (amount <= 0) continue;
    const employerAmount = c.basis === 'percent_of_basic'
      ? applyCap(basic * (c.employerValue / 100), c.employerCapAmount)
      : applyCap(c.employerValue, c.employerCapAmount);
    earnings.push({
      code: c.code, label: c.label, kind: 'earning', basis: c.basis,
      rate: value, amount, employerAmount, statutory: c.statutory, sortOrder: c.sortOrder,
    });
  }

  // REGULAR GROSS — basic plus the recurring earnings, and no bonus. See PayComputation.regularGross
  // for why the two are kept apart; every band test, every percentage and the loss-of-pay day rate
  // below are computed against THIS number, not against a month that happened to carry an award.
  const regularGross = sumMoney([basic, ...earnings.map((l) => l.amount)]);

  // =================================================================================================
  // A SALARY OF ZERO IS A MISSING RECORD, NOT A SALARY
  // =================================================================================================
  //
  // gaps.push() only ever fired inside a catch, so a NULL base_salary — which is what the candidate
  // signing path leaves behind, because nothing copies the offer's agreed compensation onto
  // hr_employees — produced a complete payslip with basic 0, gross 0 and net 0. Both reconciliation
  // identities balance at zero so no ledgerWarning fires, the run reports success, and Mark Paid then
  // pushes the person "Salary credited ... 0". They are formally paid nothing for their first month
  // and the only place the absence shows is an empty field on an admin screen nobody was told to open.
  //
  // A ZERO GROSS IS NOT REFUSED HERE. Refusing would abort the whole run for everybody else, and
  // there are legitimate zero-gross rows (an unpaid intern engagement recorded deliberately). It is
  // NAMED — on the payslip's gap list, in the run summary, and therefore on the screen of the person
  // pressing the button, who is the one human able to fix it before the money moves.
  //
  // TWO DIFFERENT SENTENCES, BECAUSE THEY ARE TWO DIFFERENT FACTS. `salaryOnRecord === false` is the
  // one generateRun() refuses to pay at all (see the skip in the run loop); a recorded zero is only
  // worth mentioning, because somebody chose it.
  if (!salaryOnRecord) {
    gaps.push(
      'any salary at all - this employee has no base salary and no salary structure on record, so '
      + 'nothing here was computed from an agreed figure. Record their pay on the employee before '
      + 'they can be included in a payroll run',
    );
  } else if (regularGross <= 0) {
    gaps.push(
      'a salary above zero - basic and every recurring earning came to zero, so this payslip pays '
      + 'nothing. That is recorded as their pay; check it is meant before this run is marked paid',
    );
  }

  // =================================================================================================
  // AND THE PAYSLIP THAT MUST NOT BE WRITTEN AT ALL
  // =================================================================================================
  //
  // Naming the absence on a gap list was half the fix: the payslip was still written, still stored
  // gross 0 / deductions 0 / net 0, still reconciled (0 == 0, so no warning fired), and Mark Paid
  // still pushed the person "Salary credited ... 0". A document that says somebody was paid nothing
  // is a claim about their pay. Nothing here is entitled to make it out of an empty column.
  //
  // So the refusal is a VALUE, not a throw. Throwing would land in generateRun()'s per-employee catch
  // and be reported as "their payslip could not be written" — true, but for the wrong reason and with
  // no way to say what to do about it. A sentence travels: into the run summary, into
  // hr_payroll_run_notices beside the Approve and Mark Paid buttons, and onto the salary preview.
  //
  // regularGross is used rather than salaryOnRecord alone for the read-failure arm, so somebody whose
  // pay is still computable from configured earnings is never taken off a run by a database hiccup —
  // which is the rule PayComputation.salaryOnRecord is written to protect.
  let unpayableReason: string | null = null;
  if (!salaryOnRecord) {
    unpayableReason = 'no salary is recorded for them at all - the base salary on the employee record '
      + 'is empty and no salary structure has been saved, which is exactly the state a newly signed '
      + 'joiner is left in. A payslip generated from that reads zero and is then marked paid. Record '
      + 'their salary on the employee, then pay this month by hand or include them in the next run';
  } else if (structureReadFailed && regularGross <= 0) {
    unpayableReason = 'their salary structure could not be read, and nothing else this month adds up '
      + 'to any pay, so the only payslip that could be written is a zero produced by a database '
      + 'error rather than by their salary. Retry once the read is working, and pay this month by '
      + 'hand if the run has already been approved';
  }

  // ---- attendance and loss of pay ------------------------------------------------------------------
  //
  // Unchanged in substance from what /admin/hr/payroll already did, and moved here so the run and any
  // preview compute it the same way. LOP is not statutory: it is a day not worked, priced at the
  // month's own per-day gross.
  let daysWorked = 0, daysLeave = 0, daysAbsent = 0;
  try {
    const att = rows(await db.execute(sql`
      SELECT COUNT(*) FILTER (WHERE status = 'present' OR status = 'wfh') AS days_worked,
             COUNT(*) FILTER (WHERE status = 'on_leave') AS days_leave,
             COUNT(*) FILTER (WHERE status = 'absent') AS days_absent
        FROM hr_attendance
       WHERE employee_id = ${employeeId}::uuid
         AND EXTRACT(MONTH FROM date) = ${month}
         AND EXTRACT(YEAR FROM date) = ${year}`))[0] || {};
    daysWorked = Number(att.days_worked) || 0;
    daysLeave = Number(att.days_leave) || 0;
    daysAbsent = Number(att.days_absent) || 0;
  } catch (e: any) {
    logFail('computePay.attendance', e);
    gaps.push('attendance for this month');
  }

  // daysInMonth is declared above the salary-structure read, which now needs it too.
  let unpaidDays = 0;
  try {
    // =============================================================================================
    // UNPAID LEAVE IS PRICED AT WHAT IT COST, NOT AT THE CALENDAR SPAN IT OCCUPIED
    // =============================================================================================
    //
    // This read `(LEAST(end,me) - GREATEST(start,ms)) + 1` off the raw dates and nothing else, and
    // that is not what any of the three kinds of unpaid absence actually costs:
    //
    //   * A HALF DAY was deducted as a FULL day. An unpaid TWO-HOUR absence was deducted as a full
    //     day. src/lib/hr-leave.ts has stored the true cost in day_units since part-days existed —
    //     0.5 for a half day, hours/working-hours for an hourly one — and this arithmetic never read
    //     the column, nor `unit`, nor `hours`.
    //   * A HOLIDAY INSIDE THE SPAN was charged. applyLeave() removes observed holidays before it
    //     charges the balance and markLeaveAttendance() skips the same dates, deliberately using the
    //     same function so the two cannot disagree — and then payroll re-derived the span from the raw
    //     dates with no holiday exclusion at all. Unpaid Monday to Friday across a Wednesday public
    //     holiday was deducted as five days where four were charged to leave and four attendance rows
    //     exist. The employee reads "Loss of pay (5 days)" on a document that is already approved and
    //     paid, and the run cannot be regenerated.
    //
    // So: a PART-DAY request contributes its own day_units, counted in the month its single day falls
    // in. A WHOLE-DAY request contributes the days of the overlap MINUS the observed holidays in that
    // same overlap — non-optional only, and department-scoped, which is exactly what
    // src/lib/holidays.ts isObserved() means. departments.id is varchar(50) in schema.ts and UUID in
    // db/hr-schema.sql, so it is compared ::text and never cast.
    //
    // The result is NUMERIC now, not ::int — a half day of loss of pay is half a day of loss of pay.
    const up = rows(await db.execute(sql`
      SELECT COALESCE(SUM(
        CASE
          WHEN COALESCE(lr.unit, 'full') <> 'full' THEN
            CASE
              WHEN lr.start_date >= make_date(${year}, ${month}, 1)
               AND lr.start_date <= make_date(${year}, ${month}, ${daysInMonth})
              THEN COALESCE(lr.day_units, 1)
              ELSE 0
            END
          ELSE GREATEST(0,
            ((LEAST(lr.end_date, make_date(${year}, ${month}, ${daysInMonth}))
              - GREATEST(lr.start_date, make_date(${year}, ${month}, 1))) + 1)
            - COALESCE((
                SELECT COUNT(DISTINCT h.holiday_date)
                  FROM hr_holidays h
                 WHERE h.is_optional = FALSE
                   AND (h.department_id IS NULL OR h.department_id::text = emp.department_id::text)
                   AND h.holiday_date >= GREATEST(lr.start_date, make_date(${year}, ${month}, 1))
                   AND h.holiday_date <= LEAST(lr.end_date, make_date(${year}, ${month}, ${daysInMonth}))
              ), 0)
          )
        END
      ), 0)::numeric AS d
      FROM hr_leave_request lr
      JOIN hr_employees emp ON emp.id = lr.employee_id
      WHERE lr.employee_id = ${employeeId}::uuid AND lr.status = 'approved' AND lr.leave_type = 'unpaid'
        AND lr.start_date <= make_date(${year}, ${month}, ${daysInMonth})
        AND lr.end_date   >= make_date(${year}, ${month}, 1)`))[0] || {};
    unpaidDays = round2(Number(up.d) || 0);
  } catch (e: any) {
    // NOT SILENT, AND NOT REPLACED BY THE OLD ARITHMETIC. A failed read here means the payslip cannot
    // say how much unpaid leave this month carried, and that is written on the payslip's own gap list
    // rather than quietly deducting a number nobody can check.
    logFail('computePay.unpaidLeave', e);
    gaps.push('approved unpaid leave for this month');
  }

  // ---- ONE DAY IS ONE DEDUCTION -------------------------------------------------------------------
  //
  // THIS WAS `unpaidDays + daysAbsent`, AND IT CHARGED THE SAME DAY TWICE.
  //
  // The two figures are read from two different tables that describe the SAME calendar days from two
  // directions: hr_leave_request says "this person had approved unpaid leave from the 3rd to the 7th",
  // and hr_attendance says "this person did not clock in on the 3rd to the 7th". Marking an attendance
  // row 'absent' for a day with no clock-in is exactly what an operator does — it is what the bulk-mark
  // button on /admin/hr/attendance is for — so for approved unpaid leave BOTH rows normally exist.
  // Adding them made five days of approved leave cost ten days of pay: on a gross of 62,000 in a
  // 31-day month, 20,000 deducted where 10,000 was owed.
  //
  // The overlap has to be resolved on DATES, which means asking the database rather than adding two
  // scalars. absentDaysNotOnUnpaidLeave counts attendance rows marked absent EXCEPT those falling
  // inside an approved unpaid-leave range, so each calendar day contributes exactly one day of loss of
  // pay however many tables record it.
  //
  // daysAbsent itself is NOT changed: it is the attendance fact and the attendance screens print it.
  // Only the money is corrected.
  let absentDaysNotOnUnpaidLeave = daysAbsent;
  try {
    const ab = rows(await db.execute(sql`
      SELECT COUNT(*)::int AS d
        FROM hr_attendance a
       WHERE a.employee_id = ${employeeId}::uuid
         AND a.date >= make_date(${year}, ${month}, 1)
         AND a.date <= make_date(${year}, ${month}, ${daysInMonth})
         AND a.status = 'absent'
         AND NOT EXISTS (
           SELECT 1 FROM hr_leave_request lr
            WHERE lr.employee_id = a.employee_id
              AND lr.status = 'approved'
              AND lr.leave_type = 'unpaid'
              AND a.date BETWEEN lr.start_date AND lr.end_date
         )`))[0] || {};
    absentDaysNotOnUnpaidLeave = Number(ab.d) || 0;
  } catch (e: any) {
    // A FAILED READ MUST NOT SILENTLY RESTORE THE DOUBLE CHARGE. Falling back to the raw daysAbsent
    // is the old, wrong arithmetic, so it is said out loud on the payslip's gap list rather than
    // applied quietly.
    logFail('computePay.absentNotOnLeave', e);
    gaps.push('which absences were already covered by approved unpaid leave, so a day may be counted twice in loss of pay');
  }

  // round2 because unpaidDays can now be fractional — a half day of unpaid leave is 0.5, and the
  // binary sum of two fractions must not reach the payslip as 1.2000000000000002 days.
  const lopDays = round2(Math.min(daysInMonth, Math.max(0, unpaidDays) + Math.max(0, absentDaysNotOnUnpaidLeave)));
  // MULTIPLY FIRST, ROUND ONCE. Rounding the per-day rate and then multiplying it by the day count
  // multiplies the rounding error by that count as well: 62,000 over 31 days is 2000.00 exactly, but
  // 75,000 over 31 days is 2419.354838..., and a rounded 2419.35 times 31 is 74,999.85 — a month of
  // absence that does not cost a month of pay. The division stays inside the single round2.
  const lopDeduction = daysInMonth > 0 ? round2((regularGross * lopDays) / daysInMonth) : 0;

  if (lopDeduction > 0) {
    deductions.push({
      code: 'loss_of_pay',
      label: 'Loss of pay (' + lopDays + ' day' + (lopDays === 1 ? '' : 's') + ')',
      kind: 'deduction', basis: 'fixed', rate: lopDeduction, amount: lopDeduction,
      employerAmount: 0, statutory: false, sortOrder: 10,
    });
  }

  // Legacy deduction columns a human typed in, where no component claims the code.
  for (const l of LEGACY_DEDUCTIONS) {
    if (configuredCodes.has(l.code)) continue;
    const amount = round2(Number(structure?.[l.column]) || 0);
    if (amount <= 0) continue;
    deductions.push({
      code: l.code, label: l.label, kind: 'deduction', basis: 'fixed',
      rate: amount, amount, employerAmount: 0, statutory: false, sortOrder: 60,
    });
  }

  // Configured DEDUCTIONS — computed against the final gross, so the band test is meaningful.
  let statutoryConfigured = false;
  for (const c of catalogue) {
    if (c.kind !== 'deduction') continue;
    if (c.statutory) statutoryConfigured = true;
    const o = overrideBy.get(c.id);
    if (o && !o.enabled) continue;
    if (!withinBand(c, regularGross)) continue;
    const value = o && o.employeeValue !== null ? o.employeeValue : c.employeeValue;
    const raw = c.basis === 'percent_of_basic' ? basic * (value / 100)
      : c.basis === 'percent_of_gross' ? regularGross * (value / 100)
        : value;
    const amount = applyCap(raw, c.capAmount);
    const employerRaw = c.basis === 'percent_of_basic' ? basic * (c.employerValue / 100)
      : c.basis === 'percent_of_gross' ? regularGross * (c.employerValue / 100)
        : c.employerValue;
    const employerAmount = applyCap(employerRaw, c.employerCapAmount);
    if (amount <= 0 && employerAmount <= 0) continue;
    deductions.push({
      code: c.code, label: c.label, kind: 'deduction', basis: c.basis,
      rate: value, amount, employerAmount, statutory: c.statutory, sortOrder: c.sortOrder,
    });
  }

  // ---- BONUSES AND INCENTIVES ----------------------------------------------------------------------
  //
  // Approved awards only, and each of them counted once. src/lib/payroll-bonuses.ts decides which
  // awards fall in this month and stops a one-off from ever paying twice; this file only prints what
  // it is told and, later, records that the payout happened. A bonus is an EARNING, so it is part of
  // gross and part of net — it simply is not part of the base the deductions above were priced from.
  let bonusCharges: BonusCharge[] = [];
  try {
    bonusCharges = await plannedBonuses(employeeId, { month, year });
  } catch (e: any) {
    logFail('computePay.bonuses', e);
    gaps.push('approved bonuses for this month');
  }
  // AN AWARD IN ANOTHER CURRENCY IS NOT ADDED TO THIS PAYSLIP.
  //
  // hr_bonus_awards records a currency and so does the salary structure, and until now neither was
  // compared: BonusCharge dropped the field entirely, so an award of USD 2,000 arrived here as the
  // number 2000 and was pushed onto a rupee payslip as a 2,000 rupee earning. The currency did not
  // convert — it stopped existing.
  //
  // THIS MODULE IS NOT A CONVERTER, AND MUST NOT BECOME ONE. There is no exchange rate anywhere in
  // this codebase, and a rate invented in a payroll file, applied to somebody's pay, on a date nobody
  // recorded, is worse than the bug it would be fixing. So the mismatch is REFUSED and NAMED: the
  // award is left unpaid and out of gross, and the reason goes on the gap list, which every payroll
  // screen already prints. Somebody then either re-records the award in the payslip currency or pays
  // it outside payroll — both of which are decisions a person makes, with a rate they can defend.
  const payableBonuses: BonusCharge[] = [];
  for (const b of bonusCharges) {
    const awardCurrency = String(b.currency || currency);
    if (awardCurrency !== currency) {
      gaps.push(
        'the award "' + b.label + '" is recorded in ' + awardCurrency + ' and this payslip is in '
        + currency + ', so it has NOT been added to this month. There is no exchange rate in this '
        + 'system to convert it with — re-record it in ' + currency + ' or pay it outside payroll.',
      );
      continue;
    }
    payableBonuses.push(b);
    earnings.push({
      code: 'bonus:' + b.bonusId,
      label: b.label,
      kind: 'earning', basis: 'fixed', rate: b.amount, amount: b.amount,
      employerAmount: 0, statutory: false, sortOrder: 30,
    });
  }
  // A REFUSED AWARD IS ALSO NOT RECORDED AS PAID. bonusCharges is what generateRun() writes into the
  // bonus ledger through recordBonusPayout(), so it has to be the awards that actually reached the
  // payslip — otherwise a one-off nobody was paid would be marked spent and never pay at all.
  bonusCharges = payableBonuses;
  const bonusTotal = sumMoney(bonusCharges.map((b) => b.amount));
  const grossEarnings = round2(regularGross + bonusTotal);

  // ---- LOAN AND SALARY-ADVANCE RECOVERY -------------------------------------------------------------
  //
  // LAST, AND CAPPED AT WHAT THE MONTH CAN CARRY. Everything else has already been deducted, so the
  // room left is exactly gross minus those deductions. A repayment is reduced to fit that room and
  // the REDUCED figure is what goes on the payslip AND into the loan ledger — because recording the
  // full instalment while deducting less would show a loan as repaid with money the person never
  // had, and the shortfall would disappear from every screen at once.
  //
  // A recovery reduced to zero produces no line at all rather than a zero line, and the caller is
  // told through loanRecoveryReduced so it can say so instead of showing a repayment that silently
  // did not happen.
  // EVERYTHING EXCEPT LOAN RECOVERY IS FITTED TO THE MONTH FIRST, in the documented order above.
  // Without this, `room` below was computed from a deduction total that could already exceed gross,
  // so it clamped to zero, no loan was recovered — and the excess simply stayed in totalDeductions
  // where the net clamp hid it.
  const deductionReductions = fitDeductionsToGross(deductions, grossEarnings);
  const deductionsReduced = deductionReductions.length > 0;
  // A line reduced all the way to nothing is dropped, not printed as a zero: "Tax deducted at source
  // 0.00" reads as a calculated figure rather than as a deduction that could not be taken.
  for (let i = deductions.length - 1; i >= 0; i--) {
    if (deductions[i].amount <= 0 && deductions[i].employerAmount <= 0) deductions.splice(i, 1);
  }

  const deductionsBeforeLoans = sumMoney(deductions.map((l) => l.amount));
  let room = round2(Math.max(0, grossEarnings - deductionsBeforeLoans));

  let plannedLoans: LoanCharge[] = [];
  try {
    plannedLoans = await plannedRecoveries(employeeId, { month, year });
  } catch (e: any) {
    logFail('computePay.loans', e);
    gaps.push('loan and advance balances');
  }

  // A LOAN IN ANOTHER CURRENCY IS NOT RECOVERED FROM THIS PAYSLIP.
  //
  // The same fault the bonus loop above was fixed for, and worse in what follows from it.
  // hr_salary_loans records a currency and mapLoan() reads it, but LoanCharge dropped the field — so
  // an instalment of USD 500 arrived here as the bare number 500 and was deducted from a rupee
  // payslip as 500 rupees. Then generateRun() writes that 500 into hr_loan_instalments through
  // recordRecovery(), and closeCleared() closes a loan once SUM(amount) reaches total_payable. So a
  // USD-denominated loan is marked fully repaid once the RUPEE ledger has summed to a USD total: the
  // employee is under-deducted every month AND the outstanding balance disappears from the register
  // while the debt is still owed. Nothing on any screen says either half of that.
  //
  // NO CONVERSION HERE, for the reason the bonus loop gives: there is no exchange rate anywhere in
  // this codebase, and one invented in a payroll file and applied to somebody's debt is worse than
  // the bug it would be fixing. The recovery is skipped, the balance stays on the loan ledger where
  // it is still visible and still owed, and the reason goes on the gap list every payroll screen
  // prints. Somebody re-records the loan in the payslip currency or recovers it outside payroll —
  // both decisions a person makes, with a rate they can defend.
  const recoverableLoans: LoanCharge[] = [];
  for (const c of plannedLoans) {
    const loanCurrency = String(c.currency || currency);
    if (loanCurrency !== currency) {
      gaps.push(
        'the ' + c.label.toLowerCase() + ' is recorded in ' + loanCurrency + ' and this payslip is in '
        + currency + ', so nothing has been recovered against it this month. There is no exchange rate '
        + 'in this system to convert it with — re-record the loan in ' + currency + ', or recover it '
        + 'outside payroll. The balance is unchanged and still owed.',
      );
      continue;
    }
    recoverableLoans.push(c);
  }
  plannedLoans = recoverableLoans;

  const loanCharges: LoanCharge[] = [];
  let loanRecoveryReduced = false;
  for (const c of plannedLoans) {
    const applied = round2(Math.min(c.amount, room));
    if (applied < c.amount) loanRecoveryReduced = true;
    if (applied <= 0) continue;
    room = round2(room - applied);
    // Carry the shortfall into what is still owed AFTER this month, so the caller and the payslip
    // both describe the balance the ledger will actually hold.
    const remainingAfter = round2(c.remainingAfter + (c.amount - applied));
    const adjusted: LoanCharge = {
      ...c,
      amount: applied,
      interestPart: round2(Math.min(c.interestPart, applied)),
      principalPart: round2(applied - Math.min(c.interestPart, applied)),
      remainingAfter,
      finalInstalment: remainingAfter <= 0,
    };
    loanCharges.push(adjusted);
    deductions.push({
      code: 'loan:' + c.loanId,
      label: c.label,
      kind: 'deduction', basis: 'fixed', rate: applied, amount: applied,
      employerAmount: 0, statutory: false, sortOrder: 70,
    });
  }
  const loanRecovery = sumMoney(loanCharges.map((c) => c.amount));

  earnings.sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label));
  deductions.sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label));

  // TOTALS ARE SUMMED IN PAISE so the printed total equals the printed lines exactly. Adding doubles
  // left to right accumulates error that a long payslip can carry into the second decimal; adding
  // integers cannot. See sumMoney() in src/lib/money.ts.
  const totalDeductions = sumMoney(deductions.map((l) => l.amount));
  const employerShare = sumMoney([
    ...earnings.map((l) => l.employerAmount),
    ...deductions.map((l) => l.employerAmount),
  ]);

  return {
    employeeId,
    currency,
    basic,
    earnings,
    deductions,
    grossEarnings,
    totalDeductions,
    // A SUBTRACTION, NOT A CLAMP. This was Math.max(0, gross - deductions), which produced a net of
    // zero on a payslip whose own two other figures said otherwise and printed all three. After
    // fitDeductionsToGross() above, totalDeductions cannot exceed grossEarnings, so this subtraction
    // is non-negative by construction — and if that invariant is ever broken by a future change, the
    // number goes negative and is VISIBLE instead of being quietly floored.
    net: round2(grossEarnings - totalDeductions),
    employerCost: round2(grossEarnings + employerShare),
    regularGross,
    bonusTotal,
    loanRecovery,
    loanRecoveryReduced,
    deductionsReduced,
    deductionReductions,
    bonusCharges,
    loanCharges,
    lopDays,
    lopDeduction,
    daysWorked,
    daysLeave,
    daysAbsent,
    noStatutoryComponents: !statutoryConfigured,
    salaryOnRecord,
    unpayableReason,
    gaps,
  };
}

// -------------------------------------------------------------------------------------------------
// THE RUN
// -------------------------------------------------------------------------------------------------

/**
 * SOMEBODY THE RUN DELIBERATELY LEFT OUT, AND WHERE TO GO AND FIX IT.
 *
 * Distinct from RunSummary.failed, which is "we tried and the write threw". This is "we refused,
 * on purpose, and here is why" — and it carries the employee id so the screen can make the reason
 * REACHABLE rather than merely readable. A run summary that says "3 people were skipped" and gives
 * no route to the record is the same dead end in a friendlier font.
 */
export interface SkippedEmployee {
  employeeId: string;
  name: string;
  reason: string;
  /** Where the human goes to make this person payable. An existing route, always. */
  fixHref: string;
}

export interface RunSummary {
  ok: boolean;
  error?: string;
  runId?: string;
  employees: number;
  totalGross: number;
  totalDeductions: number;
  totalNet: number;
  totalEmployerCost: number;
  /** Employees whose payslip could not be written, by name, so nobody is quietly left out of payroll. */
  failed: string[];
  /**
   * EMPLOYEES THE RUN REFUSED TO PAY, NAMED, WITH THE REASON AND THE ROUTE TO FIX IT.
   *
   * A FIRST PAYSLIP FROM A NULL SALARY IS ZERO, and until this list existed it was written and later
   * marked paid with nothing anywhere raising a hand. Both reconciliation identities balance at zero,
   * so no ledger warning fires; the run reports success; Mark Paid then pushes the person
   * "Salary credited ... 0". They are formally paid nothing for their first month, on a document that
   * looks exactly like a deliberate one, and the only trace is an empty field on an admin screen
   * nobody was told to open.
   *
   * A run that says "I could not include Priya, and here is why" is strictly better than a run that
   * quietly pays Priya nothing. The caller MUST render this list.
   */
  skipped: SkippedEmployee[];
  /** True when no statutory component is configured. The caller MUST say so on screen. */
  noStatutoryComponents: boolean;
  /**
   * PAYSLIPS THAT WERE WRITTEN, BUT WHOSE LOAN OR BONUS LEDGER ROW WAS NOT.
   *
   * A different and worse failure from a payslip that could not be written at all, which is why it
   * has its own list and its own words. The pay document already says a repayment was deducted, or a
   * bonus paid; if the ledger did not record it, the loan balance stays high and the person is
   * charged again next month, or the one-off bonus pays a second time. The caller MUST show these —
   * they are the one thing on this summary that somebody has to go and fix by hand.
   */
  ledgerWarnings: string[];
}

/**
 * Generate a payroll run for one month.
 *
 * IDEMPOTENT ON (month, year): hr_payroll_runs carries a unique constraint on the period, and this
 * refuses rather than creating a second run. Payslips are inserted ON CONFLICT DO NOTHING against
 * hr_payslips_run_emp_key, so a retried submit cannot double-pay anybody.
 *
 * A PER-EMPLOYEE FAILURE DOES NOT ABORT THE RUN, and it is not silent either: the name goes into
 * `failed`, the cause goes into the log, and the caller shows the list. Aborting on one bad row
 * leaves half a company unpaid; hiding it leaves one person unpaid and nobody knowing.
 */
export async function generateRun(
  month: number,
  year: number,
  actorUserId: string | null,
  notes: string = '',
): Promise<RunSummary> {
  const m = Math.round(Number(month) || 0);
  const y = Math.round(Number(year) || 0);
  const blank: RunSummary = {
    ok: false, employees: 0, totalGross: 0, totalDeductions: 0, totalNet: 0,
    totalEmployerCost: 0, failed: [], skipped: [], noStatutoryComponents: true, ledgerWarnings: [],
  };
  if (m < 1 || m > 12) return { ...blank, error: 'Pick a month between January and December.' };
  if (y < 2000 || y > 2100) return { ...blank, error: 'That is not a year this payroll covers.' };

  // Things that went wrong BEFORE the first payslip was computed, and that change what the payslips
  // say. Declared here, above the block that pushes to it — `const` is not hoisted and a helper under
  // its first reader has taken pages down on this project. Merged into RunSummary.ledgerWarnings at
  // the end, which is the list the payroll console already renders.
  const preflightWarnings: string[] = [];

  try {
    await ensurePayrollSchema();

    // THE EXISTENCE TEST IS INSIDE THE INSERT, NOT IN FRONT OF IT.
    //
    // This was a SELECT, a refusal, and then an unconditional INSERT. Two Generate presses landing
    // together — or one press retried after a POST that timed out with the write already committed —
    // both read no run and both created one. Two runs for the same month is not merely an untidy list:
    // loan recovery is keyed on (loan_id, payroll_run_id) and bonus payout on (bonus_id,
    // payroll_run_id), so a SECOND run id defeats both of those keys and every instalment is recovered
    // twice and every one-off bonus paid twice.
    //
    // NOT EXISTS in the same statement closes the ordinary repeat; hr_payroll_runs_period_uniq (created
    // in ensurePayrollSchema above) is what closes the actual race. This form needs no ON CONFLICT
    // IS THERE ANYBODY TO PAY? ASKED BEFORE THE PERIOD IS CONSUMED, NOT AFTER.
    //
    // The employee query used to sit AFTER the insert below, so pressing Generate on an empty
    // organisation succeeded: it wrote a run row, computed nothing, and reported "Payroll run created
    // for <month> with 0 employees, total net Rs.0". That month was then gone. The insert below
    // refuses a second run for a period that already has one, there is no delete and no void anywhere
    // in this file, and the console's own copy says a run cannot be regenerated — so an operator
    // exploring the console on a quiet afternoon permanently consumed a real payroll month, and the
    // only remaining fix was a hand-written statement against production.
    //
    // A run with nobody in it is not a payroll run. It is a mistake, and the cheapest possible moment
    // to catch it is before the row exists.
    const payable = rows(await db.execute(sql`
      SELECT COUNT(*)::int AS n FROM hr_employees WHERE is_active = true`));
    const payableCount = Number(payable[0]?.n || 0);
    if (payableCount === 0) {
      return {
        ...blank,
        error: 'There are no active employee records, so there is nobody to pay and no run was '
          + 'created. This is deliberate: a run cannot be regenerated once it exists, so an empty one '
          + 'would consume ' + MONTH_NAMES[m - 1] + ' ' + y + ' permanently. Add the people first.',
      };
    }

    // clause, so it still behaves correctly on a database where that index could not be built.
    const ins = rows(await db.execute(sql`
      INSERT INTO hr_payroll_runs (month, year, status, notes, processed_by)
      SELECT ${m}, ${y}, 'draft', ${String(notes || '').trim().slice(0, 500) || null}, ${actorUserId}::uuid
       WHERE NOT EXISTS (SELECT 1 FROM hr_payroll_runs WHERE month = ${m} AND year = ${y})
      RETURNING id`));

    if (!ins.length) {
      // ZERO ROWS IS THE REFUSAL, NOT A DATABASE FAILURE: a run for this period already exists. It is
      // re-read so the sentence can name its state, which is what the caller shows.
      const existing = rows(await db.execute(sql`
        SELECT id, status FROM hr_payroll_runs WHERE month = ${m} AND year = ${y} LIMIT 1`));
      if (existing.length) {
        return {
          ...blank,
          error: 'A payroll run for ' + MONTH_NAMES[m - 1] + ' ' + y + ' already exists ('
            + String(existing[0].status) + '). Open it rather than creating a second one.',
        };
      }
      return { ...blank, error: WRITE_FAILED };
    }
    const runId = String(ins[0].id);

    // =============================================================================================
    // BRING THE LOAN LEDGER UP TO DATE BEFORE ANYTHING IS DEDUCTED
    // =============================================================================================
    //
    // plannedRecoveries() filters on state = 'active', and a loan only reaches 'active' when
    // syncLoanApprovals() mirrors its settled workflow instance onto the row. That mirror ran from
    // exactly one place: a page load of /admin/hr/payroll/loans. So a loan approved by the routed
    // manager on Tuesday was still 'pending' on Friday unless somebody had happened to open that
    // console, and a run generated in between DEDUCTED NOTHING — silently, with nothing on the
    // payslip or in this summary saying a recovery had been skipped. The borrower's own page said
    // "Waiting for approval" all the while.
    //
    // Idempotent (it only mirrors what the engine already decided) and non-fatal: a sync failure is
    // named in the run summary rather than aborting payroll for everybody.
    try {
      const synced = await syncLoanApprovals(actorUserId);
      for (const err of synced.errors) {
        preflightWarnings.push('A loan approval could not be applied before this run: ' + err);
      }
    } catch (e: any) {
      logFail('generateRun.syncLoanApprovals', e);
      preflightWarnings.push(
        'Approved loans could not be brought up to date before this run, so an instalment may be '
        + 'missing from these payslips (' + (e?.cause?.message || e?.message || 'unknown reason') + ').',
      );
    }

    const employees = rows(await db.execute(sql`
      SELECT id, full_name FROM hr_employees WHERE is_active = true ORDER BY full_name`));

    // THE RUN TOTAL IS THE SUM OF THE PAYSLIPS, TO THE PAISA.
    //
    // These were four `+=` accumulators over doubles, rounded once at the end. On a company of any
    // size that is the same left-to-right double addition sumMoney() exists to replace: the run
    // header is written to hr_payroll_runs and printed beside the payslips it is made of, and
    // "total_net does not equal the sum of the net_salary column" is a question somebody asks a
    // month later with no way to answer it. Each payslip figure is already exact to two decimals, so
    // adding them as integer paise makes the header equal its own rows by construction rather than
    // by luck. The arrays are declared here, above the loop that pushes to them.
    const grossAmounts: number[] = [];
    const deductionAmounts: number[] = [];
    const netAmounts: number[] = [];
    const employerCostAmounts: number[] = [];
    let count = 0;
    const failed: string[] = [];
    // Declared here, above the loop that pushes to it and above the return that reads it. `const` is
    // not hoisted and a list declared under its first writer has taken pages down on this project.
    const skipped: SkippedEmployee[] = [];
    const ledgerWarnings: string[] = [];
    let noStatutory = true;

    for (const emp of employees) {
      const empId = String(emp.id);
      try {
        const pay = await computePay(empId, { month: m, year: y });
        if (!pay.noStatutoryComponents) noStatutory = false;

        // =========================================================================================
        // A PERSON WITH NO SALARY ON RECORD IS NOT PAID ZERO. THEY ARE NAMED.
        // =========================================================================================
        //
        // This is the refusal the run never had. computePay() has always been able to see that
        // hr_employees.base_salary is NULL and that no hr_salary_structures row exists — the exact
        // state completeHire() leaves a new joiner in, because it will not guess a number out of an
        // offer letter's free text — and the run went on to write a complete payslip of zeroes
        // anyway. Nothing downstream can tell that document from a deliberate unpaid engagement:
        // both reconciliation identities balance at zero, no ledger warning fires, the run reports
        // success, and Mark Paid pushes the person "Salary credited ... 0" for their first month.
        //
        // NOTHING IS WRITTEN FOR THEM. No payslip row, no lines, no ledger entries, and they are not
        // counted in `employees` or in any total — so the run header stays equal to the sum of the
        // payslips it actually contains. The `continue` is BEFORE the INSERT for that reason.
        //
        // A RECORDED ZERO STILL GETS ITS PAYSLIP. salaryOnRecord is false only when nobody ever put a
        // figure anywhere; an unpaid internship whose base_salary is explicitly 0 is a decision a
        // human made, and refusing to honour it would be this same bug pointing the other way.
        if (!pay.salaryOnRecord) {
          skipped.push({
            employeeId: empId,
            name: String(emp.full_name || empId),
            reason: 'No base salary and no salary structure are recorded for them, so a payslip '
              + 'would have paid them zero and said nothing about it. They have no payslip in this '
              + 'run and no money has moved.',
            fixHref: '/admin/hr/employees/' + empId,
          });
          continue;
        }

        // AND THE OTHER WAY A PAYSLIP BECOMES A ZERO NOBODY MEANT.
        //
        // salaryOnRecord stays TRUE through a failed read on purpose — a database hiccup must never
        // assert that somebody has no salary. But a read that did not answer still leaves basic at 0,
        // and if nothing else on the month adds up to any pay either, the only payslip that could be
        // written is a zero produced by an error. computePay() says so in unpayableReason and this is
        // where it is honoured; somebody whose pay is still computable from configured earnings is
        // NOT taken off the run, which is the rule salaryOnRecord exists to protect.
        if (pay.unpayableReason) {
          skipped.push({
            employeeId: empId,
            name: String(emp.full_name || empId),
            reason: pay.unpayableReason,
            fixHref: '/admin/hr/employees/' + empId,
          });
          continue;
        }

        // WHAT THIS PAYSLIP COULD NOT SEE, SAID TO THE PERSON PRESSING THE BUTTON.
        //
        // computePay() has always collected `gaps` — the salary structure it could not read, the
        // attendance it could not count, and now a gross that came to zero — and generateRun() threw
        // the list away. So a payslip computed from a NULL base salary went out as a complete row of
        // zeroes, both reconciliation identities balanced at zero, the run reported success, and the
        // employee was pushed "Salary credited ... 0". The gap list is the one place that fact exists
        // before the money moves, and it is now on the screen of the only human who can act on it.
        for (const gap of pay.gaps) {
          ledgerWarnings.push(String(emp.full_name || empId) + ': this payslip was computed without ' + gap + '.');
        }

        // The legacy fixed columns, filled from whichever lines map onto them, so every existing
        // reader of hr_payslips keeps rendering exactly what it rendered before.
        const legacy: Record<string, number> = {};
        for (const line of [...pay.earnings, ...pay.deductions]) {
          const col = LEGACY_PAYSLIP_COLUMN[line.code];
          if (col) legacy[col] = round2((legacy[col] || 0) + line.amount);
        }
        const otherAllowances = sumMoney([
          ...pay.earnings.filter((l) => !LEGACY_PAYSLIP_COLUMN[l.code]).map((l) => l.amount),
          legacy.other_allowances || 0,
        ]);
        const otherDeductions = sumMoney([
          ...pay.deductions
            .filter((l) => !LEGACY_PAYSLIP_COLUMN[l.code] && l.code !== 'loss_of_pay')
            .map((l) => l.amount),
          legacy.other_deductions || 0,
        ]);

        // ---- THE PAYSLIP MUST ADD UP, AND SOMEBODY MUST BE TOLD WHEN IT DOES NOT -----------------
        //
        // hr_payslips stores gross_salary, total_deductions and net_salary as three independent
        // numbers, AND a lossy legacy projection of the component lines into fixed columns (hra, da,
        // tds ...). Nothing anywhere asserted that either set reconciles, so a payslip whose columns
        // did not sum back to its own totals printed exactly like one that did.
        //
        // Two identities are checked against the very figures being written on this row:
        //
        //   basic + every allowance column                 == gross_salary
        //   pf + esic + pt + tds + other_deductions + lop  == total_deductions
        //
        // lop_deduction belongs in the second sum precisely because otherDeductions EXCLUDES
        // loss_of_pay (it has its own column) — so the projection only balances when that column is
        // added back, which is the kind of fact that stops being true the moment somebody edits one
        // of the two places and not the other.
        //
        // NOT FATAL. The row is still the best record of the run, and refusing to write it would
        // leave the employee with no payslip at all. But it is a number a human will query one day,
        // so it is named now rather than discovered then.
        const legacyGross = sumMoney([
          pay.basic, legacy.hra || 0, legacy.da || 0, legacy.special_allowance || 0,
          legacy.transport_allowance || 0, legacy.medical_allowance || 0, otherAllowances,
        ]);
        const legacyDeductions = sumMoney([
          legacy.pf_employee || 0, legacy.esic_employee || 0, legacy.professional_tax || 0,
          legacy.tds || 0, otherDeductions, pay.lopDeduction,
        ]);
        if (legacyGross !== pay.grossEarnings) {
          const msg = 'The payslip for employee ' + empId + ' stores allowance columns adding to '
            + legacyGross.toFixed(2) + ' against a gross of ' + pay.grossEarnings.toFixed(2)
            + '. The component lines are the true detail; the fixed columns are a projection of them, '
            + 'and this one does not reconcile.';
          console.error('[payroll] payslip gross does not reconcile -', msg);
          ledgerWarnings.push(msg);
        }
        if (legacyDeductions !== pay.totalDeductions) {
          const msg = 'The payslip for employee ' + empId + ' stores deduction columns adding to '
            + legacyDeductions.toFixed(2) + ' against total deductions of '
            + pay.totalDeductions.toFixed(2) + '. The component lines are the true detail.';
          console.error('[payroll] payslip deductions do not reconcile -', msg);
          ledgerWarnings.push(msg);
        }

        // ONE PAYSLIP PER EMPLOYEE PER RUN, WITHOUT DEPENDING ON A CONSTRAINT THAT MAY NOT EXIST.
        //
        // This was ON CONFLICT (payroll_run_id, employee_id) DO NOTHING, which requires a matching
        // unique index — and the only declaration of that index lives inside a CREATE TABLE IF NOT
        // EXISTS for a table that pre-dates it, so on the live database it may never have been created.
        // When ON CONFLICT finds no matching index it does not degrade quietly: it raises 42P10, which
        // the per-employee catch below turns into a name in `failed[]`. Every employee, every run.
        //
        // WHERE NOT EXISTS says the same thing in a form that works either way. hr_payslips_run_emp_uniq
        // is now created in ensurePayrollSchema and remains the guard against a true race; this makes
        // the sequential repeat harmless even if that index could not be built.
        const slip = rows(await db.execute(sql`
          INSERT INTO hr_payslips (
            payroll_run_id, employee_id, month, year,
            days_worked, days_leave, days_absent, lop_days, lop_deduction,
            basic, hra, da, special_allowance, transport_allowance, medical_allowance,
            other_allowances, gross_salary,
            pf_employee, esic_employee, professional_tax, tds, other_deductions,
            total_deductions, net_salary, employer_cost, currency, status
          )
          SELECT
            ${runId}::uuid, ${empId}::uuid, ${m}, ${y},
            ${pay.daysWorked}, ${pay.daysLeave}, ${pay.daysAbsent}, ${pay.lopDays}, ${pay.lopDeduction},
            ${pay.basic}, ${legacy.hra || 0}, ${legacy.da || 0}, ${legacy.special_allowance || 0},
            ${legacy.transport_allowance || 0}, ${legacy.medical_allowance || 0},
            ${otherAllowances}, ${pay.grossEarnings},
            ${legacy.pf_employee || 0}, ${legacy.esic_employee || 0}, ${legacy.professional_tax || 0},
            ${legacy.tds || 0}, ${otherDeductions},
            ${pay.totalDeductions}, ${pay.net}, ${pay.employerCost}, ${pay.currency}, 'pending'
          WHERE NOT EXISTS (
            SELECT 1 FROM hr_payslips
             WHERE payroll_run_id = ${runId}::uuid AND employee_id = ${empId}::uuid
          )
          RETURNING id`));

        if (!slip.length) continue; // already generated for this employee — not a failure.
        const slipId = String(slip[0].id);

        for (const line of [...pay.earnings, ...pay.deductions]) {
          await db.execute(sql`
            INSERT INTO hr_payslip_lines
              (payslip_id, code, label, kind, basis, rate, amount, employer_amount, statutory, sort_order)
            VALUES
              (${slipId}::uuid, ${line.code}, ${line.label}, ${line.kind}, ${line.basis},
               ${line.rate}, ${line.amount}, ${line.employerAmount}, ${line.statutory}, ${line.sortOrder})
            ON CONFLICT (payslip_id, code) DO NOTHING`);
        }

        // ---- THE TWO LEDGERS, WRITTEN AFTER THE PAYSLIP EXISTS AND NEVER BEFORE ------------------
        //
        // Order matters. A ledger row pointing at a payslip that was never written would show a loan
        // repaid out of pay that does not exist. Both writes are idempotent on (record, run), so a
        // month generated twice recovers nothing extra and pays no bonus twice.
        //
        // A FAILURE HERE DOES NOT ABORT THE RUN AND IS NOT SWALLOWED. The payslip is already written
        // and correct; what is missing is the record that the money moved. The employee's name and
        // the reason go into ledgerWarnings, which the caller shows, because this is the one class of
        // failure somebody has to go and repair by hand.
        for (const charge of pay.loanCharges) {
          const w = await recordRecovery({
            charge, payrollRunId: runId, payslipId: slipId, month: m, year: y,
          });
          if (!w.ok) {
            ledgerWarnings.push(
              String(emp.full_name || empId) + ': a loan repayment of ' + charge.amount
              + ' was deducted on the payslip but was NOT written to the loan ledger. '
              + 'The balance will still show as owed. ' + (w.error || ''),
            );
          }
        }
        for (const charge of pay.bonusCharges) {
          const w = await recordBonusPayout({
            charge, payrollRunId: runId, payslipId: slipId, month: m, year: y,
          });
          if (!w.ok) {
            ledgerWarnings.push(
              String(emp.full_name || empId) + ': the bonus "' + charge.label
              + '" was paid on the payslip but was NOT written to the award ledger. '
              + 'It may be paid again next month. ' + (w.error || ''),
            );
          }
        }
        if (pay.loanRecoveryReduced) {
          ledgerWarnings.push(
            String(emp.full_name || empId)
            + ': a loan repayment was reduced because this month\'s pay could not carry the full '
            + 'instalment. Only what was actually deducted has been recovered; the rest is still owed.',
          );
        }

        grossAmounts.push(pay.grossEarnings);
        deductionAmounts.push(pay.totalDeductions);
        netAmounts.push(pay.net);
        employerCostAmounts.push(pay.employerCost);
        count++;
      } catch (e: any) {
        logFail('generateRun employee ' + empId, e);
        failed.push(String(emp.full_name || empId));
      }
    }

    // =============================================================================================
    // A LOAN THAT IS PAID OFF STOPS BEING OWED
    // =============================================================================================
    //
    // closeClearedLoans() was written as the safety net for "a loan whose final instalment was
    // written by a run that then failed part-way", it is documented as exactly that, and it was
    // imported by NOTHING in src/ — the same class as the intern-hours library no page ever loaded.
    // The stated failure mode was therefore entirely uncovered: a loan left 'active' with a fully
    // covered ledger kept reading as owed on the register, on the borrower's portal page and in the
    // settlement facts a leaver's final money is computed from.
    //
    // AFTER the recoveries, so this run's own final instalments are included, and non-fatal.
    try {
      await closeClearedLoans();
    } catch (e: any) {
      logFail('generateRun.closeClearedLoans', e);
      ledgerWarnings.push(
        'Loans that are now fully repaid could not be closed automatically, so a cleared loan may '
        + 'still read as owed (' + (e?.cause?.message || e?.message || 'unknown reason') + ').',
      );
    }

    // =============================================================================================
    // THE RUN'S OWN RECORD OF WHAT IT COULD NOT DO
    // =============================================================================================
    //
    // `skipped`, `failed` and `ledgerWarnings` are returned to the caller and printed ONCE, in the
    // response to the POST that created the run. Approve and Mark Paid are pressed on a LATER page
    // load — usually another day, often another person — and by then every one of those sentences
    // has gone. The money is released over a screen on which the omission is invisible, which is the
    // third state this whole pass exists to remove: it did not happen, and nothing looks wrong.
    //
    // These rows are the same sentences, kept. The payroll console reads them beside both buttons.
    // Idempotent on (run, severity, message) through WHERE NOT EXISTS rather than ON CONFLICT, so it
    // is safe without depending on a unique index existing.
    //
    // NON-FATAL AND NOT SILENT. The payslips are already written and correct; a notice that could not
    // be saved is said out loud in the summary, because the entire point of the row is to be read
    // later by somebody who was not here.
    let noticesSaved = true;
    for (const sk of skipped) {
      const saved = await recordRunNotice(runId, sk.employeeId, sk.name, 'skipped',
        sk.name + ' was left out of this run and has NO payslip for this month. ' + sk.reason);
      if (!saved) noticesSaved = false;
    }
    for (const name of failed) {
      const saved = await recordRunNotice(runId, null, name, 'skipped',
        name + ' has NO payslip in this run: it could not be written. They have not been paid a wrong '
        + 'amount - they have not been paid at all. The database reason is in the server log for this '
        + 'run.');
      if (!saved) noticesSaved = false;
    }
    for (const w of [...preflightWarnings, ...ledgerWarnings]) {
      const saved = await recordRunNotice(runId, null, '', 'warning', w);
      if (!saved) noticesSaved = false;
    }
    if (!noticesSaved) {
      ledgerWarnings.push(
        'Part of this run\'s warning list could not be saved against the run, so it will NOT be on '
        + 'screen when somebody approves or pays this month. Write down what is on this page before '
        + 'you leave it.',
      );
    }

    const totalGross = sumMoney(grossAmounts);
    const totalDeductions = sumMoney(deductionAmounts);
    const totalNet = sumMoney(netAmounts);
    const totalEmployerCost = sumMoney(employerCostAmounts);

    await db.execute(sql`
      UPDATE hr_payroll_runs
         SET total_employees = ${count}, total_gross = ${totalGross},
             total_deductions = ${totalDeductions}, total_net = ${totalNet}
       WHERE id = ${runId}::uuid`);

    await logAudit({
      userId: actorUserId, action: 'payroll.run.generated', entity: 'hr_payroll_run', entityId: runId,
      diff: {
        month: m, year: y, employees: count, totalGross,
        totalNet, failed, noStatutoryComponents: noStatutory,
        ledgerWarnings: ledgerWarnings.length,
        // WHO WAS LEFT OUT, IN THE PERMANENT RECORD AND NOT ONLY ON ONE SCREEN. The run summary is
        // rendered once, to whoever pressed the button; audit_log is what answers "why is there no
        // March payslip for this person" a quarter later, when the screen is long gone.
        skipped: skipped.map((s) => ({ employeeId: s.employeeId, name: s.name, reason: s.reason })),
      },
    });

    return {
      ok: true, runId, employees: count,
      totalGross, totalDeductions,
      totalNet, totalEmployerCost,
      failed, skipped, noStatutoryComponents: noStatutory,
      // The preflight list first: it says why the payslips below may be missing something, so it
      // belongs above the per-employee consequences rather than under them.
      ledgerWarnings: [...preflightWarnings, ...ledgerWarnings],
    };
  } catch (e: any) {
    logFail('generateRun', e);
    return { ...blank, error: WRITE_FAILED, ledgerWarnings: [...preflightWarnings] };
  }
}

// -------------------------------------------------------------------------------------------------
// WHAT A RUN COULD NOT DO — WRITTEN ONCE, READABLE FOR AS LONG AS THE RUN EXISTS
// -------------------------------------------------------------------------------------------------

export interface RunNotice {
  id: string;
  runId: string;
  /** The person it is about, or '' for a notice about the run itself. */
  employeeName: string;
  /** Where to go and fix it, when the notice is about one person. Null otherwise. */
  employeeId: string | null;
  /** 'skipped' — no payslip exists for this person. 'warning' — one does, with something wrong. */
  severity: string;
  message: string;
  createdAt: string | null;
}

/**
 * Record one sentence against a run.
 *
 * Answers false rather than throwing: a notice that cannot be saved must never abort a run whose
 * payslips are already written. The caller reports the failure instead of swallowing it.
 */
async function recordRunNotice(
  runId: string,
  employeeId: string | null,
  employeeName: string,
  severity: 'skipped' | 'warning',
  message: string,
): Promise<boolean> {
  const text = String(message || '').slice(0, 2000);
  if (!isUuid(runId) || !text) return true;
  try {
    await db.execute(sql`
      INSERT INTO hr_payroll_run_notices
        (payroll_run_id, employee_id, employee_name, severity, message)
      SELECT ${runId}::uuid, ${isUuid(employeeId) ? employeeId : null}::uuid,
             ${String(employeeName || '').slice(0, 200)}, ${severity}, ${text}
       WHERE NOT EXISTS (
         SELECT 1 FROM hr_payroll_run_notices
          WHERE payroll_run_id = ${runId}::uuid AND severity = ${severity} AND message = ${text})`);
    return true;
  } catch (e: any) {
    logFail('recordRunNotice', e);
    return false;
  }
}

/**
 * Every notice on one run, the people who were left out first.
 *
 * THROWS RATHER THAN HIDING. A read that fails must not answer "nothing was left out of this month"
 * — that sentence, printed over a failed read, next to a Mark Paid button, is the thing this table
 * exists to prevent. Callers wrap it in their own read-failure banner.
 */
export async function runNotices(payrollRunId: string, limit = 200): Promise<RunNotice[]> {
  if (!isUuid(payrollRunId)) return [];
  await ensurePayrollSchema();
  const lim = Math.min(Math.max(Number(limit) || 200, 1), 500);
  const r = await db.execute(sql`
    SELECT id, payroll_run_id, employee_id, employee_name, severity, message, created_at
      FROM hr_payroll_run_notices
     WHERE payroll_run_id = ${payrollRunId}::uuid
     ORDER BY (severity = 'skipped') DESC, created_at ASC
     LIMIT ${lim}`);
  return rows(r).map((x: any) => ({
    id: String(x.id),
    runId: String(x.payroll_run_id),
    employeeId: x.employee_id ? String(x.employee_id) : null,
    employeeName: String(x.employee_name || ''),
    severity: String(x.severity || 'warning'),
    message: String(x.message || ''),
    createdAt: x.created_at ? new Date(x.created_at).toISOString() : null,
  }));
}

// -------------------------------------------------------------------------------------------------
// READS FOR THE SURFACES
// -------------------------------------------------------------------------------------------------

export interface PayslipSummary {
  id: string;
  month: number;
  year: number;
  periodLabel: string;
  gross: number;
  totalDeductions: number;
  net: number;
  currency: string;
  status: string;
  paidAt: string | null;
  runStatus: string;
}

/**
 * The same read as payslipsForEmployee(), with "you have none" and "we could not look" kept apart.
 *
 * WHY THIS EXISTS. payslipsForEmployee() catches and returns [] - correct for a caller that only
 * wants a list, and a lie on the screen where a person's own pay is printed. An employee shown
 * "No payslip has been issued yet" over a read that never completed concludes they were not paid.
 * /portal/employee/payslips uses this form so it can say which of the two happened.
 */
export interface PayslipRead {
  ok: boolean;
  rows: PayslipSummary[];
  /** Present only when ok is false. Already unwrapped from `.cause`. */
  reason: string | null;
}

export async function payslipsForEmployeeResult(employeeId: string, limit = 24): Promise<PayslipRead> {
  if (!isUuid(employeeId)) {
    return { ok: false, rows: [], reason: 'employee id is not in the expected form' };
  }
  const lim = Math.min(Math.max(Number(limit) || 24, 1), 120);
  try {
    const r = await db.execute(sql`
      SELECT ps.id, ps.month, ps.year, ps.gross_salary, ps.total_deductions, ps.net_salary,
             ps.currency, ps.status, ps.paid_at, pr.status AS run_status
        FROM hr_payslips ps
        LEFT JOIN hr_payroll_runs pr ON pr.id = ps.payroll_run_id
       WHERE ps.employee_id = ${employeeId}::uuid
       ORDER BY ps.year DESC, ps.month DESC
       LIMIT ${lim}`);
    return {
      ok: true,
      reason: null,
      rows: rows(r).map((x) => ({
        id: String(x.id),
        month: Number(x.month) || 1,
        year: Number(x.year) || 0,
        periodLabel: (MONTH_NAMES[(Number(x.month) || 1) - 1] || '') + ' ' + (x.year ?? ''),
        gross: Number(x.gross_salary) || 0,
        totalDeductions: Number(x.total_deductions) || 0,
        net: Number(x.net_salary) || 0,
        currency: String(x.currency || 'INR'),
        status: String(x.status || 'pending'),
        paidAt: x.paid_at ? new Date(x.paid_at).toISOString() : null,
        runStatus: String(x.run_status || ''),
      })),
    };
  } catch (e: any) {
    logFail('payslipsForEmployee', e);
    return { ok: false, rows: [], reason: e?.cause?.message || e?.message || 'unknown database error' };
  }
}

/** One employee's own payslips, newest first. Scoped by employee_id in the WHERE clause. */
export async function payslipsForEmployee(employeeId: string, limit = 24): Promise<PayslipSummary[]> {
  if (!isUuid(employeeId)) return [];
  const lim = Math.min(Math.max(Number(limit) || 24, 1), 120);
  try {
    const r = await db.execute(sql`
      SELECT ps.id, ps.month, ps.year, ps.gross_salary, ps.total_deductions, ps.net_salary,
             ps.currency, ps.status, ps.paid_at, pr.status AS run_status
        FROM hr_payslips ps
        LEFT JOIN hr_payroll_runs pr ON pr.id = ps.payroll_run_id
       WHERE ps.employee_id = ${employeeId}::uuid
       ORDER BY ps.year DESC, ps.month DESC
       LIMIT ${lim}`);
    return rows(r).map((x) => ({
      id: String(x.id),
      month: Number(x.month) || 1,
      year: Number(x.year) || 0,
      periodLabel: (MONTH_NAMES[(Number(x.month) || 1) - 1] || '') + ' ' + (x.year ?? ''),
      gross: Number(x.gross_salary) || 0,
      totalDeductions: Number(x.total_deductions) || 0,
      net: Number(x.net_salary) || 0,
      currency: String(x.currency || 'INR'),
      status: String(x.status || 'pending'),
      paidAt: x.paid_at ? new Date(x.paid_at).toISOString() : null,
      runStatus: String(x.run_status || ''),
    }));
  } catch (e: any) {
    logFail('payslipsForEmployee', e);
    return [];
  }
}

/** The component lines of one payslip, in print order. Empty for payslips generated before this. */
export async function payslipLines(payslipId: string): Promise<PayLine[]> {
  if (!isUuid(payslipId)) return [];
  if (!(await safeEnsure())) return [];
  try {
    const r = await db.execute(sql`
      SELECT code, label, kind, basis, rate, amount, employer_amount, statutory, sort_order
        FROM hr_payslip_lines
       WHERE payslip_id = ${payslipId}::uuid
       ORDER BY (kind = 'deduction'), sort_order ASC, label ASC`);
    return rows(r).map((x) => ({
      code: String(x.code),
      label: String(x.label),
      kind: (String(x.kind) === 'deduction' ? 'deduction' : 'earning') as ComponentKind,
      basis: (COMPONENT_BASES.indexOf(x.basis) >= 0 ? x.basis : 'fixed') as ComponentBasis,
      rate: Number(x.rate) || 0,
      amount: Number(x.amount) || 0,
      employerAmount: Number(x.employer_amount) || 0,
      statutory: x.statutory === true,
      sortOrder: Number(x.sort_order) || 100,
    }));
  } catch (e: any) {
    logFail('payslipLines', e);
    return [];
  }
}

/**
 * How a basis reads on screen next to a number. Plain words — the payslip must never print a bare
 * percentage that looks like a statutory citation.
 */
export function describeLine(line: PayLine): string {
  if (line.basis === 'percent_of_basic') return line.rate + '% of basic';
  if (line.basis === 'percent_of_gross') return line.rate + '% of gross';
  return '';
}
