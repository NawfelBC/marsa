/**
 * A typed number, or null when it is not one. Spaces and thousands commas are allowed ("50,000",
 * "1,250.5"); a single comma with one or two digits after it is a decimal comma ("1,5").
 */
export function numberOf(raw: string | undefined): number | null {
  let text = (raw ?? '').trim().replace(/[\s\u00a0]/g, '');
  if (text === '') return null;
  if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(text)) text = text.replace(/,/g, '');
  else if (/^-?\d+,\d{1,2}$/.test(text)) text = text.replace(',', '.');
  if (!/^-?\d*\.?\d+$/.test(text)) return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
}
