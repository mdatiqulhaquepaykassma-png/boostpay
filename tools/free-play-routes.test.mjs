import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { createFreePlayRouter } from '../src/lib/free-play-router.ts';
import { createFreePlaySessionService } from '../src/lib/free-play-persistence.ts';

async function listen(app) {
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  const { port } = server.address();
  return { server, baseUrl: `http://127.0.0.1:${port}/api/freeplay` };
}
async function close(server) {
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
}
async function jsonRequest(baseUrl, route, { token, method = 'GET', body } = {}) {
  const response = await fetch(`${baseUrl}${route}`, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { response, body: await response.json() };
}

test('authenticated Free Play HTTP routes persist real engine state and reject unauthorized access', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'boostpay-freeplay-routes-'));
  const service = createFreePlaySessionService({ getPgPool: () => null, filePath: path.join(tempDir, 'sessions.json') });
  const app = express();
  app.use(express.json());
  const rateCaps = [];
  const authenticate = (req, res, next) => {
    const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    if (!token) return res.status(401).json({ error: 'Authentication required.' });
    req.authUserId = token;
    next();
  };
  const rateLimit = (maxPerMinute) => {
    rateCaps.push(maxPerMinute);
    return (_req, _res, next) => next();
  };
  app.use('/api/freeplay', createFreePlayRouter({ requireUser: authenticate, rateLimit, sessions: service }));
  const { server, baseUrl } = await listen(app);
  try {
    const anonymousCatalog = await jsonRequest(baseUrl, '/catalog');
    assert.equal(anonymousCatalog.response.status, 401);

    const catalog = await jsonRequest(baseUrl, '/catalog', { token: 'route-user' });
    assert.equal(catalog.response.status, 200);
    assert.equal(catalog.body.games.length, 39);
    assert.equal(catalog.body.realMoneyEnabled, false);
    assert.equal(catalog.response.headers.get('cache-control'), 'no-store');

    const created = await jsonRequest(baseUrl, '/sessions', { token: 'route-user', method: 'POST', body: { gameName: 'Spin' } });
    assert.equal(created.response.status, 201);
    assert.equal(created.body.session.gameName, 'Spin');
    assert.equal(created.body.realMoneyEnabled, false);
    assert.equal('wallet' in created.body.session, false);

    const actionBody = { type: 'spin', actionId: 'http_action_001' };
    const firstAction = await jsonRequest(baseUrl, `/sessions/${created.body.session.id}/actions`, { token: 'route-user', method: 'POST', body: actionBody });
    const replayAction = await jsonRequest(baseUrl, `/sessions/${created.body.session.id}/actions`, { token: 'route-user', method: 'POST', body: actionBody });
    assert.equal(firstAction.response.status, 200);
    assert.deepEqual(replayAction.body.session, firstAction.body.session);

    const crossAccount = await jsonRequest(baseUrl, `/sessions/${created.body.session.id}`, { token: 'different-user' });
    assert.equal(crossAccount.response.status, 403);

    const invalidGame = await jsonRequest(baseUrl, '/sessions', { token: 'route-user', method: 'POST', body: { gameName: '__proto__' } });
    assert.equal(invalidGame.response.status, 404);

    const closed = await jsonRequest(baseUrl, `/sessions/${created.body.session.id}`, { token: 'route-user', method: 'DELETE' });
    assert.equal(closed.response.status, 200);
    const afterClose = await jsonRequest(baseUrl, `/sessions/${created.body.session.id}`, { token: 'route-user' });
    assert.equal(afterClose.response.status, 404);
    assert.deepEqual([...new Set(rateCaps)].sort((a, b) => a - b), [20, 60, 120]);
  } finally {
    await close(server);
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
