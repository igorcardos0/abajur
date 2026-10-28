import { deflateSync, inflateSync } from 'node:zlib';
import type { JsonObject } from '@escritorio/contracts';
import { PAYLOAD_DICTIONARY_V1 } from './payload-dictionary.ts';

/**
 * Storage format of `event_payloads.data` (docs/dados/modelo.md, event_payloads).
 *
 * | enc | bytes in `data`                                                        |
 * |-----|------------------------------------------------------------------------|
 * | 0   | UTF-8 JSON, as is                                                      |
 * | 1   | zlib stream (deflate level 1) of the UTF-8 JSON                        |
 * | 2   | zlib stream (deflate level 1) of the UTF-8 JSON, preset dictionary v1  |
 *
 * `enc` values already written are forever: a new format is a new number (and a migration that widens the CHECK).
 */
export const PAYLOAD_ENC_JSON = 0;
export const PAYLOAD_ENC_DEFLATE = 1;
export const PAYLOAD_ENC_DEFLATE_DICT_V1 = 2;
export type PayloadEnc = 0 | 1 | 2;

/**
 * JSON smaller than this stays uncompressed: below ~128 bytes deflate saves a handful of bytes (a 6 byte zlib
 * wrapper alone eats most of it) and costs ~100 us per event. Measured on the fixtures and the O0 spike payloads:
 * every real hook, SDK and transcript payload is above 250 bytes, so the limit only affects tiny app-made ones.
 */
export const PAYLOAD_COMPRESS_THRESHOLD = 128;

/** Decompressed size above which a stored payload is treated as corrupt (zip-bomb guard). */
export const PAYLOAD_MAX_BYTES = 64 * 1024 * 1024;

/**
 * Largest payload (UTF-8 bytes of the JSON) stored for one event (SR-126, DB-05). A bigger one is replaced by a
 * marker object {@link truncatedPayload}: the event itself (kind, target, usage) is kept.
 */
export const PAYLOAD_STORE_MAX_BYTES = 1024 * 1024;
/** Characters of the (already masked) JSON kept in the marker of a truncated payload. */
export const TRUNCATED_HEAD_CHARS = 4096;

/** What is stored instead of a payload above {@link PAYLOAD_STORE_MAX_BYTES}. */
export function truncatedPayload(json: string, originalBytes: number): JsonObject {
  return {
    _truncated: true,
    original_bytes: originalBytes,
    head: json.slice(0, TRUNCATED_HEAD_CHARS),
  };
}

/** What is stored when the disk is nearly full (SR-126): the fact that there was a payload, nothing of it. */
export function metadataOnlyPayload(originalBytes: number): JsonObject {
  return { _metadata_only: true, original_bytes: originalBytes };
}

export type PayloadCodecErrorCode =
  'UNKNOWN_ENC' | 'CORRUPT_DATA' | 'PAYLOAD_TOO_LARGE' | 'INVALID_JSON' | 'NOT_AN_OBJECT';

/** Typed failure of {@link decodePayload}: the stored bytes are not a valid payload. */
export class PayloadCodecError extends Error {
  readonly code: PayloadCodecErrorCode;

  constructor(code: PayloadCodecErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'PayloadCodecError';
    this.code = code;
  }
}

export interface EncodedPayload {
  readonly enc: PayloadEnc;
  readonly data: Buffer;
}

export interface EncodePayloadOptions {
  /** Use the preset dictionary (`enc = 2`, default) or plain deflate (`enc = 1`). */
  readonly dictionary?: boolean;
  /** Override of {@link PAYLOAD_COMPRESS_THRESHOLD} (bytes of JSON). */
  readonly threshold?: number;
  /**
   * Replace a JSON larger than this many bytes by {@link truncatedPayload}. Set by the ingestion to
   * {@link PAYLOAD_STORE_MAX_BYTES} (SR-126); not set for snapshots, whose state must be stored whole.
   */
  readonly maxBytes?: number;
}

/**
 * Serializes and, when it pays off, compresses a payload. Compression is kept only if the result is smaller than
 * the JSON, so `enc = 0` is also what incompressible data gets.
 */
export function encodePayload(
  payload: JsonObject,
  options: EncodePayloadOptions = {},
): EncodedPayload {
  const text = JSON.stringify(payload);
  let json = Buffer.from(text, 'utf8');
  if (options.maxBytes !== undefined && json.length > options.maxBytes) {
    json = Buffer.from(JSON.stringify(truncatedPayload(text, json.length)), 'utf8');
  }
  if (json.length < (options.threshold ?? PAYLOAD_COMPRESS_THRESHOLD)) {
    return { enc: PAYLOAD_ENC_JSON, data: json };
  }
  const useDictionary = options.dictionary ?? true;
  const packed = useDictionary
    ? deflateSync(json, { level: 1, dictionary: PAYLOAD_DICTIONARY_V1 })
    : deflateSync(json, { level: 1 });
  if (packed.length >= json.length) return { enc: PAYLOAD_ENC_JSON, data: json };
  return { enc: useDictionary ? PAYLOAD_ENC_DEFLATE_DICT_V1 : PAYLOAD_ENC_DEFLATE, data: packed };
}

function inflate(data: Uint8Array, dictionary: Buffer | undefined): Buffer {
  try {
    return dictionary
      ? inflateSync(data, { dictionary, maxOutputLength: PAYLOAD_MAX_BYTES })
      : inflateSync(data, { maxOutputLength: PAYLOAD_MAX_BYTES });
  } catch (cause) {
    const code = (cause as { code?: unknown }).code;
    if (code === 'ERR_BUFFER_TOO_LARGE') {
      throw new PayloadCodecError('PAYLOAD_TOO_LARGE', 'decompressed payload is too large', {
        cause,
      });
    }
    throw new PayloadCodecError('CORRUPT_DATA', 'payload is not a valid deflate stream', {
      cause,
    });
  }
}

/**
 * Inverse of {@link encodePayload}. Throws {@link PayloadCodecError} for an unknown `enc`, a corrupt or
 * oversized stream, text that is not JSON, or JSON that is not an object. Never returns partial data.
 */
export function decodePayload(enc: number, data: Uint8Array): JsonObject {
  let bytes: Uint8Array;
  switch (enc) {
    case PAYLOAD_ENC_JSON:
      bytes = data;
      break;
    case PAYLOAD_ENC_DEFLATE:
      bytes = inflate(data, undefined);
      break;
    case PAYLOAD_ENC_DEFLATE_DICT_V1:
      bytes = inflate(data, PAYLOAD_DICTIONARY_V1);
      break;
    default:
      throw new PayloadCodecError('UNKNOWN_ENC', `unknown payload encoding ${String(enc)}`);
  }
  if (bytes.length > PAYLOAD_MAX_BYTES) {
    throw new PayloadCodecError('PAYLOAD_TOO_LARGE', 'payload is too large');
  }
  let value: unknown;
  try {
    const text = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('utf8');
    value = JSON.parse(text);
  } catch (cause) {
    throw new PayloadCodecError('INVALID_JSON', 'payload is not valid JSON', { cause });
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new PayloadCodecError('NOT_AN_OBJECT', 'payload is not a JSON object');
  }
  return value as JsonObject;
}
