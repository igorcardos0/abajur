// Types and small helpers shared by the handler modules (handlers-*.ts).
import type { InvokeMethodName, IpcContract, Problem, Result } from '@escritorio/contracts';
import type { z } from 'zod';

import type { ApiResult } from '../control/api/control-api.ts';
import { fail } from './errors.ts';

/** Input after `spec.input` parsed it in the dispatcher. */
export type HandlerInput<K extends InvokeMethodName> = z.output<IpcContract[K]['input']>;
/** What a handler returns; the dispatcher validates it with `spec.output` before it leaves the main. */
export type HandlerOutput<K extends InvokeMethodName> = z.input<IpcContract[K]['output']>;
export type Handler<K extends InvokeMethodName> = (
  input: HandlerInput<K>,
) => Promise<Result<HandlerOutput<K>>>;
export type Handlers = { readonly [K in InvokeMethodName]: Handler<K> };

/** Keys whose value may be `undefined` become optional without `undefined` (exactOptionalPropertyTypes). */
export type Compact<T> = {
  [K in keyof T as undefined extends T[K] ? never : K]: T[K];
} & {
  [K in keyof T as undefined extends T[K] ? K : never]?: Exclude<T[K], undefined>;
};

/** Copies an object without its `undefined` fields (the ports use exact optional properties). */
export function compact<T extends object>(value: T): Compact<T> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) if (v !== undefined) out[k] = v;
  return out as Compact<T>;
}

export const hostUnavailable = <T>(): Result<T> =>
  fail('HOST_UNAVAILABLE', 'O serviço interno não está disponível agora.');

/** ControlApi result -> contract Result (the control API already built a catalog problem). */
export function fromControl<T, U>(r: ApiResult<T>, map: (value: T) => U): Result<U> {
  return r.ok ? { ok: true, data: map(r.value) } : { ok: false, error: r.error.problem };
}

export function errorOf<T>(problem: Problem): Result<T> {
  return { ok: false, error: problem };
}

export const cancelled = { outcome: 'cancelled' } as const;
