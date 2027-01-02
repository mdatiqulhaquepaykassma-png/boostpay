import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FreePlayEngineError } from '../src/lib/free-play-engine.ts';
import { createFreePlaySessionService } from '../src/lib/free-play-persistence.ts';

class FakePgPool {
  rows = new Map();
  statements = [];

  async query(sql) {
    this.statements.push(String(sql).trim());
    return { rows: [], rowCount: 0 };
  }

  async connect() {
    let before = null;
    const pool = this;
    return {
      release() {},
      async query(sql, values = []) {
        const query = String(sql).trim().replace(/\s+/g, ' ').toUpperCase();
        pool.statements.push(query);
        if (query === 'BEGIN') { before = new Map([...pool.rows].map(([key, value]) => [key, structuredClone(value)])); return { rows: [] }; }
        if (query === 'COMMIT') { before = null; return { rows: [] }; }
        if (query === 'ROLLBACK') { if (before) pool.rows = before; before = null; return { rows: [] }; }
        if (query.startsWith('SELECT PG_ADVISORY_XACT_LOCK')) return { rows: [{}] };
        if (query.startsWith('DELETE FROM FREE_PLAY_SESSIONS WHERE EXPIRES_AT')) {
          let count = 0;
          for (const [id, row] of pool.rows) if (row.expiresAt <= Number(values[0])) { pool.rows.delete(id); count += 1; }
          return { rows: [], rowCount: count };
        }
        if (query.startsWith('SELECT COUNT(*)::INT AS COUNT FROM FREE_PLAY_SESSIONS WHERE USER_ID')) {
          return { rows: [{ count: [...pool.rows.values()].filter((row) => row.userId === values[0]).length }] };
        }
        if (query.startsWith('SELECT COUNT(*)::INT AS COUNT FROM FREE_PLAY_SESSIONS')) return { rows: [{ count: pool.rows.size }] };
        if (query.startsWith('INSERT INTO FREE_PLAY_SESSIONS')) {
          pool.rows.set(values[0], { userId: values[1], expiresAt: Number(values[2]), payload: JSON.parse(values[3]) });
          return { rows: [], rowCount: 1 };
        }
        if (query.startsWith('SELECT ID, USER_ID, PAYLOAD FROM FREE_PLAY_SESSIONS WHERE ID')) {
          const row = pool.rows.get(values[0]);
          return { rows: row ? [{ id: values[0], user_id: row.userId, payload: structuredClone(row.payload) }] : [] };
        }
        if (query.startsWith('UPDATE FREE_PLAY_SESSIONS SET USER_ID')) {
          const row = pool.rows.get(values[0]);
          if (row) pool.rows.set(values[0], { userId: values[1], expiresAt: Number(values[2]), payload: JSON.parse(values[3]) });
          return { rows: [], rowCount: row ? 1 : 0 };
        }
        if (query.startsWith('DELETE FROM FREE_PLAY_SESSIONS WHERE ID')) {
          const deleted = pool.rows.delete(values[0]);
          return { rows: [], rowCount: deleted ? 1 : 0 };
        }
        throw new Error(`Unexpected fake PostgreSQL query: ${query}`);
      },
    };
  }
}

test('PostgreSQL session rows are shared across service instances and actions are transaction-backed', async () => {
  const pool = new FakePgPool();
  const firstProcess = createFreePlaySessionService({ getPgPool: () => pool, filePath: '/unused/sessions.json' });
  const secondProcess = createFreePlaySessionService({ getPgPool: () => pool, filePath: '/unused/sessions.json' });
  await firstProcess.initialize();
  const created = await firstProcess.create('pg-owner', 'Quiz');
  const action = { type: 'answer', answer: 'Mars', actionId: 'pg_action_0001' };
  const acted = await firstProcess.act('pg-owner', created.id, action);
  const loaded = await secondProcess.get('pg-owner', created.id);
  assert.equal(loaded.score, 10);
  assert.equal(loaded.state.answered, true);
  assert.deepEqual(await secondProcess.act('pg-owner', created.id, action), acted);
  await assert.rejects(secondProcess.get('other-pg-owner', created.id), (error) => error instanceof FreePlayEngineError && error.statusCode === 403);
  const additional = [];
  for (const gameName of ['Spin', 'Mines', 'Ludo']) additional.push(await secondProcess.create('pg-owner', gameName));
  await assert.rejects(firstProcess.create('pg-owner', 'Dragon Tiger'), (error) => error instanceof FreePlayEngineError && error.statusCode === 429);
  for (const session of [created, ...additional]) await secondProcess.close('pg-owner', session.id);
  assert.equal(pool.rows.size, 0);
  assert.ok(pool.statements.includes('BEGIN') && pool.statements.includes('COMMIT'));
});

test('JSON fallback keeps session ownership, state, score, and idempotency across service restarts', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'boostpay-freeplay-'));
  const filePath = path.join(tempDir, 'freeplay_sessions.json');
  const firstProcess = createFreePlaySessionService({ getPgPool: () => null, filePath });
  const secondProcess = createFreePlaySessionService({ getPgPool: () => null, filePath });
  try {
    const created = await firstProcess.create('persistent-owner', 'Quiz');
    assert.equal(fs.existsSync(filePath), true);
    const action = { type: 'answer', answer: 'Mars', actionId: 'persisted_action_1' };
    const acted = await firstProcess.act('persistent-owner', created.id, action);
    assert.equal(acted.score, 10);
    const loaded = await secondProcess.get('persistent-owner', created.id);
    assert.equal(loaded.score, 10);
    assert.equal(loaded.state.answered, true);
    assert.equal(loaded.state.correct, 1);

    const replay = await secondProcess.act('persistent-owner', created.id, action);
    assert.deepEqual(replay, acted, 'replayed action IDs return the original persisted response');
    await assert.rejects(secondProcess.get('other-owner', created.id), (error) => error instanceof FreePlayEngineError && error.statusCode === 403);

    await secondProcess.close('persistent-owner', created.id);
    await assert.rejects(firstProcess.get('persistent-owner', created.id), (error) => error instanceof FreePlayEngineError && error.statusCode === 404);
    const saved = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    assert.equal(saved.length, 0, 'closed sessions are removed from durable storage');
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
