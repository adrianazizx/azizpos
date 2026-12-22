import { normalizeDigits } from '../money/format';

/** Shortest number that is compared at all: anything shorter is too likely to match by chance. */
const MIN_DIGITS = 6;
/** Syrian national numbers (mobile 9XXXXXXXX, landline with area code) are 9 digits long. */
const NATIONAL_DIGITS = 9;

/**
 * The comparable form of a phone number, or null when it is too short to compare (DECISIONS T64).
 * Arabic digits, spaces, dashes and brackets are ignored; numbers of 9 digits or more are compared by
 * their last 9 digits, so "0944 123 456", "+963 944 123 456" and "00963944123456" are the same number.
 */
export function phoneKey(text: string | null | undefined): string | null {
  const digits = normalizeDigits(text ?? '').replace(/\D/g, '');
  if (digits.length < MIN_DIGITS) return null;
  return digits.length > NATIONAL_DIGITS ? digits.slice(-NATIONAL_DIGITS) : digits;
}

/** Syria's calling code: numbers written the local way (0944…) belong to it. */
const COUNTRY = '963';

/**
 * A phone number the way WhatsApp links want it: digits only, country code first, or null when the
 * number cannot be one (DECISIONS T88). "0944 123 456" becomes 963944123456; a number written with + or 00
 * keeps its own country.
 */
export function whatsappNumber(text: string | null | undefined): string | null {
  const t = normalizeDigits(text ?? '').trim();
  const digits = t.replace(/\D/g, '');
  if (t.startsWith('+')) return digits.length >= 10 && digits.length <= 15 ? digits : null;
  if (digits.startsWith('00')) return digits.length >= 12 && digits.length <= 17 ? digits.slice(2) : null;
  if (digits.startsWith(COUNTRY) && digits.length === COUNTRY.length + NATIONAL_DIGITS) return digits;
  if (digits.startsWith('0') && digits.length === NATIONAL_DIGITS + 1) return COUNTRY + digits.slice(1);
  return digits.length === NATIONAL_DIGITS && digits.startsWith('9') ? COUNTRY + digits : null;
}

/** A link that opens WhatsApp on this number with the message written, ready for the person to send; null without a usable number. */
export function whatsappLink(phone: string | null | undefined, message: string): string | null {
  const to = whatsappNumber(phone);
  return to ? `https://wa.me/${to}?text=${encodeURIComponent(message)}` : null;
}
