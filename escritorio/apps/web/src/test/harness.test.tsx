import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { Button } from '@/components/ui/button';

import { seriousViolations } from './axe';

describe('test harness', () => {
  it('renders a component and runs axe', async () => {
    const { container } = render(<Button>Salvar</Button>);
    expect(screen.getByRole('button', { name: 'Salvar' })).toBeInTheDocument();
    expect(await seriousViolations(container)).toEqual([]);
  });
});
