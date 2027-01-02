import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost' });
for (const [key, value] of Object.entries({
  window: dom.window,
  document: dom.window.document,
  navigator: dom.window.navigator,
  HTMLElement: dom.window.HTMLElement,
  MouseEvent: dom.window.MouseEvent,
  localStorage: dom.window.localStorage,
  IS_REACT_ACT_ENVIRONMENT: true,
})) Object.defineProperty(globalThis, key, { value, configurable: true });

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { BOOSTPAY_GAME_NAMES, VPS_GAMES, getFreePlayKind } = await import('../src/lib/free-play-catalog.ts');
const { FreePlayGame } = await import('../src/components/FreePlayGame.tsx');
const { GameHub } = await import('../src/components/GameHub.tsx');
let callCount = 0;

globalThis.fetch = async (input, init = {}) => {
  callCount += 1;
  const url = String(input);
  if (url === '/api/freeplay/sessions' && init.method === 'POST') {
    const { gameName } = JSON.parse(String(init.body));
    return mockResponse({ session: mockSession(gameName) });
  }
  if (url.includes('/actions') && init.method === 'POST') {
    const id = decodeURIComponent(url.split('/').at(-2));
    return mockResponse({ session: { ...mockSessionById(id), message: 'Action accepted by mock engine.' } });
  }
  if (url.includes('/api/freeplay/sessions/') && init.method === 'DELETE') return mockResponse({ success: true });
  if (url.includes('/api/freeplay/sessions/')) {
    const id = decodeURIComponent(url.split('/').at(-1));
    return mockResponse({ session: mockSessionById(id) });
  }
  throw new Error(`Unexpected fetch in Free Play UI test: ${url}`);
};

const sessionById = new Map();
function mockSession(gameName) {
  const session = {
    id: `test-${gameName.replaceAll(' ', '-')}`,
    gameName,
    kind: getFreePlayKind(gameName),
    status: 'ready',
    score: 0,
    message: 'Free-play round ready.',
    state: getFreePlayKind(gameName) === 'quiz' ? { index: 0, total: 8, correct: 0, question: 'Choose an answer.', options: ['A', 'B', 'C', 'D'], answered: false, secondsLeft: 15 } : {},
    createdAt: Date.now(),
    expiresAt: Date.now() + 60_000,
  };
  sessionById.set(session.id, session);
  return session;
}
function mockSessionById(id) {
  return sessionById.get(id) ?? mockSession('Ludo');
}
function mockResponse(payload) {
  return { ok: true, status: 200, json: async () => payload };
}

async function render(root, element) {
  await React.act(async () => {
    root.render(element);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

test('Game Hub offers all named titles in Free Play while keeping Real Money locked', async () => {
  const host = document.createElement('div'); document.body.appendChild(host);
  const root = createRoot(host);
  try {
    await render(root, React.createElement(GameHub));
    const playButtons = [...host.querySelectorAll('button')].filter((button) => button.textContent.includes('Play now'));
    const realMoneyButtons = [...host.querySelectorAll('button')].filter((button) => button.textContent.includes('Real Money'));
    assert.equal(playButtons.length, 39);
    assert.equal(realMoneyButtons.length, 39);
    assert.ok(realMoneyButtons.every((button) => button.disabled));
    await React.act(async () => playButtons[0].dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })));
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.ok(host.textContent?.includes('Ludo'));
    assert.ok(host.textContent?.includes('Server Free Play'));
  } finally {
    await React.act(async () => root.unmount());
    host.remove();
  }
});

test('all 39 named server-driven screens render and send an action', async () => {
  callCount = 0;
  const names = [...BOOSTPAY_GAME_NAMES, ...VPS_GAMES.map((game) => game.name)];
  for (const gameName of names) {
    const host = document.createElement('div'); document.body.appendChild(host);
    const root = createRoot(host);
    try {
      await render(root, React.createElement(FreePlayGame, { gameName, onBack: () => {} }));
      assert.ok(host.textContent?.includes(gameName), `${gameName}: title should render`);
      const action = [...host.querySelectorAll('button')].find((button) =>
        !button.disabled && !button.textContent.includes('Back to games') && !button.textContent.includes('Real Money'),
      );
      assert.ok(action, `${gameName}: should show an enabled engine control`);
      await React.act(async () => action.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })));
      await new Promise((resolve) => setTimeout(resolve, 0));
      assert.ok(host.textContent?.includes(gameName), `${gameName}: should stay rendered after server action`);
    } finally {
      await React.act(async () => root.unmount());
      host.remove();
    }
  }
  assert.ok(callCount >= 78, 'each title should create a session and send a server action');
});
