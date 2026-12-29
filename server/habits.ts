// How each client pays, worked out from past invoices. Fixed rules, no AI.
export type Group = 'on_time' | 'mixed' | 'late' | 'new';
export const GROUP_NAMES: Record<Group, string> = { on_time: 'Usually on time', mixed: 'Mixed', late: 'Often late', new: 'New' };

export const ENOUGH_HISTORY = 3;
const ON_TIME_DAYS = 3, LATE_DAYS = 7;

export interface Habits { group: Group; why: string; usualDelay: number | null; invoices: number; kept: number; broken: number }

export function median(list: number[]) {
  const s = [...list].sort((a, b) => a - b), mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

const days = (n: number) => `${n} day${n === 1 ? '' : 's'}`;

/** `delays` is days late for each paid invoice. Early payments are negative. */
export function habitsOf(delays: number[], kept: number, broken: number): Habits {
  const base = { invoices: delays.length, kept, broken, usualDelay: delays.length ? Math.round(median(delays)) : null };
  if (delays.length < ENOUGH_HISTORY) {
    return { ...base, group: 'new', why: `Only ${delays.length} paid invoice${delays.length === 1 ? '' : 's'} so far. ${ENOUGH_HISTORY} are needed to judge` };
  }
  const usual = base.usualDelay!;
  const pays = `Usually pays ${usual > 0 ? `${days(usual)} late` : usual < 0 ? `${days(-usual)} early` : 'on the due date'}, based on ${delays.length} invoices`;
  const promises = kept + broken;
  if (promises && broken / promises >= 0.5) return { ...base, group: 'late', why: `Broke ${broken} of ${promises} promises. ${pays}` };
  if (usual > LATE_DAYS) return { ...base, group: 'late', why: pays };
  if (usual <= ON_TIME_DAYS) return { ...base, group: 'on_time', why: pays };
  return { ...base, group: 'mixed', why: pays };
}
