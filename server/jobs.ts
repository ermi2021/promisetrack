// Jobs live in Postgres, so they survive a restart. The web request only creates one and returns its id.
import type { Db } from './db.ts';
import { flagInterruptedSends } from './actions.ts';
import { runAgent } from './engine.ts';

const LEASE = `interval '2 minutes'`;

export async function startJob(db: Db, workspace: string, kind: 'daily' | 'replies'): Promise<string> {
  const [made] = await db.q('insert into jobs (workspace, kind) values ($1,$2) on conflict do nothing returning id', [workspace, kind]);
  if (made) { void work(db); return made.id; }
  // Another run is open. Hand back that one instead of starting a second.
  const [open] = await db.q(`select id from jobs where workspace = $1 and state in ('queued','running')`, [workspace]);
  void work(db);
  return open ? open.id : startJob(db, workspace, kind);
}

const busy = new WeakSet<Db>();
export async function work(db: Db) {
  if (busy.has(db)) return;
  busy.add(db);
  try { while (await runNext(db)); }
  catch (e) { console.error('Job runner stopped:', e); }
  finally { busy.delete(db); }
}

async function runNext(db: Db) {
  // Claim one job. An expired lease means the last server died, so the job is taken over.
  const [job] = await db.q(
    `update jobs set state = 'running', attempts = attempts + 1, lease_until = now() + ${LEASE}
     where id = (select id from jobs where state = 'queued' or (state = 'running' and lease_until < now()) order by created_at limit 1 for update skip locked)
     returning *`);
  if (!job) return false;
  const beat = setInterval(() => void db.q(`update jobs set lease_until = now() + ${LEASE} where id = $1`, [job.id]).catch(() => {}), 30_000);
  try {
    if (job.attempts > 3) throw new Error('This run was interrupted three times');
    await flagInterruptedSends(db.q);
    const result = await runAgent(db, job.workspace, job.kind, async (text) => {
      await db.q('update jobs set progress = $2 where id = $1', [job.id, text]);
    });
    await db.q(`update jobs set state = 'done', progress = 'Finished', result = $2, finished_at = now() where id = $1`, [job.id, JSON.stringify(result)]);
  } catch (e: any) {
    console.error('Job failed:', e);
    await db.q(`update jobs set state = 'failed', progress = 'Stopped', error = $2, finished_at = now() where id = $1`, [job.id, e.message]);
  } finally { clearInterval(beat); }
  return true;
}
