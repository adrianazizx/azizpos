/**
 * The shop's cloud server (Vercel project `sync`, docs/DEPLOYMENT.md). It prefills the server
 * address when a till enrols or joins a shop; the box stays editable. Use the project's public
 * production domain: the team URL (`sync-<team>.vercel.app`) is behind Vercel's login and a till
 * cannot reach it.
 */
export const DEFAULT_API_URL = 'https://azizpos-sync.vercel.app';
