import { describe, expect, it } from 'vitest';

import { t } from './index';

describe('t / format', () => {
  it('fills {app} and plain params', () => {
    expect(t('shell.window-title.session', { projeto: 'loja' })).toBe('loja · Abajur');
  });

  it('chooses plural branches in pt-BR', () => {
    expect(t('shell.needs-you.label', { n: 1 })).toBe('1 sessão precisa de você');
    expect(t('shell.needs-you.label', { n: 2 })).toBe('2 sessões precisam de você');
  });

  it('supports exact =0 branches and several plurals in one string', () => {
    expect(t('predio.summary', { ativas: 2, precisam: 0, recentes: 1 })).toBe(
      '2 ativas · ninguém precisa de você · 1 recente',
    );
  });

  it('formats numbers with the pt-BR thousands separator', () => {
    expect(t('predio.card.agents', { n: 1200 })).toBe('1.200 agentes ativos');
  });
});
