/**
 * Parses meter readings entered with either German or English decimal notation.
 * German thousands separators remain supported (for example, `25.978,8`).
 */
export function parseLocalizedNumber(text: string): number | null {
  let normalized = text.trim().replace(/[\s\u00a0\u202f]/g, '');
  if (!normalized) return null;

  const dotCount = (normalized.match(/\./g) || []).length;
  const commaCount = (normalized.match(/,/g) || []).length;

  if (dotCount > 0 && commaCount > 0) {
    // With both separators present, the last one is the decimal separator.
    const decimalSeparator = normalized.lastIndexOf('.') > normalized.lastIndexOf(',') ? '.' : ',';
    const thousandsSeparator = decimalSeparator === '.' ? ',' : '.';

    if ((decimalSeparator === '.' ? dotCount : commaCount) !== 1) return null;
    normalized = normalized.replaceAll(thousandsSeparator, '');
    if (decimalSeparator === ',') normalized = normalized.replace(',', '.');
  } else if (commaCount > 0) {
    // A comma is the expected German decimal separator.
    if (commaCount !== 1) return null;
    normalized = normalized.replace(',', '.');
  } else if (dotCount > 0) {
    // A correctly grouped German integer such as 25.978 has no decimal part.
    // Otherwise, a single dot is accepted as an English decimal separator.
    if (/^[+-]?\d{1,3}(\.\d{3})+$/.test(normalized)) {
      normalized = normalized.replaceAll('.', '');
    } else if (dotCount !== 1) {
      return null;
    }
  }

  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(normalized)) return null;

  const value = Number(normalized);
  return Number.isFinite(value) ? value : null;
}
