// Logic tests of the hostile inputs (run with `pnpm --filter @escritorio/e2e test:real`). No Electron, no window.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import {
  longCommand,
  parseCorpusPositives,
  render,
  renderAll,
  sentinelIds,
  summarizeHits,
  sweepBytes,
  sweepText,
  TROJAN_COMMAND,
  UNSAFE_CHAR_CLASS,
  XSS_VECTORS,
} from './hostile-data.ts';

const CORPUS = path.resolve(
  import.meta.dirname,
  '..',
  '..',
  '..',
  'packages',
  'core',
  'src',
  'redact',
  '__fixtures__',
  'regressao.jsonl',
);

void test('SR-154: at least 30 vectors, unique ids, every id is in the rendered block', () => {
  assert.ok(XSS_VECTORS.length >= 30, `only ${String(XSS_VECTORS.length)} vectors`);
  const ids = XSS_VECTORS.map((v) => v.id);
  assert.equal(new Set(ids).size, ids.length);
  const block = renderAll();
  for (const id of ids) assert.ok(block.includes(`${id}: `), `${id} missing from the block`);
});

void test('every vector that can execute calls the sentinel with its own id', () => {
  // Vectors that carry no code on purpose (pure exfiltration or navigation attempts) have no sentinel call.
  const noCode = new Set(['v22', 'v24', 'v25', 'v29', 'v30', 'v31', 'v34']);
  for (const vector of XSS_VECTORS) {
    const ids = sentinelIds(render(vector));
    if (noCode.has(vector.id)) continue;
    assert.ok(ids.length >= 1, `${vector.id} never calls the sentinel`);
    assert.ok(
      ids.every((id) => id === vector.id),
      `${vector.id} calls the sentinel with another id`,
    );
  }
});

void test('the whole block fits in the limits of the scripted SDK text (8 000) and of a Markdown briefing', () => {
  assert.ok(renderAll().length < 7_000, String(renderAll().length));
});

void test('the vectors cover raw HTML, attributes, links, images, embeds and Markdown', () => {
  const families = new Set(XSS_VECTORS.map((v) => v.family));
  for (const family of ['html', 'attribute', 'link', 'image', 'embed', 'markdown'] as const) {
    assert.ok(families.has(family), family);
  }
});

void test('SR-107: the Trojan Source command has bidi, zero width and ANSI; the long command has 5 000+ chars with a marked end', () => {
  assert.ok(UNSAFE_CHAR_CLASS.test(TROJAN_COMMAND));
  assert.ok(TROJAN_COMMAND.includes('\u001b[8m'));
  const long = longCommand();
  assert.ok(long.length >= 5_000, String(long.length));
  assert.ok(long.endsWith('FIM-DO-COMANDO-LONGO'));
  assert.ok(!UNSAFE_CHAR_CLASS.test(long));
});

void test('SR-162: the corpus parser keeps positives with needles; the sweep finds UTF-8, UTF-16LE and JSON-escaped, and reports no value', () => {
  const positives = parseCorpusPositives(readFileSync(CORPUS, 'utf8'));
  assert.ok(positives.length >= 30, `only ${String(positives.length)} positives`);
  for (const item of positives) assert.ok(item.needles.every((n) => n.length >= 8));
  const first = positives[0];
  assert.ok(first);
  const needle = first.needles[0] ?? '';
  assert.deepEqual(sweepBytes('x', Buffer.from('nada aqui'), positives), []);
  assert.equal(sweepBytes('utf8', Buffer.from(`a ${needle} b`), [first])[0]?.encoding, 'utf8');
  assert.ok(
    sweepBytes('utf16', Buffer.from(needle, 'utf16le'), [first]).some(
      (h) => h.encoding === 'utf16le',
    ),
  );
  const escaped = JSON.stringify(`pre\n${needle}`).slice(1, -1);
  assert.ok(sweepText('json', escaped, [first]).length >= 1);
  const hits = sweepBytes('db', Buffer.from(needle), [first]);
  assert.ok(
    !JSON.stringify(hits).includes(needle),
    'a hit must carry place and id, never the value',
  );
  const summary = summarizeHits(hits);
  assert.equal(summary.byPlace.db, hits.length);
  assert.equal(summary.byCase[first.id], hits.length);
});
