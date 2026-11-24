/**
 * Mexican phone numbers: 10 digits (area code + number) since the 2019 national
 * numbering plan. Stored in E.164 (+52 + 10 digits), shown as "81 1234 5678".
 */

/** Digits only, without a leading +52 / 52 country code. */
export function phoneDigits(value: string) {
  const digits = value.replace(/\D/g, "");
  return digits.length === 12 && digits.startsWith("52") ? digits.slice(2) : digits;
}

export function isValidMxPhone(value: string) {
  return /^[1-9]\d{9}$/.test(phoneDigits(value));
}

/** "+528112345678" from any input; null when it is not 10 digits. */
export function toE164Mx(value: string) {
  return isValidMxPhone(value) ? `+52${phoneDigits(value)}` : null;
}

/** "81 1234 5678" (CDMX, Guadalajara and Monterrey use 2-digit area codes; the rest look the same grouped 3-3-4). */
export function formatMxPhone(value: string) {
  const d = phoneDigits(value);
  if (d.length !== 10) return value;
  return ["55", "33", "81"].includes(d.slice(0, 2))
    ? `${d.slice(0, 2)} ${d.slice(2, 6)} ${d.slice(6)}`
    : `${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6)}`;
}
