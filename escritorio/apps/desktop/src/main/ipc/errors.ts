// RFC 9457 problems of the IPC layer. Every problem that leaves the main is rebuilt from the catalog or re-validated
// with `ProblemSchema`, carries `instance = urn:escritorio:request:<uuid>` and never contains a stack, a path, the
// received value or anything from the input (SR-075, SR-102).
import {
  ProblemSchema,
  problem,
  type Problem,
  type ProblemCode,
  type Result,
} from '@escritorio/contracts';
import type { z } from 'zod';

type FieldError = NonNullable<Problem['errors']>[number];

const MAX_FIELD_ERRORS = 100;
/** A path segment is kept only when it is a plain field name or an index (record keys may be user data). */
const SAFE_SEGMENT = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;

const MESSAGE_OF: Readonly<Record<string, string>> = {
  invalid_type: 'tipo inválido',
  too_big: 'grande demais',
  too_small: 'pequeno demais',
  invalid_format: 'formato inválido',
  unrecognized_keys: 'campo não permitido',
  invalid_value: 'valor não permitido',
  invalid_union: 'valor inválido',
  invalid_key: 'chave inválida',
  invalid_element: 'item inválido',
  not_multiple_of: 'valor inválido',
  custom: 'valor inválido',
};

function segment(part: PropertyKey): string {
  if (typeof part === 'number') return String(part);
  if (typeof part === 'string' && SAFE_SEGMENT.test(part)) return part;
  return '*';
}

/** Field errors from a zod error: dotted path + code + generic PT-BR message. Never the received value. */
export function fieldErrors(error: z.ZodError): FieldError[] {
  const out: FieldError[] = [];
  for (const issue of error.issues) {
    if (out.length >= MAX_FIELD_ERRORS) break;
    const path = issue.path.map(segment).join('.').slice(0, 200);
    out.push({
      path: path === '' ? '(entrada)' : path,
      code: issue.code.toUpperCase(),
      message: MESSAGE_OF[issue.code] ?? 'valor inválido',
    });
  }
  return out;
}

export function instanceOf(requestId: string): string {
  return `urn:escritorio:request:${requestId}`;
}

export function fail<T>(code: ProblemCode, detail?: string): Result<T> {
  return { ok: false, error: problem(code, detail === undefined ? {} : { detail }) };
}

export function ok<T>(data: T): Result<T> {
  return { ok: true, data };
}

/**
 * Re-validates a problem that came from a dependency (queries, host, control) and stamps the request id. A problem
 * that does not pass the schema (unknown code, unsafe text, extra field) becomes a bare INTERNAL_ERROR.
 */
export function finalizeProblem(input: unknown, requestId: string): Problem {
  const parsed = ProblemSchema.safeParse(input);
  const base = parsed.success ? parsed.data : problem('INTERNAL_ERROR');
  return { ...base, instance: instanceOf(requestId) };
}

/** A bare problem of the catalog with the request id (sender rejection, validation, internal errors). */
export function catalogProblem(
  code: ProblemCode,
  requestId: string,
  extra: { detail?: string; errors?: FieldError[] } = {},
): Problem {
  return problem(code, { ...extra, instance: instanceOf(requestId) });
}
