// Binary frames of the control pipe (docs/contratos/controle-pipe.md §5). Little-endian, every message starts with the
// `ESC1` magic and a one-byte type. HMAC = HMAC-SHA256(key, context ‖ data). Pure functions: no I/O, no logging.
import { createHmac, timingSafeEqual } from 'node:crypto';

export const MAGIC = 'ESC1';
export const T_HELLO = 1;
export const T_CHALLENGE = 2;
export const T_REQUEST = 3;
export const T_RESPONSE = 4;

export const CTX_SERVER = 'escritorio-ctl/v1/server';
export const CTX_CLIENT = 'escritorio-ctl/v1/client';
export const CTX_RESPONSE = 'escritorio-ctl/v1/response';

export const KEY_LEN = 32;
export const NONCE_LEN = 32;
export const MAC_LEN = 32;
/** Magic (4) + type (1). */
export const PREFIX_LEN = 5;
/** `ESC1 · 0x01 · nc`. */
export const HELLO_LEN = PREFIX_LEN + NONCE_LEN; // 37
/** `ESC1 · 0x02 · ns · mac_s`. */
export const CHALLENGE_LEN = PREFIX_LEN + NONCE_LEN + MAC_LEN; // 69
/** `ESC1 · 0x03|0x04 · mac · len (u32 LE)`, followed by `len` bytes of JSON. */
export const HEADER_LEN = PREFIX_LEN + MAC_LEN + 4; // 41

const MAGIC_BYTES = Buffer.from(MAGIC, 'latin1');
const CTX_SERVER_BYTES = Buffer.from(CTX_SERVER, 'latin1');
const CTX_CLIENT_BYTES = Buffer.from(CTX_CLIENT, 'latin1');
const CTX_RESPONSE_BYTES = Buffer.from(CTX_RESPONSE, 'latin1');

/** HMAC-SHA256(key, parts[0] ‖ parts[1] ‖ …). */
export function hmac(key: Uint8Array, ...parts: readonly Uint8Array[]): Buffer {
  const h = createHmac('sha256', key);
  for (const p of parts) h.update(p);
  return h.digest();
}

/** Constant-time comparison; different lengths are simply unequal (the length is not secret). */
export function macEqual(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && timingSafeEqual(a, b);
}

/** True when `buf` starts with `ESC1` and the given type byte. */
export function hasPrefix(buf: Uint8Array, type: number): boolean {
  return (
    buf.length >= PREFIX_LEN &&
    buf[0] === MAGIC_BYTES[0] &&
    buf[1] === MAGIC_BYTES[1] &&
    buf[2] === MAGIC_BYTES[2] &&
    buf[3] === MAGIC_BYTES[3] &&
    buf[4] === type
  );
}

function prefix(type: number): Buffer {
  const b = Buffer.alloc(PREFIX_LEN);
  MAGIC_BYTES.copy(b, 0);
  b[4] = type;
  return b;
}

function u32le(n: number): Buffer {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n, 0);
  return b;
}

/** Server MAC of the challenge: HMAC(CTX_SERVER ‖ nc ‖ ns). */
export function serverMac(key: Uint8Array, nc: Uint8Array, ns: Uint8Array): Buffer {
  return hmac(key, CTX_SERVER_BYTES, nc, ns);
}

/** Client MAC of the request: HMAC(CTX_CLIENT ‖ ns ‖ nc). */
export function clientMac(key: Uint8Array, ns: Uint8Array, nc: Uint8Array): Buffer {
  return hmac(key, CTX_CLIENT_BYTES, ns, nc);
}

/** Response MAC: HMAC(CTX_RESPONSE ‖ nc ‖ ns ‖ body), binding the body to the handshake. */
export function responseMac(
  key: Uint8Array,
  nc: Uint8Array,
  ns: Uint8Array,
  body: Uint8Array,
): Buffer {
  return hmac(key, CTX_RESPONSE_BYTES, nc, ns, body);
}

/** Message 1 (client → server). */
export function buildHello(nc: Uint8Array): Buffer {
  return Buffer.concat([prefix(T_HELLO), nc]);
}

/** `nc` of a valid HELLO (first 37 bytes of `buf`), or null. */
export function parseHello(buf: Uint8Array): Buffer | null {
  if (buf.length < HELLO_LEN || !hasPrefix(buf, T_HELLO)) return null;
  return Buffer.from(buf.subarray(PREFIX_LEN, HELLO_LEN));
}

/** Message 2 (server → client). */
export function buildChallenge(key: Uint8Array, nc: Uint8Array, ns: Uint8Array): Buffer {
  return Buffer.concat([prefix(T_CHALLENGE), ns, serverMac(key, nc, ns)]);
}

/** `ns` and server MAC of a CHALLENGE, or null when the frame is not a challenge. */
export function parseChallenge(buf: Uint8Array): { ns: Buffer; mac: Buffer } | null {
  if (buf.length < CHALLENGE_LEN || !hasPrefix(buf, T_CHALLENGE)) return null;
  return {
    ns: Buffer.from(buf.subarray(PREFIX_LEN, PREFIX_LEN + NONCE_LEN)),
    mac: Buffer.from(buf.subarray(PREFIX_LEN + NONCE_LEN, CHALLENGE_LEN)),
  };
}

/** Message 3 (client → server) with an explicit MAC (tests use it to send a wrong one). */
export function buildRequest(
  mac: Uint8Array,
  json: Uint8Array,
  declaredLen: number = json.length,
): Buffer {
  return Buffer.concat([prefix(T_REQUEST), mac, u32le(declaredLen), json]);
}

/** Message 4 (server → client). */
export function buildResponse(
  key: Uint8Array,
  nc: Uint8Array,
  ns: Uint8Array,
  body: Uint8Array,
): Buffer {
  return Buffer.concat([
    prefix(T_RESPONSE),
    responseMac(key, nc, ns, body),
    u32le(body.length),
    body,
  ]);
}

/** Header of message 3 or 4: MAC and declared body length. Null when magic/type do not match. */
export function parseHeader(buf: Uint8Array, type: number): { mac: Buffer; len: number } | null {
  if (buf.length < HEADER_LEN || !hasPrefix(buf, type)) return null;
  const mac = Buffer.from(buf.subarray(PREFIX_LEN, PREFIX_LEN + MAC_LEN));
  const len = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength).readUInt32LE(
    PREFIX_LEN + MAC_LEN,
  );
  return { mac, len };
}
