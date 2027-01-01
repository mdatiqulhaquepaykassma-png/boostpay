import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost' });
Object.defineProperty(globalThis, 'window', { value: dom.window, configurable: true });
Object.defineProperty(globalThis, 'document', { value: dom.window.document, configurable: true });
Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true });
Object.defineProperty(globalThis, 'HTMLElement', { value: dom.window.HTMLElement, configurable: true });
Object.defineProperty(globalThis, 'MouseEvent', { value: dom.window.MouseEvent, configurable: true });
Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { value: true, configurable: true });

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { BOOSTPAY_GAME_NAMES, VPS_GAMES } = await import('../src/lib/free-play-catalog.ts');
const { FreePlayGame } = await import('../src/components/FreePlayGame.tsx');
const { GameHub } = await import('../src/components/GameHub.tsx');

test('Game Hub offers all named titles in Free Play while keeping Real Money locked', async () => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    await React.act(async () => root.render(React.createElement(GameHub)));
    const playButtons = [...host.querySelectorAll('button')].filter((button) => button.textContent.includes('Play now'));
    const realMoneyButtons = [...host.querySelectorAll('button')].filter((button) => button.textContent.includes('Real Money'));
    assert.equal(playButtons.length, 39);
    assert.equal(realMoneyButtons.length, 39);
    assert.ok(realMoneyButtons.every((button) => button.disabled));
    await React.act(async () => playButtons[0].dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })));
    assert.ok(host.textContent?.includes('Ludo'));
    assert.ok(host.textContent?.includes('practice points'));
  } finally {
    await React.act(async () => root.unmount());
    host.remove();
  }
});

test('all 39 named Free Play screens render and accept an interactive action', async () => {
  const names = [...BOOSTPAY_GAME_NAMES, ...VPS_GAMES.map((game) => game.name)];
  for (const gameName of names) {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
      await React.act(async () => {
        root.render(React.createElement(FreePlayGame, {
          gameName,
          practicePoints: 0,
          onAwardPoints: () => {},
          onResetPoints: () => {},
          onBack: () => {},
        }));
      });
      assert.ok(host.textContent?.includes(gameName), `${gameName}: title should render`);
      const action = [...host.querySelectorAll('button')].find((button) =>
        !button.disabled && !button.textContent.includes('Back to games') && !button.textContent.includes('Reset practice points'),
      );
      assert.ok(action, `${gameName}: should show an enabled play control`);
      await React.act(async () => {
        action.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
      });
      assert.ok(host.textContent?.includes(gameName), `${gameName}: should stay rendered after input`);
    } finally {
      await React.act(async () => root.unmount());
      host.remove();
    }
  }
});
