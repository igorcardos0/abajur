import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { seriousViolations } from '@/test/axe';

import RouteError from './error';
import NotFound from './not-found';

describe('not-found', () => {
  it('says what happened and offers the way back, in PT-BR', async () => {
    const { container } = render(<NotFound />);
    expect(screen.getByRole('heading', { level: 2, name: 'Não encontrado' })).toBeInTheDocument();
    expect(screen.getByText('Isto não existe mais. Volte e atualize a tela.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Voltar ao prédio' })).toHaveAttribute('href', '/');
    expect(await seriousViolations(container)).toEqual([]);
  });
});

describe('error boundary page', () => {
  it('shows the catalog title and the next step, never the error message', async () => {
    const reset = vi.fn();
    const error = new Error('C:\\Users\\voce\\segredo\\arquivo.ts: token=abc');
    const { container } = render(<RouteError error={error} reset={reset} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Erro interno' })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Algo falhou dentro do Abajur');
    expect(container.textContent).not.toContain('segredo');
    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    expect(reset).toHaveBeenCalledOnce();
    expect(await seriousViolations(container)).toEqual([]);
  });
});
