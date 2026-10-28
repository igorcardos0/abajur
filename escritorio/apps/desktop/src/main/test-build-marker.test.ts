// The packaged TEST build as the bundle sees it: build-mode.ts mocked with TEST_BUILD = true (what tsdown's `define`
// produces with ESCRITORIO_TEST_BUILD=1). Proves the defaults of the functions follow the constant (task O4-IN-02.1).
import { describe, expect, it, vi } from 'vitest';

vi.mock('./build-mode.ts', () => ({ DEV_BUILD: false, TEST_BUILD: true }));

const { applyAppUserModelId, TEST_APP_USER_MODEL_ID, TEST_BUILD_LOG_LINE } =
  await import('./app-identity.ts');
const { refusedSwitches } = await import('./debug-switches.ts');
const { resolveHideWindow, resolveUserDataOverride } = await import('./env.ts');
const { TEST_BUILD_MARKER } = await import('../../scripts/lib/bundle-checks.ts');

describe('with TEST_BUILD = true', () => {
  it('logs the start-up line once per call and registers the test id', () => {
    const lines: string[] = [];
    const ids: string[] = [];
    applyAppUserModelId({ setAppUserModelId: (id) => ids.push(id) }, 'win32', undefined, (line) =>
      lines.push(line),
    );
    expect(ids).toEqual([TEST_APP_USER_MODEL_ID]);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain(TEST_BUILD_LOG_LINE);
    expect(TEST_BUILD_LOG_LINE).toBe('[main] test build');
    // check-bundles looks for the same text.
    expect(TEST_BUILD_MARKER).toBe(TEST_BUILD_LOG_LINE);
  });

  it('the defaults follow the constant', () => {
    expect(refusedSwitches(['a.exe', '--inspect=0', '--remote-debugging-port=0'], true)).toEqual(
      [],
    );
    expect(refusedSwitches(['a.exe', '--inspect-brk=0'], true)).toEqual(['inspect-brk']);
    expect(resolveHideWindow({ ESCRITORIO_TEST_HIDE_WINDOW: '1' }, true)).toEqual({ hide: true });
    expect(() =>
      resolveUserDataOverride(
        { ESCRITORIO_USER_DATA_DIR: 'C:\\Users\\me\\AppData\\Roaming\\X' },
        true,
      ),
    ).toThrow(/temporary directory/);
  });
});
