import type { PrismaClient, SyncMode, SyncStatus } from '../generated/prisma/client.js';
import type { Db } from '../lib/prisma.js';

export const INTERRUPTED_ERROR = 'interrompido: o processo anterior terminou sem fechar o run';

export async function startRun(
  db: Db,
  input: { sourceId: number; mode: SyncMode; referenceDate: string },
): Promise<number> {
  const run = await db.syncRun.create({
    data: {
      sourceId: input.sourceId,
      mode: input.mode,
      status: 'running',
      referenceDate: new Date(`${input.referenceDate}T00:00:00.000Z`),
    },
    select: { id: true },
  });
  return run.id;
}

export interface ClosedOrphan {
  id: number;
  status: 'partial' | 'failed';
}

// Only safe while holding the sync lock: no live process owns a 'running' row then.
export async function findOrphanRunIds(db: Db): Promise<number[]> {
  const orphans = await db.syncRun.findMany({
    where: { status: 'running' },
    select: { id: true },
    orderBy: { id: 'asc' },
  });
  return orphans.map((orphan) => orphan.id);
}

// Raised inside a unit transaction when its run is no longer 'running': another process closed it
// (the lock was lost), so this one must not write.
export class RunClosedError extends Error {
  constructor(runId: number) {
    super(`Sync run ${runId} is no longer running`);
    this.name = 'RunClosedError';
  }
}

// Locks the run row until the transaction ends, so closing the run and writing one of its units
// never interleave. Throws RunClosedError when the run is already closed.
export async function lockRunningRun(tx: Db, runId: number): Promise<void> {
  const found = await tx.$queryRaw<{ status: string }[]>`
    SELECT status::text AS status FROM sync_run WHERE id = ${runId} FOR UPDATE`;
  if (found[0]?.status !== 'running') {
    throw new RunClosedError(runId);
  }
}

// A done checkpoint means the run wrote data (rows and checkpoint share a transaction), so it
// closes as partial and counts for the dataVersion; otherwise it failed. Closes exactly the given
// ids (from findOrphanRunIds), so the caller can refresh the view between finding and closing.
// Each run is locked first: a unit of a process that lost the lock either commits before (and
// is counted) or finds the run closed and writes nothing.
export async function closeOrphanRuns(
  prisma: PrismaClient,
  ids: readonly number[],
): Promise<ClosedOrphan[]> {
  const closed: ClosedOrphan[] = [];
  for (const orphanId of ids) {
    const status = await prisma.$transaction(async (tx) => {
      try {
        await lockRunningRun(tx, orphanId);
      } catch (error) {
        if (error instanceof RunClosedError) return null;
        throw error;
      }
      const [callsUsed, doneUnits] = await Promise.all([
        tx.providerCall.count({ where: { syncRunId: orphanId } }),
        tx.syncCheckpoint.count({ where: { syncRunId: orphanId, status: 'done' } }),
      ]);
      const next = doneUnits > 0 ? 'partial' : 'failed';
      await tx.syncRun.update({
        where: { id: orphanId },
        data: { status: next, finishedAt: new Date(), error: INTERRUPTED_ERROR, callsUsed },
      });
      return next;
    });
    if (status !== null) closed.push({ id: orphanId, status });
  }
  return closed;
}

// Closes the run only while it is still 'running': a run another process closed as an orphan
// keeps that outcome. Returns whether this call closed it.
export async function finishRun(
  db: Db,
  runId: number,
  result: { status: Exclude<SyncStatus, 'running'>; error: string | null },
): Promise<{ callsUsed: number; closed: boolean }> {
  const callsUsed = await db.providerCall.count({ where: { syncRunId: runId } });
  const updated = await db.syncRun.updateMany({
    where: { id: runId, status: 'running' },
    data: { status: result.status, error: result.error, finishedAt: new Date(), callsUsed },
  });
  return { callsUsed, closed: updated.count > 0 };
}

export async function hasDoneCheckpoint(db: Db, runId: number): Promise<boolean> {
  const done = await db.syncCheckpoint.count({ where: { syncRunId: runId, status: 'done' } });
  return done > 0;
}

export async function startCheckpoint(db: Db, runId: number, unit: string): Promise<void> {
  await db.syncCheckpoint.upsert({
    where: { syncRunId_unit: { syncRunId: runId, unit } },
    create: { syncRunId: runId, unit, status: 'pending', attempts: 1 },
    update: { status: 'pending', attempts: { increment: 1 }, errorMessage: null },
  });
}

export async function completeCheckpoint(db: Db, runId: number, unit: string): Promise<void> {
  await db.syncCheckpoint.update({
    where: { syncRunId_unit: { syncRunId: runId, unit } },
    data: { status: 'done', errorMessage: null },
  });
}

export async function failCheckpoint(
  db: Db,
  runId: number,
  unit: string,
  message: string,
): Promise<void> {
  // Only a unit still in progress: a commit whose reply was lost already made it 'done'.
  await db.syncCheckpoint.updateMany({
    where: { syncRunId: runId, unit, status: 'pending' },
    data: { status: 'error', errorMessage: message },
  });
}

// Units already loaded by any run of this source and mode (the historical series never changes).
export async function findDoneUnits(
  db: Db,
  sourceId: number,
  mode: SyncMode,
): Promise<Set<string>> {
  const rows = await db.syncCheckpoint.findMany({
    where: { status: 'done', syncRun: { sourceId, mode } },
    select: { unit: true },
    distinct: ['unit'],
  });
  return new Set(rows.map((row) => row.unit));
}
