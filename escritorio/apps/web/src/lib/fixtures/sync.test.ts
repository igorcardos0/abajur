import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { buildManifest, syncFixtures } from '../../../scripts/sync-fixtures.mjs';
import { resolveSpeed } from './create-api';
import { FIXTURES_DIR, FIXTURE_NAMES } from './testing';

const dirs: string[] = [];
function temp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'escritorio-sync-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('scripts/sync-fixtures.mjs', () => {
  it('summarizes the three fixtures without parsing them (counts from expected.json, first line, activity profile)', () => {
    const manifest = buildManifest(FIXTURES_DIR);
    expect(manifest.fixtures.map((f) => f.name).sort()).toEqual([...FIXTURE_NAMES].sort());
    for (const f of manifest.fixtures) {
      expect(f.sessionId).toMatch(/^[0-9a-f-]{36}$/);
      expect(f.projectDir).toMatch(/^C:\\Users\\usuario\\projetos\\/);
      expect(f.events).toBeGreaterThan(1000);
      expect(f.activity[0]).toEqual([0, 1]);
      expect(f.activity.at(-1)?.[1]).toBe(0);
    }
  });

  it('copies only the .jsonl files, idempotently, and publishes the manifest', () => {
    const target = join(temp(), 'fixtures');
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    syncFixtures({ sourceDir: FIXTURES_DIR, targetDir: target });
    const first = statSync(join(target, 'landing-pequena.jsonl')).mtimeMs;
    syncFixtures({ sourceDir: FIXTURES_DIR, targetDir: target });
    expect(statSync(join(target, 'landing-pequena.jsonl')).mtimeMs).toBe(first);
    const published = [
      'landing-pequena.jsonl',
      'produto-medio.jsonl',
      'com-erro-e-correcao.jsonl',
      'manifest.json',
    ];
    for (const file of published) expect(statSync(join(target, file)).size).toBeGreaterThan(0);
    expect(() => statSync(join(target, 'landing-pequena.expected.json'))).toThrow();
    expect(JSON.parse(readFileSync(join(target, 'manifest.json'), 'utf8'))).toMatchObject({
      version: 1,
    });
  });

  it('fails with a clear message when the source is missing or incomplete', () => {
    expect(() => buildManifest(join(temp(), 'nao-existe'))).toThrow(/does not exist.*generator/);
    const empty = temp();
    expect(() => buildManifest(empty)).toThrow(/no \.jsonl file/);
    const broken = temp();
    mkdirSync(broken, { recursive: true });
    writeFileSync(join(broken, 'x.jsonl'), '{}\n');
    expect(() => buildManifest(broken)).toThrow(/x\.expected\.json is missing/);
  });
});

describe('resolveSpeed', () => {
  it('reads ?fixtureSpeed= in dev, with the option and the default behind it', () => {
    expect(resolveSpeed(undefined, '')).toBe(30);
    expect(resolveSpeed(5, '')).toBe(5);
    expect(resolveSpeed(5, '?fixtureSpeed=60')).toBe(60);
    expect(resolveSpeed(5, '?fixtureSpeed=instant')).toBe('instant');
    expect(resolveSpeed('instant', '')).toBe('instant');
    expect(resolveSpeed(5, '?fixtureSpeed=-3')).toBe(5);
    expect(resolveSpeed(5, '?fixtureSpeed=abc')).toBe(5);
    expect(resolveSpeed(0, '')).toBe(30);
  });

  it('ignores the URL in a production build', () => {
    vi.stubEnv('NODE_ENV', 'production');
    expect(resolveSpeed(5, '?fixtureSpeed=60')).toBe(5);
  });
});
