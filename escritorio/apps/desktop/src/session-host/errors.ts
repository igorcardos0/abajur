// RFC 9457 problems of the session host (contracts: `problem()` and `PROBLEM_CATALOG`). Nothing here ever carries
// a stack, a `cause`, an absolute path, a received value or content from a session (SR-102, LG-01).
import { isSafeProblemText, problem, ProblemSchema, type Problem } from '@escritorio/contracts';
import { redactText } from '@escritorio/core/redact';
import type { z } from 'zod';

import type { FolderRejection } from './folder-policy.ts';

const MAX_DETAIL = 300;
/** Longer messages are not even looked at: truncating before masking could cut a secret in half. */
const MAX_RAW_MESSAGE = 2_000;

/** Fixed message per zod issue code: the issue's own message can embed the received value. */
const ISSUE_MESSAGES: Readonly<Record<string, string>> = {
  invalid_type: 'Tipo inválido.',
  invalid_value: 'Valor não permitido.',
  invalid_format: 'Formato inválido.',
  too_big: 'Valor grande demais.',
  too_small: 'Valor pequeno demais.',
  unrecognized_keys: 'Campo desconhecido.',
  invalid_union: 'Nenhuma variante válida.',
  custom: 'Valor inválido.',
};
const MAX_FIELD_ERRORS = 20;
const SAFE_SEGMENT = /^[A-Za-z0-9_$-]{1,40}$/;

/**
 * Problem with a PT-BR detail kept only when it is safe to show: it must pass `isSafeProblemText` (no paths, no
 * stack frames) after masking, and is cut at 300 characters.
 */
export function hostProblem(code: Problem['code'], detail?: string): Problem {
  const safe = detail === undefined ? undefined : sanitizeDetail(detail);
  return safe === undefined ? problem(code) : problem(code, { detail: safe });
}

function sanitizeDetail(detail: string): string | undefined {
  const masked = redactText(detail).slice(0, MAX_DETAIL);
  return masked.length > 0 && isSafeProblemText(masked) ? masked : undefined;
}

/** True when `value` is a well-formed Problem (used on what a host sends back). */
export function isProblem(value: unknown): value is Problem {
  return ProblemSchema.safeParse(value).success;
}

/**
 * Re-masks a Problem that came from another process. It was already validated by `ProblemSchema`; this only
 * adds the masking pass in case the other side forgot (defence in depth).
 */
export function maskProblem(input: Problem): Problem {
  const out: Problem = { ...input };
  if (input.detail !== undefined) {
    const safe = sanitizeDetail(input.detail);
    if (safe === undefined) delete out.detail;
    else out.detail = safe;
  }
  if (input.errors !== undefined) {
    out.errors = input.errors.map((e) => ({
      path: e.path,
      code: e.code,
      message: sanitizeDetail(e.message) ?? 'Valor inválido.',
    }));
  }
  return out;
}

/**
 * `ClassName: message` of a thrown value, masked and cut at 300 characters; `undefined` when the text is not
 * safe to show. Never the stack, never `cause`. Messages of `SyntaxError` (V8 quotes a piece of the JSON input)
 * and of zod errors (they can carry the received value) are dropped: only the class name remains (SR-102).
 */
export function safeErrorDetail(err: unknown): string | undefined {
  if (!(err instanceof Error)) return undefined;
  const rawName = err.constructor.name;
  const name = /^[A-Za-z][A-Za-z0-9_$]{0,63}$/.test(rawName) ? rawName : 'Error';
  if (err instanceof SyntaxError || name === 'ZodError') return name;
  const message = typeof err.message === 'string' ? err.message : '';
  if (message.length === 0) return name;
  if (message.length > MAX_RAW_MESSAGE) return name;
  const text = redactText(`${name}: ${message}`).slice(0, MAX_DETAIL);
  return isSafeProblemText(text) ? text : name;
}

/** `VALIDATION_FAILED` from a zod error: only `path` and `code` survive, never the received values (SR-102). */
export function fromZodError(error: z.ZodError): Problem {
  const seen = new Set<string>();
  const errors: NonNullable<Problem['errors']> = [];
  for (const issue of error.issues) {
    const path = issue.path.map((s) => (SAFE_SEGMENT.test(String(s)) ? String(s) : '*')).join('.');
    const code = issue.code.toUpperCase();
    const key = `${path}|${code}`;
    if (seen.has(key)) continue;
    seen.add(key);
    errors.push({
      path: (path.length > 0 ? path : '(root)').slice(0, 200),
      code,
      message: ISSUE_MESSAGES[issue.code] ?? 'Valor inválido.',
    });
    if (errors.length >= MAX_FIELD_ERRORS) break;
  }
  return problem('VALIDATION_FAILED', { errors });
}

export function validationFailed(detail?: string): Problem {
  return hostProblem('VALIDATION_FAILED', detail);
}
export function sessionNotFound(): Problem {
  return problem('SESSION_NOT_FOUND');
}
export function sessionNotActive(): Problem {
  return problem('SESSION_NOT_ACTIVE');
}
export function hostUnavailable(detail?: string): Problem {
  return hostProblem('HOST_UNAVAILABLE', detail);
}
export function apiKeyNotConfigured(): Problem {
  return problem('API_KEY_NOT_CONFIGURED');
}
export function sessionLimitReached(max: number): Problem {
  // TODO(contrato): dedicated code SESSION_LIMIT_REACHED (see docs/techlead/pedidos/O2-BE-03a.md).
  return hostProblem('CONFLICT', `Limite de ${String(max)} sessões hospedadas simultâneas atingido.`);
}
export function internalError(err?: unknown): Problem {
  return hostProblem('INTERNAL_ERROR', err === undefined ? undefined : safeErrorDetail(err));
}

const FOLDER_DETAILS: Readonly<Record<FolderRejection, string>> = {
  invalid: 'O caminho da pasta é inválido.',
  not_absolute: 'A pasta precisa ser um caminho absoluto.',
  unc: 'Caminhos de rede (UNC) não são permitidos.',
  drive_root: 'A raiz de uma unidade não é permitida.',
  user_profile: 'A pasta de perfil do usuário não é permitida; escolha uma subpasta.',
  windows_dir: 'A pasta do Windows não é permitida.',
  program_files: 'As pastas de programas instalados não são permitidas.',
  claude_config: 'A pasta de configuração do Claude Code não é permitida.',
  short_name: 'Use o nome completo da pasta (nomes curtos 8.3 não são permitidos).',
};

export function folderNotAllowed(reason: FolderRejection): Problem {
  return problem('FOLDER_NOT_ALLOWED', {
    detail: FOLDER_DETAILS[reason],
    errors: [{ path: 'cwd', code: reason.toUpperCase(), message: FOLDER_DETAILS[reason] }],
  });
}
