// Turns a contract `Problem` (RFC 9457) into what the UI shows (docs/design/ux/README.md section 4): the PT-BR catalog
// `title` plus the next-step sentence picked by `code` from microcopy section "Erros do IPC". The `detail` is never
// shown (it may carry technical text); it is not even read here.
import type { Problem } from '@escritorio/contracts';

import { t, type MessageKey } from '@/lib/i18n';

export interface ProblemText {
  readonly title: string;
  /** The next-step sentence, or `undefined` when the microcopy has none for this code. */
  readonly nextStep: string | undefined;
}

export function problemText(problem: Pick<Problem, 'code' | 'title'>): ProblemText {
  const key = `errors.${problem.code.toLowerCase().replaceAll('_', '-')}`;
  const text = t(key as MessageKey);
  return { title: problem.title, nextStep: text === key ? undefined : text };
}
