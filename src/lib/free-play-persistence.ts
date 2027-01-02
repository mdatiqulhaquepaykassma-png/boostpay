import fs from 'node:fs';
import path from 'node:path';
import {
  actOnFreePlaySession,
  clearFreePlaySessions,
  closeFreePlaySession,
  createFreePlaySession,
  FREE_PLAY_MAX_SESSIONS,
  FREE_PLAY_MAX_SESSIONS_PER_USER,
  FreePlayEngineError,
  forgetFreePlaySession,
  getFreePlaySession,
  restoreFreePlaySession,
  serializeAllFreePlaySessions,
  serializeFreePlaySession,
  type PersistedFreePlaySession,
} from './free-play-engine';
import type { FreePlayAction, PublicFreePlaySession } from './free-play-types';

type PgClientLike = {
  query: (sql: string, values?: unknown[]) => Promise<{ rows: any[]; rowCount?: number | null }>;
  release: () => void;
};
type PgPoolLike = {
  connect: () => Promise<PgClientLike>;
  query: (sql: string, values?: unknown[]) => Promise<{ rows: any[]; rowCount?: number | null }>;
};

export type FreePlaySessionService = {
  initialize: () => Promise<void>;
  create: (userId: string, gameName: string) => Promise<PublicFreePlaySession>;
  get: (userId: string, id: string) => Promise<PublicFreePlaySession>;
  act: (userId: string, id: string, action: FreePlayAction) => Promise<PublicFreePlaySession>;
  close: (userId: string, id: string) => Promise<void>;
};

const CREATE_LOCK_ID = 74_192_301_011;

function storageUnavailable(cause?: unknown): FreePlayEngineError {
  const error = new FreePlayEngineError('Free Play storage is temporarily unavailable. Please try again.', 503);
  if (cause instanceof Error) (error as any).cause = cause;
  return error;
}

function deserializePgPayload(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  try { return JSON.parse(value); } catch { return null; }
}

function withFileStore<T>(filePath: string, operation: () => T): T {
  clearFreePlaySessions();
  let result!: T;
  let operationError: unknown;
  try {
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (!Array.isArray(parsed)) throw new Error('Free Play session file must contain an array.');
      for (const record of parsed) {
        if (!restoreFreePlaySession(record)) throw new Error('Free Play session file contains an invalid record.');
      }
    }
    try { result = operation(); } catch (error) { operationError = error; }
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      const tempPath = `${filePath}.tmp`;
      fs.writeFileSync(tempPath, JSON.stringify(serializeAllFreePlaySessions()), { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tempPath, filePath);
    } catch (error) { operationError = storageUnavailable(error); }
  } catch (error) {
    operationError = error instanceof FreePlayEngineError ? error : storageUnavailable(error);
  } finally {
    clearFreePlaySessions();
  }
  if (operationError) throw operationError;
  return result;
}

async function withPgTransaction<T>(pool: PgPoolLike, operation: (client: PgClientLike) => Promise<T>): Promise<T> {
  let client: PgClientLike;
  try { client = await pool.connect(); } catch (error) { throw storageUnavailable(error); }
  let inTransaction = false;
  try {
    await client.query('BEGIN');
    inTransaction = true;
    const result = await operation(client);
    await client.query('COMMIT');
    inTransaction = false;
    return result;
  } catch (error) {
    if (inTransaction) {
      try { await client.query('ROLLBACK'); } catch { /* preserve the original failure */ }
    }
    if (error instanceof FreePlayEngineError) throw error;
    throw storageUnavailable(error);
  } finally {
    client.release();
  }
}

function persistedPayload(payload: unknown, expectedId: string, expectedUserId: string): PersistedFreePlaySession {
  const value = deserializePgPayload(payload);
  if (!value || typeof value !== 'object' || (value as any).id !== expectedId || (value as any).userId !== expectedUserId) {
    throw storageUnavailable(new Error('Persisted Free Play session owner or ID does not match its row.'));
  }
  if (!restoreFreePlaySession(value)) throw storageUnavailable(new Error('Invalid persisted Free Play session record.'));
  const id = (value as PersistedFreePlaySession).id;
  const record = serializeFreePlaySession(id);
  if (!record) throw storageUnavailable(new Error('Could not hydrate persisted Free Play session.'));
  return record;
}

