import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { HooksErrorCode } from '../errors.ts';
import { BOM_TAB, CRLF4, formatJson, formatText, LF2 } from './format.ts';

/**
 * The 15 `settings.json` scenarios of SR-015 / HI-03 (see `fixtures/settings/README.md`).
 *
 * Content comes from `fixtures/settings/*.json` (prettier-friendly files). The byte-level traits that Git or
 * Prettier would normalise away (CRLF, BOM, tabs, missing final newline, invalid UTF-8, invalid JSON) are applied
 * here, when the bytes are built.
 */

const FIXTURES = join(import.meta.dirname, '..', '..', 'fixtures', 'settings');

function fixture(name: string): unknown {
  return JSON.parse(readFileSync(join(FIXTURES, name), 'utf8')) as unknown;
}

export const FIXTURE_BIN_DIR = 'C:\\Escritorio Fixture\\resources\\hooks';

export interface AcceptedScenario {
  readonly id: number;
  readonly name: string;
  readonly kind: 'accepted';
  /** `null` = the file does not exist. */
  readonly bytes: Uint8Array | null;
  /**
   * What `uninstall(install(x))` must give back: the original bytes (`exact`), the original data without any
   * entry of ours (`without-ours`, when the fixture already holds some) or `{}` (cases 1 and 2).
   */
  readonly afterUninstall: 'exact' | 'without-ours' | 'empty-object';
  /** Expected layout of the written file (undefined = default LF, 2 spaces). */
  readonly layout?: { eol: '\n' | '\r\n'; indent: string; bom: boolean; finalNewline: boolean };
}

export interface RefusedScenario {
  readonly id: number;
  readonly name: string;
  readonly kind: 'refused';
  readonly bytes: Uint8Array;
  readonly code: HooksErrorCode;
}

export type Scenario = AcceptedScenario | RefusedScenario;

const enc = (text: string): Uint8Array => new TextEncoder().encode(text);

export function acceptedScenarios(): AcceptedScenario[] {
  return [
    { id: 1, name: 'inexistente', kind: 'accepted', bytes: null, afterUninstall: 'empty-object' },
    {
      id: 2,
      name: 'vazio (0 bytes)',
      kind: 'accepted',
      bytes: new Uint8Array(0),
      afterUninstall: 'empty-object',
    },
    {
      id: 2,
      name: 'so espacos e quebras',
      kind: 'accepted',
      bytes: enc('  \r\n\t \n'),
      afterUninstall: 'empty-object',
    },
    {
      id: 3,
      name: 'objeto vazio',
      kind: 'accepted',
      bytes: formatJson(fixture('03-objeto-vazio.json'), LF2),
      afterUninstall: 'exact',
    },
    {
      id: 4,
      name: 'sem hooks, com permissions/env/model/chaves desconhecidas',
      kind: 'accepted',
      bytes: formatJson(fixture('04-sem-hooks.json'), LF2),
      afterUninstall: 'exact',
    },
    {
      id: 5,
      name: 'hooks de terceiros, CRLF + 4 espacos',
      kind: 'accepted',
      bytes: formatJson(fixture('05-hooks-de-terceiros.json'), CRLF4),
      afterUninstall: 'exact',
      layout: CRLF4,
    },
    {
      id: 6,
      name: 'hook do usuario parecido com o nosso',
      kind: 'accepted',
      bytes: formatJson(fixture('06-hook-parecido.json'), LF2),
      afterUninstall: 'exact',
    },
    {
      id: 7,
      name: 'versao antiga do Escritorio (http + v0)',
      kind: 'accepted',
      bytes: formatJson(fixture('07-versao-antiga.json'), LF2),
      afterUninstall: 'without-ours',
    },
    {
      id: 8,
      name: 'ja instalado',
      kind: 'accepted',
      bytes: formatJson(fixture('08-ja-instalado.json'), LF2),
      afterUninstall: 'without-ours',
    },
    {
      id: 9,
      name: 'BOM + tab + sem quebra final',
      kind: 'accepted',
      bytes: formatJson(fixture('05-hooks-de-terceiros.json'), BOM_TAB),
      afterUninstall: 'exact',
      layout: BOM_TAB,
    },
    {
      id: 10,
      name: 'disableAllHooks + allowedHttpHookUrls',
      kind: 'accepted',
      bytes: formatJson(fixture('10-hooks-desativados.json'), LF2),
      afterUninstall: 'exact',
    },
  ];
}

export function refusedScenarios(): RefusedScenario[] {
  const invalidUtf8 = Uint8Array.from([...enc('{"model":"'), 0xff, 0xfe, ...enc('"}')]);
  return [
    {
      id: 11,
      name: 'JSONC com comentarios',
      kind: 'refused',
      bytes: formatText('{\n  // comentario\n  "model": "x"\n}', LF2),
      code: 'SETTINGS_COMMENTS_NOT_ALLOWED',
    },
    {
      id: 11,
      name: 'JSONC com comentario de bloco',
      kind: 'refused',
      bytes: formatText('{\n  "model": "x" /* nota */\n}', LF2),
      code: 'SETTINGS_COMMENTS_NOT_ALLOWED',
    },
    {
      id: 12,
      name: 'virgula sobrando',
      kind: 'refused',
      bytes: formatText('{\n  "model": "x",\n}', LF2),
      code: 'SETTINGS_TRAILING_COMMA',
    },
    {
      id: 13,
      name: 'raiz array',
      kind: 'refused',
      bytes: formatText('[]', LF2),
      code: 'SETTINGS_ROOT_NOT_OBJECT',
    },
    {
      id: 14,
      name: 'chave duplicada',
      kind: 'refused',
      bytes: formatText('{\n  "model": "a",\n  "model": "b"\n}', LF2),
      code: 'SETTINGS_DUPLICATE_KEY',
    },
    {
      id: 15,
      name: 'UTF-8 invalido',
      kind: 'refused',
      bytes: invalidUtf8,
      code: 'SETTINGS_NOT_UTF8',
    },
  ];
}

/** Fixture content (parsed) for tests that need the plain data. */
export function fixtureData(name: string): unknown {
  return fixture(name);
}
