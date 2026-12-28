// Money is stored as whole cents so there are no rounding errors.
export function money(cents: number, currency: string) {
  return new Intl.NumberFormat('en-US', {
    style: 'currency', currency, minimumFractionDigits: cents % 100 ? 2 : 0,
  }).format(cents / 100);
}
