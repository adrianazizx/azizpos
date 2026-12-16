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
