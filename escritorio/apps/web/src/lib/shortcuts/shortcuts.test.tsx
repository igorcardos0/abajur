import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { SHORTCUTS, cycleRegion, matchesKey, spokenKeys, useShortcut } from './index';

const press = (init: KeyboardEventInit) => new KeyboardEvent('keydown', init);

describe('matchesKey', () => {
  it('matches the exact chord, with Ctrl or Cmd', () => {
    expect(matchesKey(press({ key: '1', ctrlKey: true }), { key: '1', ctrl: true })).toBe(true);
    expect(matchesKey(press({ key: '1', metaKey: true }), { key: '1', ctrl: true })).toBe(true);
    expect(
      matchesKey(press({ key: 'L', ctrlKey: true, shiftKey: true }), {
        key: 'l',
        ctrl: true,
        shift: true,
      }),
    ).toBe(true);
  });
  it('rejects extra or missing modifiers', () => {
    expect(matchesKey(press({ key: '1' }), { key: '1', ctrl: true })).toBe(false);
    expect(
      matchesKey(press({ key: '1', ctrlKey: true, shiftKey: true }), { key: '1', ctrl: true }),
    ).toBe(false);
    expect(matchesKey(press({ key: 'F6', altKey: true }), { key: 'F6' })).toBe(false);
  });
});

function Listener({ onKey, enabled = true }: { onKey: () => void; enabled?: boolean }) {
  useShortcut({ key: '/', ctrl: true }, onKey, enabled);
  return null;
}

describe('useShortcut', () => {
  it('runs the latest handler, prevents the default and can be disabled', () => {
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = render(<Listener onKey={first} />);
    const event = new KeyboardEvent('keydown', { key: '/', ctrlKey: true, cancelable: true });
    window.dispatchEvent(event);
    expect(first).toHaveBeenCalledOnce();
    expect(event.defaultPrevented).toBe(true);
    rerender(<Listener onKey={second} />);
    fireEvent.keyDown(window, { key: '/', ctrlKey: true });
    expect(second).toHaveBeenCalledOnce();
    rerender(<Listener onKey={second} enabled={false} />);
    fireEvent.keyDown(window, { key: '/', ctrlKey: true });
    expect(second).toHaveBeenCalledOnce();
  });

  it('ignores keys already handled by a control', () => {
    const handler = vi.fn();
    render(<Listener onKey={handler} />);
    const event = new KeyboardEvent('keydown', { key: '/', ctrlKey: true, cancelable: true });
    event.preventDefault();
    window.dispatchEvent(event);
    expect(handler).not.toHaveBeenCalled();
  });
});

describe('shortcut list (README section 6)', () => {
  it('covers every context and never offers approve, stop or delete', () => {
    const contexts = new Set(SHORTCUTS.map((s) => s.context));
    expect([...contexts].sort()).toEqual([
      'console',
      'global',
      'panel',
      'replay',
      'scene',
      'session',
    ]);
    const text = JSON.stringify(SHORTCUTS);
    expect(text).not.toMatch(/approve|aprov|stop|parar|delete|apagar/i);
  });

  it('single-key shortcuts exist only in scene and replay contexts (WCAG 2.1.4)', () => {
    for (const shortcut of SHORTCUTS) {
      const modified = shortcut.keys.some(
        (key) => key === 'Ctrl' || key === 'Shift' || key === 'Alt',
      );
      if (!modified && shortcut.keys.length === 1 && shortcut.keys[0]?.length === 1) {
        expect(['scene', 'replay']).toContain(shortcut.context);
      }
    }
  });

  it('spells the key caps for screen readers', () => {
    expect(spokenKeys(['Ctrl', 'Shift', 'L'])).toBe('Control mais Shift mais L');
    expect(spokenKeys(['Ctrl', ','])).toBe('Control mais vírgula');
    expect(spokenKeys(['←', '→'])).toBe('seta para a esquerda mais seta para a direita');
  });
});

describe('cycleRegion', () => {
  function Layout() {
    return (
      <div>
        <header data-region="titlebar">
          <button>barra</button>
        </header>
        <nav data-region="nav">
          <a href="/x">item</a>
        </nav>
        <main data-region="content" tabIndex={-1}>
          <p>sem controles</p>
        </main>
        <div data-region="panel" hidden>
          <button>painel</button>
        </div>
      </div>
    );
  }

  it('walks title bar, navigation and content, skipping hidden regions, in both directions', () => {
    render(<Layout />);
    screen.getByRole('button', { name: 'barra' }).focus();
    cycleRegion(1);
    expect(screen.getByRole('link', { name: 'item' })).toHaveFocus();
    cycleRegion(1);
    expect(screen.getByRole('main')).toHaveFocus();
    cycleRegion(1);
    expect(screen.getByRole('button', { name: 'barra' })).toHaveFocus();
    cycleRegion(-1);
    expect(screen.getByRole('main')).toHaveFocus();
  });

  it('does nothing when there are no regions', () => {
    render(<p>nada</p>);
    expect(cycleRegion(1)).toBe(false);
  });
});
