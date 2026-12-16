import { describe, expect, it } from 'vitest';
import { phoneKey } from './phone';

describe('phone numbers', () => {
  it('treats local, international and Arabic-digit forms of one number as the same', () => {
    const forms = ['0944 123 456', '0944-123-456', '(0944) 123456', '+963 944 123 456', '00963944123456', '963944123456', '944123456', '٠٩٤٤١٢٣٤٥٦', '۰۹۴۴۱۲۳۴۵۶'];
    for (const f of forms) expect(phoneKey(f), f).toBe('944123456');
  });
  it('keeps landlines with an area code apart from mobiles', () => {
    expect(phoneKey('011 444 5566')).toBe('114445566');
    expect(phoneKey('+963 11 444 5566')).toBe('114445566');
    expect(phoneKey('0944 123 457')).not.toBe(phoneKey('0944 123 456'));
  });
  it('compares short local numbers whole and ignores numbers too short to compare', () => {
    expect(phoneKey('223 4567')).toBe('2234567');
    expect(phoneKey('12345')).toBeNull();
    expect(phoneKey('')).toBeNull();
    expect(phoneKey(null)).toBeNull();
    expect(phoneKey('no phone')).toBeNull();
  });
});
