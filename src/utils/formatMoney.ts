/**
 * Format monetary values cleanly WITHOUT trailing ".00".
 * Examples:
 *  - 150       -> "150"
 *  - 150.00    -> "150"
 *  - 150.5     -> "150.5"
 *  - 150.25    -> "150.25"
 *  - 1250.00   -> "1,250"
 */
export function formatMoney(value: number | string | null | undefined, useGrouping = true): string {
  const num = typeof value === 'string' ? Number(value) : value;
  if (typeof num !== 'number' || !Number.isFinite(num)) {
    return '0';
  }
  const rounded = Math.round(num * 100) / 100;
  const isWhole = Math.abs(rounded - Math.round(rounded)) < 1e-9;
  return rounded.toLocaleString('en-US', {
    useGrouping,
    minimumFractionDigits: 0,
    maximumFractionDigits: isWhole ? 0 : 2,
  });
}

/**
 * Format money with currency symbol cleanly without ".00".
 */
export function formatMoneyWithCurrency(
  value: number | string | null | undefined,
  currencySymbol: string,
  useGrouping = true
): string {
  const numStr = formatMoney(value, useGrouping);
  const sym = (currencySymbol || '').trim();
  return sym ? `${numStr} ${sym}` : numStr;
}
