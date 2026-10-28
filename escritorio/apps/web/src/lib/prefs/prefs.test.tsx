import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_PREFS,
  PREFS_STORAGE_KEY,
  parsePrefs,
  resetPrefsForTests,
  usePrefs,
} from './index';

function Probe() {
  const [prefs, set] = usePrefs();
  return (
    <div>
      <output data-testid="scale">{prefs.uiScale}</output>
      <output data-testid="nav">{String(prefs.navExpanded)}</output>
      <button
        onClick={() => {
          set({ uiScale: 125, motion: 'reduce', navExpanded: true });
        }}
      >
        go
      </button>
      <button
        onClick={() => {
          set({ uiScale: 77 as never });
        }}
      >
        bad
      </button>
    </div>
  );
}

beforeEach(() => {
  window.localStorage.clear();
  resetPrefsForTests();
  document.documentElement.removeAttribute('data-motion');
  document.documentElement.style.fontSize = '';
});
afterEach(() => {
  window.localStorage.clear();
  resetPrefsForTests();
});

describe('parsePrefs', () => {
  it('falls back to defaults on garbage', () => {
    expect(parsePrefs(null)).toEqual(DEFAULT_PREFS);
    expect(parsePrefs('not json')).toEqual(DEFAULT_PREFS);
    expect(parsePrefs('[1]')).toEqual(DEFAULT_PREFS);
  });
  it('keeps valid fields and drops invalid ones', () => {
    const parsed = parsePrefs(JSON.stringify({ uiScale: 150, motion: 'bogus', navExpanded: true }));
    expect(parsed.uiScale).toBe(150);
    expect(parsed.motion).toBe('system');
    expect(parsed.navExpanded).toBe(true);
  });
});

describe('usePrefs', () => {
  it('persists, applies font-size and data-motion', () => {
    render(<Probe />);
    fireEvent.click(screen.getByText('go'));
    expect(screen.getByTestId('scale')).toHaveTextContent('125');
    expect(document.documentElement.style.fontSize).toBe('125%');
    expect(document.documentElement.getAttribute('data-motion')).toBe('reduce');
    const stored: unknown = JSON.parse(window.localStorage.getItem(PREFS_STORAGE_KEY) ?? '{}');
    expect(stored).toMatchObject({ uiScale: 125, navExpanded: true });
  });
  it('ignores invalid values', () => {
    render(<Probe />);
    fireEvent.click(screen.getByText('bad'));
    expect(screen.getByTestId('scale')).toHaveTextContent('100');
  });
  it('syncs with another tab through the storage event', () => {
    render(<Probe />);
    act(() => {
      window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify({ navExpanded: true }));
      window.dispatchEvent(new StorageEvent('storage', { key: PREFS_STORAGE_KEY }));
    });
    expect(screen.getByTestId('nav')).toHaveTextContent('true');
  });
  it('survives a storage that throws', () => {
    const blocked = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    try {
      render(<Probe />);
      fireEvent.click(screen.getByText('go'));
      expect(screen.getByTestId('scale')).toHaveTextContent('125');
    } finally {
      blocked.mockRestore();
    }
  });
});
