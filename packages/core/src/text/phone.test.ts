import { describe, expect, it } from 'vitest';
import { phoneKey, whatsappLink, whatsappNumber } from './phone';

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

describe('WhatsApp numbers', () => {
  it('writes every local and international form with the country code', () => {
    for (const f of ['0944 123 456', '٠٩٤٤١٢٣٤٥٦', '944123456', '963944123456', '+963 944-123-456', '00963944123456']) expect(whatsappNumber(f), f).toBe('963944123456');
    expect(whatsappNumber('011 444 5566')).toBe('963114445566');
  });
  it('keeps the country of a foreign number written with + or 00', () => {
    expect(whatsappNumber('+961 3 123 456')).toBe('9613123456');
    expect(whatsappNumber('0049 1512 3456789')).toBe('4915123456789');
  });
  it('refuses what cannot be a number to message', () => {
    for (const f of ['', null, undefined, '223 4567', '12345', 'لا يوجد', '1144455', '+123']) expect(whatsappNumber(f)).toBeNull();
    expect(whatsappLink('123', 'x')).toBeNull();
  });
  it('puts the whole message in the link', () => {
    const link = whatsappLink('0944123456', 'مرحباً\nالرصيد: 54.00 $ & شكراً')!;
    const url = new URL(link);
    expect(url.origin + url.pathname).toBe('https://wa.me/963944123456');
    expect(url.searchParams.get('text')).toBe('مرحباً\nالرصيد: 54.00 $ & شكراً');
  });
});
