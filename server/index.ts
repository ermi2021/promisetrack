import { mkdirSync } from 'node:fs';
import { createApp } from './app.ts';
import { secret } from './auth.ts';
import { openDb } from './db.ts';
import { work } from './jobs.ts';

secret(); // stop now if production has no SESSION_SECRET
if (!process.env.DATABASE_URL) mkdirSync('.data', { recursive: true });
const db = await openDb(process.env.DATABASE_URL, '.data/postgres');
const port = Number(process.env.PORT || 3000);
const server = createApp(db).listen(port, () => console.log(`PromiseTrack is running on http://localhost:${port}`));
void work(db); // continue any run that a restart interrupted

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => server.close(async () => { await db.close(); process.exit(0); }));
}
