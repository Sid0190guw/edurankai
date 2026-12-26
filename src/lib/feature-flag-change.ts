// src/lib/feature-flag-change.ts — TURNING A SITE SWITCH ON OR OFF, WITH WHO DID IT.
//
// /admin/feature-flags calls this, and nothing else does. A site switch turns whole surfaces on and off
// for everybody, and some now act on their own (recruitmentAutoStatus marks vacancies filled), so who
// turned one on, from what, and when is written to the audit log every time: action feature_flag.set,
// the switch's key as the entity id, and its value before (as featureSwitchState() read it, 'unread'
// when the switches could not be read) and after.
//
// A SWITCH NOBODY CATALOGUED IS REFUSED. setFlag() ignores an unknown key without a word, and the page
// used to report "Enabled <key>" for a change that never happened.
//
// THE SWITCH STAYS CHANGED WHEN ITS AUDIT ROW FAILS, and the answer says so: the hiring clock's settings
// and the vacancy desk treat their audit rows the same way. The value is on the page either way.
import { FLAG_CATALOG, featureSwitchState, setFlag } from '@/lib/feature-flags';
import { logAudit } from '@/lib/audit';

const reasonOf = (e: any): string => String(e?.cause?.message || e?.message || 'unknown error');

export async function changeSiteSwitch(i: { key: string; enabled: boolean; userId: string; ipAddress?: string }): Promise<{ ok: true; message: string } | { ok: false; error: string }> {
  const key = String(i.key || '');
  if (!key) return { ok: false, error: 'No flag was named in that request.' };
  const def = FLAG_CATALOG.find((f) => f.key === key);
  if (!def) return { ok: false, error: 'That is not a switch this page knows, so nothing was changed.' };
  const before = await featureSwitchState(def.key);
  try {
    await setFlag(def.key, i.enabled);
  } catch (e: any) {
    return { ok: false, error: 'Could not change ' + def.key + ': ' + reasonOf(e) + '. The flag is unchanged.' };
  }
  const au = await logAudit({
    userId: i.userId || null, action: 'feature_flag.set', entity: 'feature_flag', entityId: def.key,
    diff: { label: def.label, from: before === null ? 'unread' : before, to: i.enabled },
    ipAddress: i.ipAddress,
  });
  return {
    ok: true,
    message: (i.enabled ? 'Turned on: ' : 'Turned off: ') + def.label + '.'
      + (au.ok ? '' : ' The audit entry was not written, so the log does not show this change; the switch itself is changed.'),
  };
}
