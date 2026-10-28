import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import type { JsonObject } from '@escritorio/contracts';
import { describe, expect, it } from 'vitest';
import {
  PAYLOAD_COMPRESS_THRESHOLD,
  PAYLOAD_ENC_DEFLATE,
  PAYLOAD_ENC_DEFLATE_DICT_V1,
  PAYLOAD_ENC_JSON,
  PayloadCodecError,
  decodePayload,
  encodePayload,
} from './payload-codec.ts';
import { PAYLOAD_DICTIONARY_V1 } from './payload-dictionary.ts';

const FIXTURE = new URL('../../../tests/fixtures/events/landing-pequena.jsonl', import.meta.url);

function bigPayload(): JsonObject {
  return {
    session_id: 'a1b2c3d4-0000-4000-8000-000000000000',
    hook_event_name: 'PostToolUse',
    tool_name: 'Read',
    tool_input: { file_path: 'C:\\Users\\usuario\\projetos\\app\\src\\index.ts' },
    tool_response: { content: 'x'.repeat(600) },
  };
}

function catchCode(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    if (e instanceof PayloadCodecError) return e.code;
    throw e;
  }
  return 'NO_ERROR';
}

describe('payload dictionary v1', () => {
  it('is frozen: the SHA-256 never changes (old rows depend on it)', () => {
    expect(PAYLOAD_DICTIONARY_V1.length).toBe(7652);
    expect(createHash('sha256').update(PAYLOAD_DICTIONARY_V1).digest('hex')).toBe(
      '74ffd230573f2f95d981994ff4b06e93ee9ebdf970581bfdeab6564a756b6a3d',
    );
  });
});

describe('encodePayload / decodePayload', () => {
  it('keeps small payloads as plain JSON (enc 0)', () => {
    const small = { control_ref: 'f2716f58-7e63-462f-9ab1-104923e6cf98' };
    const out = encodePayload(small);
    expect(out.enc).toBe(PAYLOAD_ENC_JSON);
    expect(out.data.toString('utf8')).toBe(JSON.stringify(small));
    expect(decodePayload(out.enc, out.data)).toEqual(small);
  });

  it('compresses with the dictionary above the threshold (enc 2) and round-trips', () => {
    const p = bigPayload();
    const out = encodePayload(p);
    expect(out.enc).toBe(PAYLOAD_ENC_DEFLATE_DICT_V1);
    expect(out.data.length).toBeLessThan(Buffer.byteLength(JSON.stringify(p)));
    expect(decodePayload(out.enc, out.data)).toEqual(p);
  });

  it('can write plain deflate (enc 1) and reads it back', () => {
    const p = bigPayload();
    const out = encodePayload(p, { dictionary: false });
    expect(out.enc).toBe(PAYLOAD_ENC_DEFLATE);
    expect(decodePayload(out.enc, out.data)).toEqual(p);
  });

  it('falls back to enc 0 when compression does not help', () => {
    const p = { a: 'x' };
    const out = encodePayload(p, { threshold: 1, dictionary: false });
    expect(out.enc).toBe(PAYLOAD_ENC_JSON);
    expect(decodePayload(out.enc, out.data)).toEqual(p);
  });

  it('honors the threshold constant', () => {
    expect(PAYLOAD_COMPRESS_THRESHOLD).toBe(128);
    const p = { a: 'z'.repeat(PAYLOAD_COMPRESS_THRESHOLD) };
    expect(encodePayload(p, { threshold: 10_000 }).enc).toBe(PAYLOAD_ENC_JSON);
    expect(encodePayload(p).enc).not.toBe(PAYLOAD_ENC_JSON);
  });

  it('round-trips unicode, nested structures and an empty object', () => {
    const p: JsonObject = {
      texto: 'ação à direita — 日本語 🚀',
      lista: [1, 2.5, null, true, 'x', { k: [] }],
      vazio: {},
      grande: 'é'.repeat(500),
    };
    for (const input of [p, {}]) {
      const out = encodePayload(input);
      expect(decodePayload(out.enc, out.data)).toEqual(input);
    }
  });

  it('round-trips every payload of the landing-pequena fixture and shrinks them', () => {
    const lines = readFileSync(FIXTURE, 'utf8').split('\n').filter(Boolean);
    let raw = 0;
    let stored = 0;
    for (const line of lines) {
      const payload = (JSON.parse(line) as { payload: JsonObject }).payload;
      const out = encodePayload(payload);
      expect(decodePayload(out.enc, out.data)).toEqual(payload);
      raw += Buffer.byteLength(JSON.stringify(payload));
      stored += out.data.length;
    }
    expect(stored / raw).toBeLessThan(0.45);
  });
});

describe('decodePayload failures', () => {
  it('rejects an unknown enc', () => {
    expect(catchCode(() => decodePayload(9, Buffer.from('{}')))).toBe('UNKNOWN_ENC');
    expect(catchCode(() => decodePayload(-1, Buffer.from('{}')))).toBe('UNKNOWN_ENC');
  });

  it('rejects corrupted deflate data', () => {
    const out = encodePayload(bigPayload());
    const bad = Buffer.from(out.data);
    const middle = Math.floor(bad.length / 2);
    bad[middle] = (bad[middle] ?? 0) ^ 0xff;
    expect(catchCode(() => decodePayload(out.enc, bad))).toBe('CORRUPT_DATA');
    expect(catchCode(() => decodePayload(out.enc, out.data.subarray(0, 10)))).toBe('CORRUPT_DATA');
    expect(catchCode(() => decodePayload(PAYLOAD_ENC_DEFLATE, Buffer.from('not zlib')))).toBe(
      'CORRUPT_DATA',
    );
  });

  it('rejects dictionary data read without the dictionary (wrong enc)', () => {
    const out = encodePayload(bigPayload());
    expect(out.enc).toBe(PAYLOAD_ENC_DEFLATE_DICT_V1);
    expect(catchCode(() => decodePayload(PAYLOAD_ENC_DEFLATE, out.data))).toBe('CORRUPT_DATA');
  });

  it('rejects text that is not JSON or not an object', () => {
    const json = PAYLOAD_ENC_JSON;
    expect(catchCode(() => decodePayload(json, Buffer.from('{oops')))).toBe('INVALID_JSON');
    expect(catchCode(() => decodePayload(json, Buffer.from('[1,2]')))).toBe('NOT_AN_OBJECT');
    expect(catchCode(() => decodePayload(json, Buffer.from('"s"')))).toBe('NOT_AN_OBJECT');
    expect(catchCode(() => decodePayload(json, Buffer.from('null')))).toBe('NOT_AN_OBJECT');
    expect(catchCode(() => decodePayload(json, Buffer.alloc(0)))).toBe('INVALID_JSON');
  });

  it('refuses a decompression bomb instead of inflating it', () => {
    // 100 MiB of zeros deflates to ~100 KiB: valid zlib, far above the 64 MiB guard.
    const bomb = deflateSync(Buffer.alloc(100 * 1024 * 1024), { level: 9 });
    expect(bomb.length).toBeLessThan(1024 * 1024);
    expect(catchCode(() => decodePayload(PAYLOAD_ENC_DEFLATE, bomb))).toBe('PAYLOAD_TOO_LARGE');
  });
});
