import { describe, expect, it } from 'vitest';
import { ftsQuery, normalizeArabic, searchTokens } from './arabic';

describe('Arabic normalisation', () => {
  it('folds alef forms, taa marbuta, alef maqsura, hamza carriers and diacritics', () => {
    expect(normalizeArabic('أحمد')).toBe(normalizeArabic('احمد'));
    expect(normalizeArabic('إبريق')).toBe('ابريق');
    expect(normalizeArabic('آلة')).toBe('اله');
    expect(normalizeArabic('مكتبة')).toBe('مكتبه');
    expect(normalizeArabic('مستشفى')).toBe('مستشفي');
    expect(normalizeArabic('مُحَمَّد')).toBe('محمد');
    expect(normalizeArabic('شـــاي')).toBe('شاي');
    expect(normalizeArabic('مؤسسة')).toBe('موسسه');
    expect(normalizeArabic('شاطئ')).toBe('شاطي');
    expect(normalizeArabic('  Soap   ١٢٣ ')).toBe('soap 123');
  });
  it('tokenises and builds a safe FTS query', () => {
    expect(searchTokens('صابون - غار، 500غ')).toEqual(['صابون', 'غار', '500غ']);
    expect(ftsQuery('صابون غار')).toBe('"صابون"* AND "غار"*');
    expect(ftsQuery('a"b')).toBe('"a"* AND "b"*');
    expect(ftsQuery('   ')).toBeNull();
  });
});
