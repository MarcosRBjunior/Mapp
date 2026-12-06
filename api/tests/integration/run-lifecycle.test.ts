import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { RawFetch } from '../../src/jobs/sync/call-gate.js';
import { runSync, type RunSyncDeps } from '../../src/jobs/sync/run-sync.js';
import { createLogger } from '../../src/lib/logger.js';
import { createPrisma } from '../../src/lib/prisma.js';
import { apiNinjasFactory } from '../../src/providers/api-ninjas/api-ninjas.provider.js';
import { SYNC_LOCK_KEY } from '../../src/repositories/sync-lock.repository.js';
import { resetSyncState } from './sync-state.js';
import { loadTestDbUrls } from './test-db.js';

// Regressions of the sync_run / sync_checkpoint state machine (docs/state-machines.md, #45).
const urls = loadTestDbUrls();
const owner = new pg.Client({ connectionString: urls.syncUrl });
const prisma = createPrisma(urls.syncUrl);
type Prisma = typeof prisma;

// Every name answers with two points.
function source(): RawFetch {
  return (url) => {
    const params = new URL(url).searchParams;
    const name = params.get('country') ?? '';
    const metric = params.get('type') === 'deaths' ? 'deaths' : 'cases';
    const values = { '2023-03-08': { total: 1, new: 1 }, '2023-03-09': { total: 2, new: 1 } };
    const body = JSON.stringify([{ country: name, region: '', [metric]: values }]);
    return Promise.resolve(new Response(body, { status: 200 }));
  };
}

function deps(db: Prisma = prisma, fetch: RawFetch = source()): RunSyncDeps {
  return {
    prisma: db,
    lockUrl: urls.syncUrl,
    mode: 'full',
    fetch,
    limits: { perHour: 100_000, perMonth: 100_000 },
    logger: createLogger('silent'),
    sleep: () => Promise.resolve(),
    source: apiNinjasFactory('test-key'),
  };
}

// Wraps one Prisma method; everything else goes to the real client.
function intercept<K extends '$transaction' | '$executeRaw'>(
  method: K,
  wrap: (real: Prisma[K]) => Prisma[K],
): Prisma {
  const wrapped = wrap(prisma[method].bind(prisma) as Prisma[K]);
  return new Proxy(prisma, {
    get: (target, prop, receiver): unknown =>
      prop === method ? wrapped : Reflect.get(target, prop, receiver),
  });
}

async function rows<T extends pg.QueryResultRow>(sql: string): Promise<T[]> {
  return (await owner.query<T>(sql)).rows;
}

const viewRows = async () =>
  (await rows<{ n: number }>('SELECT count(*)::int AS n FROM global_daily_stat'))[0]?.n;
const runs = () =>
  rows<{ id: number; status: string }>('SELECT id, status FROM sync_run ORDER BY id');

beforeAll(async () => {
  await owner.connect();
});

beforeEach(async () => {
  await resetSyncState(owner);
});

afterAll(async () => {
  await owner.end();
  await prisma.$disconnect();
});

describe('sync run lifecycle', () => {
  it('leaves the run running when the view refresh fails, and the next run recovers it', async () => {
    const failRefresh = intercept(
      '$executeRaw',
      (real) =>
        ((strings: TemplateStringsArray, ...values: unknown[]) =>
          strings.join('').includes('REFRESH')
            ? Promise.reject(new Error('refresh failed'))
            : real(strings, ...values)) as Prisma['$executeRaw'],
    );

    await expect(runSync(deps(failRefresh))).rejects.toThrow('refresh failed');
    // Closing would bump the dataVersion over a stale view.
    expect((await runs()).map((run) => run.status)).toEqual(['running']);

    const next = await runSync(deps());
    expect(next.unitsRemaining).toBe(0);
    expect((await runs())[0]?.status).toBe('partial');
    expect(await viewRows()).toBeGreaterThan(0);
  });

  it('never rewrites a run that another process closed after the lock was lost', async () => {
    let first = true;
    const losesLock = intercept(
      '$transaction',
      (real) =>
        (async (...args: unknown[]) => {
          if (first) {
            first = false;
            // The lock session dies, and another sync takes over and finishes.
            await owner.query(
              "SELECT pg_terminate_backend(pid) FROM pg_locks WHERE locktype = 'advisory' AND objid = $1 AND granted",
              [SYNC_LOCK_KEY],
            );
            await new Promise((resolve) => setTimeout(resolve, 200));
            await runSync(deps());
          }
          return (real as (...a: unknown[]) => unknown)(...args);
        }) as Prisma['$transaction'],
    );

    await runSync(deps(losesLock));
    const [stale, winner] = await runs();
    expect(stale?.status).toBe('failed');
    expect(winner?.status).toBe('success');
    const late = await rows(
      `SELECT unit FROM sync_checkpoint WHERE sync_run_id = ${stale?.id} AND status = 'done'`,
    );
    expect(late).toEqual([]);
  });

  it('keeps a committed unit done when the client loses the commit reply', async () => {
    let first = true;
    const ambiguous = intercept(
      '$transaction',
      (real) =>
        (async (...args: unknown[]) => {
          const result = await (real as (...a: unknown[]) => Promise<unknown>)(...args);
          if (first) {
            first = false;
            throw new Error('Connection terminated unexpectedly');
          }
          return result;
        }) as Prisma['$transaction'],
    );

    await expect(runSync(deps(ambiguous))).rejects.toThrow('Connection terminated');
    const checkpoints = await rows<{ status: string }>('SELECT status FROM sync_checkpoint');
    expect(checkpoints).toEqual([{ status: 'done' }]);
    // The rows are there: the run counts for the dataVersion, over a refreshed view.
    expect((await runs())[0]?.status).toBe('partial');
    expect(await viewRows()).toBeGreaterThan(0);
  });
});
