// Checks the answer of an invoke against the contract before it reaches a screen (the preload does the same with
// `IPC_CONTRACT[name].output` in O2). A mismatch is a bug of the adapter: it is logged and answered as INTERNAL_ERROR, so it
// shows up in the first test or screen that touches it.
import {
  IPC_CONTRACT,
  problem,
  ProblemSchema,
  type InvokeMethodName,
  type IpcOutput,
  type Result,
} from '@escritorio/contracts';
import type { z } from 'zod';

export function validateResult<K extends InvokeMethodName>(
  method: K,
  result: Result<IpcOutput<K>>,
): Result<IpcOutput<K>> {
  const wrong = (where: string): Result<IpcOutput<K>> => {
    console.error(`fixture adapter: the ${method} answer does not match the contract (${where})`);
    return {
      ok: false,
      error: problem('INTERNAL_ERROR', {
        detail: `A resposta de ${method} não respeita o contrato.`,
      }),
    };
  };
  if (!result.ok) return ProblemSchema.safeParse(result.error).success ? result : wrong('problem');
  if (method === 'getSessionTimeline') {
    // The events were validated with NormalizedEventSchema when they were parsed or built; only the page is checked.
    const page = result.data as IpcOutput<'getSessionTimeline'>;
    const shaped = Array.isArray(page.items) && page.items.length <= 200 && 'nextCursor' in page;
    return shaped ? result : wrong('page');
  }
  const parsed = (IPC_CONTRACT[method].output as z.ZodType).safeParse(result.data);
  return parsed.success ? result : wrong(parsed.error.issues[0]?.path.join('.') ?? '');
}
