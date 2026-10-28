import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  buildManifest,
  readEnvValue,
  resolveAdapter,
  runSync,
  syncFixtures,
  wantsFixtures,
} from '../../../scripts/sync-fixtures.mjs';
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

describe('sync-fixtures publishes only for a fixtures build (O2-FE-02)', () => {
  it('reads the adapter like Next: the environment, then .env.<mode>.local, .env.local, .env.<mode>, .env', () => {
    const web = temp();
    expect(resolveAdapter({ mode: 'build', env: {}, webRoot: web })).toBe('');
    writeFileSync(
      join(web, '.env'),
      'OTHER=1\nNEXT_PUBLIC_ESCRITORIO_ADAPTER=fixtures # a comment\n',
    );
    expect(resolveAdapter({ mode: 'build', env: {}, webRoot: web })).toBe('fixtures');
    writeFileSync(
      join(web, '.env.production'),
      'export NEXT_PUBLIC_ESCRITORIO_ADAPTER="preload"\n',
    );
    expect(resolveAdapter({ mode: 'build', env: {}, webRoot: web })).toBe('preload');
    // dev does not read .env.production
    expect(resolveAdapter({ mode: 'dev', env: {}, webRoot: web })).toBe('fixtures');
    writeFileSync(join(web, '.env.local'), "NEXT_PUBLIC_ESCRITORIO_ADAPTER='fixtures'\n");
    expect(resolveAdapter({ mode: 'build', env: {}, webRoot: web })).toBe('fixtures');
    writeFileSync(join(web, '.env.development.local'), 'NEXT_PUBLIC_ESCRITORIO_ADAPTER=preload\n');
    expect(resolveAdapter({ mode: 'dev', env: {}, webRoot: web })).toBe('preload');
    // the environment wins over every file
    expect(
      resolveAdapter({
        mode: 'build',
        env: { NEXT_PUBLIC_ESCRITORIO_ADAPTER: 'preload' },
        webRoot: web,
      }),
    ).toBe('preload');
    expect(readEnvValue(join(web, 'nao-existe'), 'X')).toBeUndefined();
  });

  it('a build publishes only with fixtures; dev publishes unless it is preload', () => {
    expect(wantsFixtures('build', 'fixtures')).toBe(true);
    expect(wantsFixtures('build', 'preload')).toBe(false);
    expect(wantsFixtures('build', '')).toBe(false);
    expect(wantsFixtures('dev', '')).toBe(true);
    expect(wantsFixtures('dev', 'fixtures')).toBe(true);
    expect(wantsFixtures('dev', 'preload')).toBe(false);
  });

  it('runSync copies for a fixtures build and deletes public/fixtures for any other build', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const web = temp();
    const target = join(web, 'public', 'fixtures');
    const run = (mode: 'dev' | 'build', adapter?: string) =>
      runSync({
        mode,
        env: (adapter === undefined
          ? {}
          : { NEXT_PUBLIC_ESCRITORIO_ADAPTER: adapter }) as NodeJS.ProcessEnv,
        webRoot: web,
        sourceDir: FIXTURES_DIR,
        targetDir: target,
      });
    expect(run('build', 'fixtures')).toBe('copied');
    expect(statSync(join(target, 'manifest.json')).size).toBeGreaterThan(0);
    expect(run('build')).toBe('removed');
    expect(() => statSync(target)).toThrow();
    expect(run('dev')).toBe('copied');
    expect(run('build', 'preload')).toBe('removed');
    expect(() => statSync(target)).toThrow();
    // nothing to remove is fine
    expect(run('build', 'preload')).toBe('removed');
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
