/**
 * Dashboard login: Better Auth with username (or e-mail) + password, sessions stored in Postgres,
 * no third-party identity providers. Sign-up is disabled; the owner account is created with
 * `pnpm --filter @azizpos/cloud create-owner`.
 */
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { nextCookies } from 'better-auth/next-js';
import { username } from 'better-auth/plugins/username';
import { authAccount, authSession, authUser, authVerification } from '@azizpos/db/pg';
import { getDb } from './db';

let instance: ReturnType<typeof create> | null = null;

function create() {
  return betterAuth({
    secret: process.env.BETTER_AUTH_SECRET,
    baseURL: process.env.BETTER_AUTH_URL,
    database: drizzleAdapter(getDb(), { provider: 'pg', schema: { user: authUser, session: authSession, account: authAccount, verification: authVerification } }),
    emailAndPassword: { enabled: true, disableSignUp: true, minPasswordLength: 10 },
    session: { expiresIn: 60 * 60 * 24 * 14, updateAge: 60 * 60 * 24 },
    rateLimit: { enabled: false }, // rate limiting is done in Postgres in the route handler
    // Owners log in with a username (`create-owner azizadmin`) or, for older accounts, an e-mail.
    // nextCookies must stay last.
    plugins: [username(), nextCookies()],
  });
}

export function getAuth() {
  instance ??= create();
  return instance;
}
