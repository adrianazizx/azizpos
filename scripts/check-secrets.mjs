/**
 * Fails if a tracked file looks like it contains a secret. The repository is PUBLIC
 * (DECISIONS D1): connection strings, tokens and keys must never be committed.
 * All patterns are linear (no nested quantifiers) so large files scan quickly.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const SIMPLE = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'private key'],
  [/\bgh[pousr]_[A-Za-z0-9]{30,}\b/, 'GitHub token'],
  [/\bnpg_[A-Za-z0-9]{12,}\b/, 'Neon password'],
  [/\bvercel_[A-Za-z0-9]{20,}\b/i, 'Vercel token'],
  [/BETTER_AUTH_SECRET\s*=\s*['"]?[A-Za-z0-9+/=_-]{16,}/, 'auth secret'],
];
const PG_URL = /postgres(?:ql)?:\/\/([^\s:@/'"]+):([^\s@'"/]+)@([^\s/:'"?]+)/g;
const SAFE_HOSTS = new Set(['localhost', '127.0.0.1', 'postgres']);

function pgSecret(text) {
  for (const m of text.matchAll(PG_URL)) {
    const [, , password, host] = m;
    if (password === 'PASSWORD' || password.length < 6 || SAFE_HOSTS.has(host)) continue;
    return true;
  }
  return false;
}

const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean);
const hits = [];
for (const f of files) {
  if (/\.(png|jpe?g|ico|woff2?|gz|zip|xlsx)$/i.test(f) || f.includes('pnpm-lock')) continue;
  let text;
  try {
    text = fs.readFileSync(f, 'utf8');
  } catch {
    continue;
  }
  for (const [re, what] of SIMPLE) if (re.test(text)) hits.push(`${f}: ${what}`);
  if (pgSecret(text)) hits.push(`${f}: Postgres URL with a password`);
}
if (hits.length) {
  console.error('Possible secrets in tracked files:\n' + hits.join('\n'));
  process.exit(1);
}
console.log(`No secrets found in ${files.length} tracked files.`);
