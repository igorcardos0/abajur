// Test helper (not shipped): loads the secrets corpus (docs/seguranca/corpus-segredos.md §1) and the regression file
// (SR-072). Uses node:fs, so it is only imported by tests and benches.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export interface CorpusCase {
  id: string;
  polaridade: 'positivo' | 'negativo';
  categoria: string;
  contexto: string;
  entrada: string;
  mascarar: string[];
  preservar: string[];
  nota: string;
}

export const CORPUS_PATH = fileURLToPath(
  new URL('../../../../../docs/seguranca/corpus-segredos.md', import.meta.url),
);
export const REGRESSION_PATH = fileURLToPath(
  new URL('../__fixtures__/regressao.jsonl', import.meta.url),
);
export const RULES_PATH = fileURLToPath(new URL('../../../redact/rules.json', import.meta.url));

function parseJsonl(text: string): CorpusCase[] {
  return text
    .split(/\r?\n/)
    .filter((l) => l.trim() !== '')
    .map((l) => JSON.parse(l) as CorpusCase);
}

export function loadCorpus(): CorpusCase[] {
  const md = readFileSync(CORPUS_PATH, 'utf8');
  const block = /^<!-- corpus:begin -->\r?\n([\s\S]*?)^<!-- corpus:end -->\r?$/m.exec(md)?.[1];
  if (block === undefined) throw new Error('corpus: bloco não encontrado');
  return parseJsonl(block.slice(block.indexOf('```jsonl') + 8, block.lastIndexOf('```')));
}

export function loadRegression(): CorpusCase[] {
  return parseJsonl(readFileSync(REGRESSION_PATH, 'utf8'));
}

/** Categories where a false positive breaks replay/idempotency: limit 0 (SR-068). */
export const IDENTIFIER_CATEGORIES = [
  /^commit_hash/,
  /^uuid_/,
  /^ulid$/,
  /^sha256_arquivo$/,
  /^integrity_sha512$/,
  /^id_estrutural$/,
  /^digest_imagem$/,
  /^marcador_redact$/,
];
