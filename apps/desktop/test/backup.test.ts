import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { newShop, openTestApp } from './helpers';
import { makeItem } from './fixtures';
import { createBackup, listBackupFiles, swapInDatabase, verifyBackup, pruneBackups } from '../src/main/services/backup';
import { setDeviceSettings } from '../src/main/services/settings';
import { login } from '../src/main/services/auth';
import { quickCheck } from '../src/main/db/connection';

describe('backup and restore', () => {
  it('round-trips: back up, change data, restore, data is back exactly', async () => {
    const { ctx, dir, clock } = await newShop();
    const backupDir = path.join(dir, 'usb');
    setDeviceSettings(ctx, { backupDir });
    makeItem(ctx, { code: 'A', nameAr: 'أ', priceUsdE4: 10_000 });
    const m = await createBackup(ctx, 'manual', 'test');
    expect(listBackupFiles(backupDir)).toHaveLength(1);
    const snapshot = ctx.sqlite.prepare('SELECT id, code FROM items ORDER BY id').all();

    clock.advance(1000);
    makeItem(ctx, { code: 'B', nameAr: 'ب', priceUsdE4: 10_000 });
    expect(ctx.sqlite.prepare('SELECT count(*) n FROM items').get()).toEqual({ n: 2 });

    const verified = await verifyBackup(path.join(backupDir, m.file));
    ctx.sqlite.close();
    swapInDatabase(verified, ctx.paths.dbFile);

    const restored = openTestApp(dir, clock);
    expect(quickCheck(restored.sqlite).ok).toBe(true);
    expect(restored.sqlite.prepare('SELECT id, code FROM items ORDER BY id').all()).toEqual(snapshot);
    await login(restored, { username: 'owner', secret: 'secret123', kind: 'password' });
    expect(restored.session?.roleKey).toBe('owner');
  });

  it('refuses a backup whose checksum does not match', async () => {
    const { ctx, dir } = await newShop();
    setDeviceSettings(ctx, { backupDir: path.join(dir, 'b') });
    const m = await createBackup(ctx, 'manual', 'test');
    const file = path.join(dir, 'b', m.file);
    const bytes = fs.readFileSync(file);
    bytes[bytes.length - 10] = (bytes[bytes.length - 10]! + 1) % 256;
    fs.writeFileSync(file, bytes);
    await expect(verifyBackup(file)).rejects.toMatchObject({ code: 'errors.backup_checksum' });
  });

  it('keeps only the newest N backups per kind', async () => {
    const { ctx, dir, clock } = await newShop();
    const b = path.join(dir, 'keep');
    setDeviceSettings(ctx, { backupDir: b, backupKeep: 2 });
    for (let i = 0; i < 4; i++) {
      clock.advance(1000);
      await createBackup(ctx, 'auto', 'test');
    }
    pruneBackups(b, 2);
    expect(listBackupFiles(b)).toHaveLength(2);
  });
});
