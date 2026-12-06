import { describe, expect, it } from 'vitest';
import { lockClientConfig } from '../../../src/repositories/sync-lock.repository.js';

describe('sync lock connection', () => {
  it('keeps the idle lock connection alive, so a vanished runner frees the lock', () => {
    expect(lockClientConfig('postgresql://mapp:x@db.example.com:5432/mapp')).toMatchObject({
      keepAlive: true,
      keepAliveInitialDelayMillis: 10_000,
    });
  });

  it('refuses a pooled host: a session advisory lock excludes nothing there', () => {
    expect(() =>
      lockClientConfig('postgresql://mapp:x@ep-cool-name-pooler.sa-east-1.aws.neon.tech/mapp'),
    ).toThrow(/pooler/);
  });
});
