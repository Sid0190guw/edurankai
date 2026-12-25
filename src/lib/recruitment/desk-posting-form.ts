// src/lib/recruitment/desk-posting-form.ts — A NEW JOB POSTING FROM THE HR DESK, AS A DRAFT.
//
// /portal/hr/postings/new lets somebody in HR with roles.edit write a posting without the admin console.
// It differs from /admin/roles/new in one deliberate way: A POSTING WRITTEN HERE IS SAVED AS A DRAFT,
// NEVER LIVE. The admin form can save a role straight onto /careers with its Open box ticked, past the
// publication gate. Here the only way onto the site is Publish on the posting's desk
// (/portal/hr/postings/[id]), which runs the gate, needs its confirmations and approved seats, and
// writes the change with the person's name into the vacancy history.
//
// The same rules as the admin form, from the same places:
//   - roleSchema (src/lib/validators.ts), which also rewrites the pay line of every internship and
//     apprenticeship to unpaid unless the slug is the one paid exception (src/lib/compensation-text.ts);
//   - the work-mode policy (src/lib/work-mode.ts): permanent roles are on site, nothing says remote.
//
// Pure: no database. The page checks the slug is free and writes the row.
import { roleSchema, parseLines, slugify } from '@/lib/validators';
import { violatesWorkModePolicy, workModePolicyMessage } from '@/lib/work-mode';

export const POSTING_LEVELS = ['C-Level', 'Lead', 'Senior', 'Mid', 'Junior', 'Intern', 'Apprentice'] as const;
/** Exactly the labels the engagement_type enum holds. */
export const POSTING_ENGAGEMENTS = ['Full-Time', 'Internship', 'Apprenticeship'] as const;

/** What the form showed, kept so a refused form comes back with everything still in it. */
export interface PostingFormValues {
  title: string;
  slug: string;
  departmentId: string;
  level: string;
  function: string;
  engagementType: string;
  location: string;
  duration: string;
  salary: string;
  about: string;
  responsibilities: string[];
  skills: string[];
  eligibility: string[];
}

export type PostingParse =
  | { ok: true; values: PostingFormValues; row: any }
  | { ok: false; values: PostingFormValues; error: string };

const text = (fd: FormData, k: string, max: number): string => String(fd.get(k) || '').trim().slice(0, max);

export function parsePostingForm(fd: FormData): PostingParse {
  const title = text(fd, 'title', 200);
  const rawSlug = text(fd, 'slug', 200).toLowerCase();
  const values: PostingFormValues = {
    title,
    slug: rawSlug || slugify(title),
    departmentId: text(fd, 'departmentId', 50),
    level: text(fd, 'level', 40),
    function: text(fd, 'function', 300),
    engagementType: text(fd, 'engagementType', 40),
    location: text(fd, 'location', 100),
    duration: text(fd, 'duration', 50),
    salary: text(fd, 'salary', 100),
    about: text(fd, 'about', 6000),
    responsibilities: parseLines(String(fd.get('responsibilities') || '')).slice(0, 40),
    skills: parseLines(String(fd.get('skills') || '')).slice(0, 40),
    eligibility: parseLines(String(fd.get('eligibility') || '')).slice(0, 40),
  };
  // NEVER OPEN FROM HERE: isOpen false and not featured, whatever the form posted.
  const parsed = roleSchema.safeParse({ ...values, isOpen: false, isFeatured: false, sortOrder: 0 });
  if (!parsed.success) {
    return { ok: false, values, error: parsed.error.errors.map((e) => e.path.join('.') + ': ' + e.message).join('  ·  ') };
  }
  if (violatesWorkModePolicy(values.engagementType, values.level, values.location)) {
    return { ok: false, values, error: workModePolicyMessage(values.engagementType, values.level) };
  }
  if (parsed.data.isOpen !== false) {
    // roleSchema has no rule that could turn this on; said here so a future one cannot do it silently.
    return { ok: false, values, error: 'A posting written on the desk is saved as a draft. Nothing was saved.' };
  }
  return { ok: true, values, row: parsed.data };
}
