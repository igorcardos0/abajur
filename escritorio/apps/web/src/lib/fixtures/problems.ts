// Results and RFC 9457 problems of the fixture adapter. Everything here goes through the contract's `problem()`, so a
// problem built by the adapter always passes `ProblemSchema` (no stack, no path, catalog status and title).
import {
  isSafeProblemText,
  problem,
  type Problem,
  type ProblemCode,
  type Result,
} from '@escritorio/contracts';
import type { ZodError } from 'zod';

export function ok<T>(data: T): Result<T> {
  return { ok: true, data };
}

export function fail<T = never>(code: ProblemCode, detail?: string): Result<T> {
  const safe =
    detail !== undefined && isSafeProblemText(detail) ? detail.slice(0, 1000) : undefined;
  return { ok: false, error: problem(code, safe === undefined ? {} : { detail: safe }) };
}

const toScreamingSnake = (code: string): string => code.toUpperCase().replace(/[^A-Z0-9]+/g, '_');

/** VALIDATION_FAILED with one `errors[]` entry per zod issue (path, stable code, message without paths). */
export function validationProblem(error: ZodError): Problem {
  const errors = error.issues.slice(0, 100).map((issue) => {
    const path = issue.path.map(String).join('.').slice(0, 200);
    return {
      path: isSafeProblemText(path) ? path : '(campo)',
      code: toScreamingSnake(issue.code).slice(0, 64) || 'INVALID',
      message: isSafeProblemText(issue.message) ? issue.message.slice(0, 500) : 'valor inválido',
    };
  });
  return problem('VALIDATION_FAILED', { errors });
}
