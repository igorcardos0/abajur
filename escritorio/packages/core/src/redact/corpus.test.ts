// Corpus test (SR-068, SR-072): five metrics over docs/seguranca/corpus-segredos.md + __fixtures__/regressao.jsonl.
// The output lists only case ids and rule ids, never a value of the corpus.
import { describe, expect, it } from 'vitest';
import { getRedactStats, redactEvent, redactText, resetRedactStats } from './index.ts';
import {
  IDENTIFIER_CATEGORIES,
  loadCorpus,
  loadRegression,
  type CorpusCase,
} from './test-utils/corpus.ts';

const corpus = loadCorpus();
const regression = loadRegression();
const cases: CorpusCase[] = [...corpus, ...regression];

const STRUCTURAL = ['session_id', 'hook_event_name', 'tool_name'] as const;

interface Outcome {
  id: string;
  ok: boolean;
  leaked: number;
  preserved: boolean;
  idempotent: boolean;
  jsonValid: boolean | null;
  structuralOk: boolean | null;
  rules: string[];
}

function firedRules(text: string): string[] {
  resetRedactStats();
  redactText(text);
  const s = getRedactStats();
  return Object.keys(s.rules).concat(
    s.continuation ? ['continuation'] : [],
    s.base64 ? ['base64'] : [],
  );
}

function run(c: CorpusCase): Outcome {
  const out = redactText(c.entrada);
  const leaked = c.mascarar.filter((m) => out.includes(m)).length;
  const preserved =
    c.polaridade === 'positivo'
      ? c.preservar.every((p) => out.includes(p))
      : out.includes(c.entrada);
  const idempotent = redactText(out) === out;
  let jsonValid: boolean | null = null;
  let structuralOk: boolean | null = null;
  if (c.contexto === 'json' || c.contexto === 'json_escapado') {
    const parsed = JSON.parse(c.entrada) as Record<string, unknown>;
    const serialized = JSON.stringify(redactEvent(parsed));
    let back: Record<string, unknown> | null = null;
    try {
      back = JSON.parse(serialized) as Record<string, unknown>;
      jsonValid = true;
    } catch {
      jsonValid = false;
    }
    const noLeak = c.mascarar.every(
      (m) => !serialized.includes(m) && !serialized.includes(JSON.stringify(m).slice(1, -1)),
    );
    structuralOk = noLeak && back !== null && STRUCTURAL.every((k) => back[k] === parsed[k]);
  }
  const ok =
    leaked === 0 && preserved && idempotent && jsonValid !== false && structuralOk !== false;
  return {
    id: c.id,
    ok,
    leaked,
    preserved,
    idempotent,
    jsonValid,
    structuralOk,
    rules: firedRules(c.entrada),
  };
}

const outcomes = cases.map((c) => ({ c, o: run(c) }));
const positives = outcomes.filter(({ c }) => c.polaridade === 'positivo');
const negatives = outcomes.filter(({ c }) => c.polaridade === 'negativo');
const totalSnippets = positives.reduce((n, { c }) => n + c.mascarar.length, 0);
const leakedSnippets = positives.reduce((n, { o }) => n + o.leaked, 0);
const recall = (totalSnippets - leakedSnippets) / totalSnippets;
const fpCases = negatives.filter(({ o }) => !o.preserved);
const fpRate = fpCases.length / negatives.length;
const fpIdentifier = fpCases.filter(({ c }) =>
  IDENTIFIER_CATEGORIES.some((re) => re.test(c.categoria)),
);
const preservation = positives.filter(({ o }) => o.preserved).length / positives.length;
const idempotency = outcomes.filter(({ o }) => o.idempotent).length / outcomes.length;
const jsonCases = outcomes.filter(({ o }) => o.jsonValid !== null);
const jsonValid =
  jsonCases.filter(({ o }) => o.jsonValid === true && o.structuralOk === true).length /
  jsonCases.length;

describe('corpus de segredos (SR-068) + regressão (SR-072)', () => {
  it('prints the five metrics (ids and rules only)', () => {
    const pct = (x: number): string => `${(x * 100).toFixed(2)} %`;
    const failing = outcomes
      .filter(({ o }) => !o.ok)
      .map(
        ({ o }) =>
          `${o.id} [${o.rules.join(',') || '-'}]${o.leaked ? ` vazou ${String(o.leaked)}` : ''}${o.preserved ? '' : ' preservação'}${o.idempotent ? '' : ' idempotência'}${o.jsonValid === false || o.structuralOk === false ? ' json' : ''}`,
      );
    const lines = [
      `casos: ${String(corpus.length)} do corpus + ${String(regression.length)} de regressão (${String(positives.length)} positivos, ${String(negatives.length)} negativos)`,
      `recall por trecho: ${pct(recall)} (${String(totalSnippets - leakedSnippets)}/${String(totalSnippets)})`,
      `falso positivo: ${pct(fpRate)} (${String(fpCases.length)}/${String(negatives.length)}); identificadores: ${String(fpIdentifier.length)}`,
      `preservação: ${pct(preservation)}`,
      `idempotência: ${pct(idempotency)}`,
      `JSON válido (redactEvent, campos estruturais intactos): ${pct(jsonValid)} (${String(jsonCases.length)} casos)`,
      `falhas: ${failing.length ? failing.join('; ') : 'nenhuma'}`,
    ];
    process.stdout.write(`${lines.join('\n')}\n`);
    expect(lines).toHaveLength(7);
  });

  it('recall per snippet >= 99 %', () => {
    expect(recall).toBeGreaterThanOrEqual(0.99);
  });
  it('0 false positives on the negatives (and 0 on identifier categories)', () => {
    expect(fpCases.map(({ c }) => c.id)).toEqual([]);
    expect(fpIdentifier.map(({ c }) => c.id)).toEqual([]);
  });
  it('preservation >= 95 %', () => {
    expect(preservation).toBeGreaterThanOrEqual(0.95);
  });
  it('idempotency 100 %', () => {
    expect(outcomes.filter(({ o }) => !o.idempotent).map(({ o }) => o.id)).toEqual([]);
  });
  it('JSON valid 100 % via redactEvent, no snippet, structural fields intact', () => {
    expect(
      jsonCases.filter(({ o }) => !(o.jsonValid && o.structuralOk)).map(({ o }) => o.id),
    ).toEqual([]);
  });
  it('regression ids are unique and never reuse corpus ids', () => {
    const ids = cases.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const r of regression) expect(r.id).toMatch(/^[PN]-R\d{3}$/);
  });
});
