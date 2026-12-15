// @vitest-environment jsdom
/**
 * The entry point: the explorer starts only when it is configured. Without
 * window.__LDE_CONFIG__ (a deployment whose /config.js is missing, answered by
 * the SPA fallback with index.html) the page says so in one sentence instead
 * of a blank page or an explorer pointed nowhere.
 */
import { act, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { initAuth } from './services/auth';
import { startApp } from './startApp';

vi.mock('./services/auth', () => ({ initAuth: vi.fn(async () => undefined) }));
vi.mock('./App', () => ({ default: () => <p>app</p> }));

const w = window as unknown as Record<string, unknown>;
const configured = w.__LDE_CONFIG__ as Record<string, string>;
let root: HTMLDivElement;

beforeEach(() => {
  vi.mocked(initAuth).mockClear();
  root = document.createElement('div');
  document.body.appendChild(root);
});

afterEach(() => {
  // Delete first: a test may leave a getter-only property, which a plain
  // assignment would throw on, hiding that test's own failure.
  delete w.__LDE_CONFIG__;
  w.__LDE_CONFIG__ = configured;
  root.remove();
});

describe('startApp', () => {
  test('without the global, it shows the not-configured message and does not sign in', async () => {
    delete w.__LDE_CONFIG__;
    await act(async () => startApp(root));

    const expected =
      'The explorer is not configured: config.js was not loaded. Check that it is served next to index.html.';
    expect(screen.getByRole('alert')).toHaveTextContent(expected);
    expect(screen.queryByText('app')).not.toBeInTheDocument();
    expect(initAuth).not.toHaveBeenCalled();
  });

  test('with an incomplete global, it names the missing settings and does not sign in', async () => {
    w.__LDE_CONFIG__ = { ...configured, cpsvEditorUrl: '' };
    await act(async () => startApp(root));

    expect(screen.getByRole('alert')).toHaveTextContent(
      'The explorer is not configured: cpsvEditorUrl missing. Set them where the explorer is deployed.'
    );
    expect(initAuth).not.toHaveBeenCalled();
  });

  test('with a complete global, it signs in once and renders the explorer', async () => {
    await act(async () => startApp(root));

    expect(initAuth).toHaveBeenCalledTimes(1);
    expect(screen.getByText('app')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  test('an error other than missing configuration is not swallowed', async () => {
    Object.defineProperty(window, '__LDE_CONFIG__', {
      configurable: true,
      get() {
        throw new TypeError('boom');
      },
    });
    expect(() => startApp(root)).toThrow('boom');
    delete w.__LDE_CONFIG__;
    expect(initAuth).not.toHaveBeenCalled();
  });
});
