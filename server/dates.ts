// All business dates are plain "YYYY-MM-DD" strings. That avoids time zone bugs.
const DAY = 86_400_000;
const ms = (d: string) => Date.parse(d + 'T00:00:00Z');
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);

export const isDate = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(ms(d)) && iso(ms(d)) === d;
export const addDays = (d: string, n: number) => iso(ms(d) + n * DAY);
export const daysBetween = (from: string, to: string) => Math.round((ms(to) - ms(from)) / DAY);
export const weekday = (d: string) => new Date(ms(d)).getUTCDay(); // 0 = Sunday

export function addBusinessDays(d: string, n: number) {
  while (n > 0) {
    d = addDays(d, 1);
    if (weekday(d) !== 0 && weekday(d) !== 6) n--;
  }
  return d;
}

export const longDate = (d: string) =>
  new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(ms(d));

export const todayIn = (timeZone: string) => new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date());

// Plans never ask for money on a weekend. Moving back keeps them inside the time limit.
export const weekdayOnOrBefore = (d: string) => (weekday(d) === 6 ? addDays(d, -1) : weekday(d) === 0 ? addDays(d, -2) : d);
