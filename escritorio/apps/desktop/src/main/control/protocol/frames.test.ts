import { createHmac, randomBytes } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import {
  buildChallenge,
  buildHello,
  buildRequest,
  buildResponse,
  CHALLENGE_LEN,
  clientMac,
  CTX_CLIENT,
  CTX_RESPONSE,
  CTX_SERVER,
  HEADER_LEN,
  HELLO_LEN,
  hasPrefix,
  hmac,
  macEqual,
  parseChallenge,
  parseHeader,
  parseHello,
  responseMac,
  serverMac,
  T_CHALLENGE,
  T_HELLO,
  T_REQUEST,
  T_RESPONSE,
} from './frames.ts';

const key = Buffer.from(Array.from({ length: 32 }, (_, i) => (i * 37 + 11) & 0xff));
const nc = Buffer.alloc(32, 0xa1);
const ns = Buffer.alloc(32, 0xb2);

function ref(ctx: string, ...parts: Buffer[]): Buffer {
  return createHmac('sha256', key)
    .update(Buffer.concat([Buffer.from(ctx), ...parts]))
    .digest();
}

describe('frame constants', () => {
  it('match the contract sizes, types and contexts', () => {
    expect([HELLO_LEN, CHALLENGE_LEN, HEADER_LEN]).toEqual([37, 69, 41]);
    expect([T_HELLO, T_CHALLENGE, T_REQUEST, T_RESPONSE]).toEqual([1, 2, 3, 4]);
    expect([CTX_SERVER, CTX_CLIENT, CTX_RESPONSE]).toEqual([
      'escritorio-ctl/v1/server',
      'escritorio-ctl/v1/client',
      'escritorio-ctl/v1/response',
    ]);
  });
});

describe('hmac', () => {
  it('is HMAC-SHA256 over the concatenation of the parts', () => {
    expect(hmac(key, Buffer.from('ab'), Buffer.from('c'))).toEqual(
      createHmac('sha256', key).update('abc').digest(),
    );
  });

  it('binds each MAC to its context and nonce order', () => {
    expect(serverMac(key, nc, ns)).toEqual(ref(CTX_SERVER, nc, ns));
    expect(clientMac(key, ns, nc)).toEqual(ref(CTX_CLIENT, ns, nc));
    const body = Buffer.from('{"action":"deny"}');
    expect(responseMac(key, nc, ns, body)).toEqual(ref(CTX_RESPONSE, nc, ns, body));
    expect(serverMac(key, nc, ns)).not.toEqual(serverMac(key, ns, nc));
    expect(serverMac(key, nc, ns)).not.toEqual(clientMac(key, nc, ns));
  });
});

describe('macEqual', () => {
  it('compares in constant time and rejects different lengths', () => {
    const a = randomBytes(32);
    expect(macEqual(a, Buffer.from(a))).toBe(true);
    const b = Buffer.from(a);
    b[31] = (b[31] ?? 0) ^ 1;
    expect(macEqual(a, b)).toBe(false);
    expect(macEqual(a, a.subarray(0, 31))).toBe(false);
    expect(macEqual(Buffer.alloc(0), Buffer.alloc(0))).toBe(true);
  });
});

describe('frames', () => {
  it('HELLO round-trips and rejects wrong magic, type or length', () => {
    const h = buildHello(nc);
    expect(h).toHaveLength(37);
    expect(h.subarray(0, 5)).toEqual(Buffer.from([0x45, 0x53, 0x43, 0x31, 1]));
    expect(parseHello(h)).toEqual(nc);
    expect(parseHello(h.subarray(0, 36))).toBeNull();
    const badType = Buffer.from(h);
    badType[4] = 3;
    expect(parseHello(badType)).toBeNull();
    const badMagic = Buffer.from(h);
    badMagic[0] = 0x65;
    expect(parseHello(badMagic)).toBeNull();
  });

  it('CHALLENGE carries ns and the server MAC', () => {
    const c = buildChallenge(key, nc, ns);
    expect(c).toHaveLength(69);
    expect(hasPrefix(c, T_CHALLENGE)).toBe(true);
    expect(parseChallenge(c)).toEqual({ ns, mac: ref(CTX_SERVER, nc, ns) });
    expect(parseChallenge(c.subarray(0, 68))).toBeNull();
  });

  it('REQUEST header carries the client MAC and the little-endian length', () => {
    const json = Buffer.from('{"v":1}');
    const r = buildRequest(clientMac(key, ns, nc), json);
    expect(r).toHaveLength(41 + json.length);
    expect(r.readUInt32LE(37)).toBe(json.length);
    expect(parseHeader(r, T_REQUEST)).toEqual({ mac: ref(CTX_CLIENT, ns, nc), len: json.length });
    expect(parseHeader(r, T_RESPONSE)).toBeNull();
    expect(parseHeader(r.subarray(0, 40), T_REQUEST)).toBeNull();
    // Declared length can differ from the payload (raw client tests); it is read as-is.
    expect(
      parseHeader(buildRequest(Buffer.alloc(32), Buffer.alloc(0), 0xffff_ffff), T_REQUEST)?.len,
    ).toBe(0xffff_ffff);
  });

  it('RESPONSE binds the body to nc and ns', () => {
    const body = Buffer.from('{"action":"none"}');
    const r = buildResponse(key, nc, ns, body);
    expect(r).toHaveLength(41 + body.length);
    const h = parseHeader(r, T_RESPONSE);
    expect(h).toEqual({ mac: ref(CTX_RESPONSE, nc, ns, body), len: body.length });
    expect(r.subarray(41)).toEqual(body);
  });

  it('parseHeader works on a subarray with a byte offset', () => {
    const body = Buffer.from('{}');
    const framed = Buffer.concat([Buffer.alloc(7, 9), buildResponse(key, nc, ns, body)]);
    expect(parseHeader(framed.subarray(7), T_RESPONSE)?.len).toBe(2);
  });
});
