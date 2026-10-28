import { describe, expect, it } from 'vitest';

import { t } from '.';
import { APP_MESSAGE_PARTS, APP_MESSAGES } from './app-messages';
import { MESSAGES } from './messages.generated';

describe("app's own microcopy", () => {
  it('no key is both in the generated microcopy and in the app texts (delete it here when the design adopts it)', () => {
    const duplicated = Object.keys(APP_MESSAGES).filter((key) => key in MESSAGES);
    expect(duplicated).toEqual([]);
  });

  it('no key is in two of the per-front files', () => {
    const seen = new Map<string, string>();
    const clashes: string[] = [];
    for (const [part, texts] of Object.entries(APP_MESSAGE_PARTS)) {
      for (const key of Object.keys(texts)) {
        const other = seen.get(key);
        if (other !== undefined) clashes.push(`${key} (${other}, ${part})`);
        seen.set(key, part);
      }
    }
    expect(clashes).toEqual([]);
  });

  it('t() formats the app texts like the generated ones', () => {
    expect(t('console.session.agents', { n: 2 })).toBe('2 agentes ativos');
    expect(t('confirm.sim.note')).toContain('Abajur');
  });
});
