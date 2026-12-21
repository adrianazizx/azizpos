import { describe, expect, it } from 'vitest';
import { itemIdFromPriceCheck, priceCheckSlug, priceCheckUrl } from './pricecheck';

const V7 = '0193f2a4-7c1e-7b3a-9f4d-2e6c8a1b5d70';
const V5 = 'a2f1c6de-5b1e-4f1a-9a77-3d8e7c2b9f10';

describe('price-check links', () => {
  it('writes a UUID as 22 url-safe characters and reads it back', () => {
    for (const id of [V7, V5, '00000000-0000-0000-0000-000000000000', 'ffffffff-ffff-ffff-ffff-ffffffffffff']) {
      const slug = priceCheckSlug(id);
      expect(slug).toMatch(/^[A-Za-z0-9_-]{22}$/);
      expect(itemIdFromPriceCheck(slug)).toBe(id);
    }
    expect(itemIdFromPriceCheck(priceCheckSlug(V7.toUpperCase()))).toBe(V7);
  });

  it('builds the full link on the server address, with or without a trailing slash', () => {
    const url = priceCheckUrl('https://azizpos.vercel.app/', V7);
    expect(url).toBe(`https://azizpos.vercel.app/p/${priceCheckSlug(V7)}`);
    expect(url).toHaveLength(51);
    expect(priceCheckUrl(' https://azizpos.vercel.app ', V7)).toBe(url);
  });

  it('reads the item from a link on any host, its path, a trailing slash, a query or a fragment', () => {
    const slug = priceCheckSlug(V7);
    for (const s of [
      `https://azizpos.vercel.app/p/${slug}`,
      `HTTPS://azizpos.vercel.app/p/${slug}`,
      `http://localhost:3000/p/${slug}`,
      `https://shop.example.com/p/${slug}/`,
      `https://azizpos.vercel.app/p/${slug}?utm=x`,
      `https://azizpos.vercel.app/p/${slug}#top`,
      `/p/${slug}`,
      `  https://azizpos.vercel.app/p/${slug}\n`,
    ]) expect(itemIdFromPriceCheck(s), s).toBe(V7);
  });

  it('ignores anything else', () => {
    const slug = priceCheckSlug(V7);
    for (const s of ['', '6291041500213', 'A-1001', V7, `https://azizpos.vercel.app/items/${V7}`, `https://azizpos.vercel.app/x/p/${slug}`, `https://azizpos.vercel.app/p/${slug}x`, `https://azizpos.vercel.app/p/${slug.slice(1)}`, `ftp://azizpos.vercel.app/p/${slug}`])
      expect(itemIdFromPriceCheck(s), s).toBeNull();
    // The last character carries 4 padding bits, which are always zero.
    expect(itemIdFromPriceCheck(`${slug.slice(0, 21)}B`)).toBeNull();
  });

  it('refuses an id that is not a UUID', () => {
    expect(() => priceCheckSlug('item-1')).toThrow(RangeError);
  });
});
