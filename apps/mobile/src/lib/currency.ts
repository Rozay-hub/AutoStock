/**
 * Naira the same way the desktop shows it: ₦14,000, and ₦14,000.50 only when there are kobo.
 * Written by hand because Hermes on Android doesn't always carry full locale data.
 */
export function formatNaira(amount: number | string | null | undefined): string {
  const num = typeof amount === 'string' ? parseFloat(amount) : Number(amount ?? 0);
  if (!Number.isFinite(num)) return '₦0';
  const sign = num < 0 ? '-' : '';
  const abs = Math.abs(num);
  const hasKobo = Math.round(abs * 100) % 100 !== 0;
  const [whole, kobo] = abs.toFixed(2).split('.');
  return `${sign}₦${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${hasKobo ? `.${kobo}` : ''}`;
}

export function formatNumber(n: number): string {
  return Number(n || 0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}