export function createFreePlaySessionService(options: {
  getPgPool: () => PgPoolLike | null;
  filePath: string;
}): FreePlaySessionService {
  const { getPgPool, filePath } = options;

  async function persistPgSession(client: PgClientLike, id: string): Promise<void> {
    const record = serializeFreePlaySession(id);
    if (!record) throw storageUnavailable(new Error('Session disappeared before persistence.'));
    await client.query(
      'UPDATE free_play_sessions SET user_id = $2, expires_at = $3, payload = $4::jsonb, updated_at = now() WHERE id = $1',
      [record.id, record.userId, record.expiresAt, JSON.stringify(record)],
    );
  }

  async function withPgSession<T>(pool: PgPoolLike, id: string, operation: (client: PgClientLike) => Promise<T>, persist = true): Promise<T> {
    try {
      return await withPgTransaction(pool, async (client) => {
        const selected = await client.query('SELECT id, user_id, payload FROM free_play_sessions WHERE id = $1 FOR UPDATE', [id]);
        if (!selected.rows.length) throw new FreePlayEngineError('This game session expired. Open the game again.', 404);
        const record = persistedPayload(selected.rows[0].payload, id, String(selected.rows[0].user_id || ''));
        try {
          const result = await operation(client);
          if (persist) await persistPgSession(client, id);
          return result;
        } finally {
          forgetFreePlaySession(record.id);
        }
      });
    } catch (error) {
      if (error instanceof FreePlayEngineError) throw error;
      throw storageUnavailable(error);
    }
  }

  return {
    async initialize() {
      const pool = getPgPool();
      if (!pool) return;
      try {
        await pool.query(`
          CREATE TABLE IF NOT EXISTS free_play_sessions (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            expires_at BIGINT NOT NULL,
            payload JSONB NOT NULL,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
          )
        `);
        await pool.query('CREATE INDEX IF NOT EXISTS free_play_sessions_owner_expiry_idx ON free_play_sessions (user_id, expires_at)');
        await pool.query('CREATE INDEX IF NOT EXISTS free_play_sessions_expiry_idx ON free_play_sessions (expires_at)');
        await pool.query('DELETE FROM free_play_sessions WHERE expires_at <= $1', [Date.now()]);
      } catch (error) { throw storageUnavailable(error); }
    },

    async create(userId, gameName) {
      const pool = getPgPool();
      if (!pool) {
        return withFileStore(filePath, () => createFreePlaySession(userId, gameName));
      }
      return withPgTransaction(pool, async (client) => {
        await client.query('SELECT pg_advisory_xact_lock($1::bigint)', [CREATE_LOCK_ID]);
        const now = Date.now();
        await client.query('DELETE FROM free_play_sessions WHERE expires_at <= $1', [now]);
        const userCount = Number((await client.query('SELECT COUNT(*)::int AS count FROM free_play_sessions WHERE user_id = $1', [userId])).rows[0]?.count || 0);
        if (userCount >= FREE_PLAY_MAX_SESSIONS_PER_USER) throw new FreePlayEngineError('Close an open game before starting another.', 429);
        const totalCount = Number((await client.query('SELECT COUNT(*)::int AS count FROM free_play_sessions')).rows[0]?.count || 0);
        if (totalCount >= FREE_PLAY_MAX_SESSIONS) throw new FreePlayEngineError('Free Play is busy. Try again shortly.', 503);
        let sessionId = '';
        try {
          const session = createFreePlaySession(userId, gameName, { enforceLocalLimits: false });
          sessionId = session.id;
          const record = serializeFreePlaySession(session.id);
          if (!record) throw storageUnavailable(new Error('New session could not be serialized.'));
          await client.query(
            'INSERT INTO free_play_sessions (id, user_id, expires_at, payload) VALUES ($1, $2, $3, $4::jsonb)',
            [record.id, record.userId, record.expiresAt, JSON.stringify(record)],
          );
          return session;
        } finally { if (sessionId) forgetFreePlaySession(sessionId); }
      });
    },

    async get(userId, id) {
      const pool = getPgPool();
      if (!pool) return withFileStore(filePath, () => getFreePlaySession(userId, id));
      return withPgSession(pool, id, async () => getFreePlaySession(userId, id));
    },

    async act(userId, id, action) {
      const pool = getPgPool();
      if (!pool) return withFileStore(filePath, () => actOnFreePlaySession(userId, id, action));
      return withPgSession(pool, id, async () => actOnFreePlaySession(userId, id, action));
    },

    async close(userId, id) {
      const pool = getPgPool();
      if (!pool) {
        withFileStore(filePath, () => closeFreePlaySession(userId, id));
        return;
      }
      return withPgSession(pool, id, async (client) => {
        closeFreePlaySession(userId, id);
        await client.query('DELETE FROM free_play_sessions WHERE id = $1', [id]);
      }, false);
    },
  };
}
