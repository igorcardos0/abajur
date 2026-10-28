import { PROBLEM_CODES, ProblemSchema } from '@escritorio/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import {
  apiKeyNotConfigured,
  folderNotAllowed,
  fromZodError,
  hostProblem,
  hostUnavailable,
  internalError,
  isProblem,
  maskProblem,
  safeErrorDetail,
  sessionLimitReached,
  sessionNotActive,
  sessionNotFound,
  validationFailed,
} from './errors.ts';
import type { FolderRejection } from './folder-policy.ts';
import { KEY_CANARY } from './test-support.ts';

describe('hostProblem', () => {
  it('builds a catalog problem and keeps a safe detail', () => {
    const p = hostProblem('HOST_UNAVAILABLE', 'O host não respondeu.');
    expect(ProblemSchema.safeParse(p).success).toBe(true);
    expect(p.status).toBe(503);
    expect(p.detail).toBe('O host não respondeu.');
  });

  it('drops a detail that carries an absolute path or a stack frame', () => {
    expect(hostProblem('INTERNAL_ERROR', 'falhou em C:\\Users\\igord\\x.ts').detail).toBeUndefined();
    expect(hostProblem('INTERNAL_ERROR', 'Error\n    at f (g.js:1:1)').detail).toBeUndefined();
    expect(hostProblem('INTERNAL_ERROR', 'abriu file:///C:/x').detail).toBeUndefined();
  });

  it('masks secrets in the detail and cuts it at 300 characters', () => {
    const masked = hostProblem('INTERNAL_ERROR', `chave ${KEY_CANARY} usada`);
    expect(JSON.stringify(masked)).not.toContain('CANARIO');
    expect(hostProblem('INTERNAL_ERROR', 'x'.repeat(2000)).detail).toHaveLength(300);
  });
});

describe('safeErrorDetail', () => {
  class BoomError extends Error {}

  it('returns the class name and the masked message', () => {
    expect(safeErrorDetail(new Error('falhou'))).toBe('Error: falhou');
    expect(safeErrorDetail(new BoomError('x'))).toBe('BoomError: x');
    expect(safeErrorDetail(new TypeError('tipo'))).toBe('TypeError: tipo');
  });

  it('masks secrets in the message', () => {
    const detail = safeErrorDetail(new Error(`token ${KEY_CANARY}`));
    expect(detail).toBeDefined();
    expect(detail).not.toContain('CANARIO');
  });

  it('never includes the stack or the cause', () => {
    const err = new Error('externo', { cause: new Error(`interno ${KEY_CANARY}`) });
    const detail = safeErrorDetail(err);
    expect(detail).toBe('Error: externo');
    expect(detail).not.toContain(' at ');
    expect(detail).not.toContain('interno');
  });

  it('falls back to the class name when the message is unsafe or too long', () => {
    expect(safeErrorDetail(new Error('ENOENT: C:\\Users\\igord\\segredo.txt'))).toBe('Error');
    expect(safeErrorDetail(new Error('x'.repeat(5000)))).toBe('Error');
    expect(safeErrorDetail(new Error(''))).toBe('Error');
  });

  it('drops the message of a SyntaxError and of a ZodError (SR-102)', () => {
    let syntax: unknown;
    try {
      JSON.parse(`{"a": "${KEY_CANARY}" oops`);
    } catch (err) {
      syntax = err;
    }
    expect(safeErrorDetail(syntax)).toBe('SyntaxError');
    const zod = z.string().safeParse(5);
    expect(zod.success).toBe(false);
    if (!zod.success) expect(safeErrorDetail(zod.error)).toBe('ZodError');
  });

  it('cuts the result at 300 characters', () => {
    expect(safeErrorDetail(new Error('y'.repeat(1500)))?.length).toBeLessThanOrEqual(300);
  });

  it('is undefined for values that are not errors', () => {
    expect(safeErrorDetail('texto')).toBeUndefined();
    expect(safeErrorDetail({ message: KEY_CANARY })).toBeUndefined();
    expect(safeErrorDetail(null)).toBeUndefined();
  });

  it('ignores a spoofed class name', () => {
    const err = new Error('m');
    Object.defineProperty(err, 'constructor', { value: { name: `C:\\evil ${KEY_CANARY}` } });
    expect(safeErrorDetail(err)).toBe('Error: m');
  });
});

describe('fromZodError', () => {
  it('keeps only path and code, never the received values', () => {
    const schema = z.strictObject({
      name: z.string(),
      answers: z.record(z.string(), z.number()),
    });
    const parsed = schema.safeParse({
      name: 5,
      answers: { [KEY_CANARY]: KEY_CANARY },
      [`${KEY_CANARY}-key`]: 1,
    });
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    const p = fromZodError(parsed.error);
    expect(ProblemSchema.safeParse(p).success).toBe(true);
    expect(p.code).toBe('VALIDATION_FAILED');
    expect(JSON.stringify(p)).not.toContain('CANARIO');
    expect(p.errors?.map((e) => e.path)).toContain('name');
    expect(p.errors?.map((e) => e.path)).toContain('answers.*');
    expect(p.errors?.every((e) => /^[A-Z][A-Z_]*$/.test(e.code))).toBe(true);
  });

  it('caps the number of field errors and removes duplicates', () => {
    const schema = z.array(z.number());
    const parsed = schema.safeParse(Array.from({ length: 80 }, () => 'x'));
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    const p = fromZodError(parsed.error);
    expect(p.errors?.length).toBe(20);
    expect(new Set(p.errors?.map((e) => e.path)).size).toBe(20);
  });
});

describe('problem constructors', () => {
  const folderReasons: FolderRejection[] = [
    'invalid',
    'not_absolute',
    'unc',
    'drive_root',
    'user_profile',
    'windows_dir',
    'program_files',
    'claude_config',
    'short_name',
  ];

  it('produce valid RFC 9457 problems with the catalog status', () => {
    const all = [
      validationFailed('Entrada inválida.'),
      sessionNotFound(),
      sessionNotActive(),
      hostUnavailable('indisponível'),
      apiKeyNotConfigured(),
      sessionLimitReached(5),
      internalError(new Error('x')),
      internalError(),
      ...folderReasons.map((r) => folderNotAllowed(r)),
    ];
    for (const p of all) {
      expect(ProblemSchema.safeParse(p).success).toBe(true);
      expect(PROBLEM_CODES).toContain(p.code);
    }
    expect(sessionNotFound().status).toBe(404);
    expect(sessionNotActive().status).toBe(409);
    expect(hostUnavailable().status).toBe(503);
    expect(apiKeyNotConfigured().status).toBe(412);
    expect(folderNotAllowed('unc').status).toBe(422);
    expect(sessionLimitReached(5).code).toBe('CONFLICT');
  });

  it('isProblem recognises only well-formed problems', () => {
    expect(isProblem(sessionNotFound())).toBe(true);
    expect(isProblem({ code: 'SESSION_NOT_FOUND' })).toBe(false);
    expect(isProblem(null)).toBe(false);
  });

  it('maskProblem re-masks a problem from another process', () => {
    const dirty = {
      ...hostUnavailable(),
      detail: `falha com ${KEY_CANARY}`,
      errors: [{ path: 'x', code: 'CUSTOM', message: `valor ${KEY_CANARY}` }],
    };
    const masked = maskProblem(dirty);
    expect(JSON.stringify(masked)).not.toContain('CANARIO');
    expect(ProblemSchema.safeParse(masked).success).toBe(true);
  });
});
