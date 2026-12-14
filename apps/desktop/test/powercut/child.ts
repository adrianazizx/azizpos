/**
 * Power-cut test child: opens an existing shop database and posts sales as fast as it can
 * until it is killed. Bundled with esbuild and run under Electron's Node.
 */
import { openSqlite } from '../../src/main/db/connection';
import { AppContext } from '../../src/main/services/context';
import { postSaleDocument } from '../../src/main/services/sales';

const [dbFile, itemId, unitId] = process.argv.slice(2) as [string, string, string];
const sqlite = openSqlite(dbFile);
const ctx = new AppContext(sqlite, { now: () => Date.now() }, { dataDir: '', dbFile, defaultBackupDir: '' });
const owner = sqlite.prepare("SELECT u.id, u.username, u.display_name AS displayName, r.id AS roleId, r.permissions FROM users u JOIN roles r ON r.id = u.role_id WHERE r.key = 'owner'").get() as {
  id: string;
  username: string;
  displayName: string;
  roleId: string;
  permissions: string;
};
ctx.session = {
  userId: owner.id,
  username: owner.username,
  displayName: owner.displayName,
  roleId: owner.roleId,
  roleKey: 'owner',
  roleNameAr: 'المالك',
  roleNameEn: 'Owner',
  permissions: new Set(JSON.parse(owner.permissions) as string[]),
  maxDiscountBps: 10_000,
  startedAt: Date.now(),
};
process.stdout.write('ready\n');
let n = 0;
for (;;) {
  const qty = 1000 + (n % 3) * 1000;
  postSaleDocument(
    ctx,
    { currency: n % 2 ? 'SYP' : 'USD', lines: [{ itemId, unitId, qtyE3: qty }, { itemId, unitId, qtyE3: 1000 }] },
    n % 2 ? { tenders: [{ currency: 'SYP', minor: 2_000_000 }], changeCurrency: 'SYP' } : { tenders: [{ currency: 'USD', minor: 100_000 }], changeCurrency: 'USD' },
  );
  n++;
}
