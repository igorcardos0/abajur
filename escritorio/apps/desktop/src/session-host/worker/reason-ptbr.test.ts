import { describe, expect, it } from 'vitest';

import { ptBrDecisionReason, ptBrTitle } from './reason-ptbr.ts';

describe('R29: PT-BR reason and title of a permission card', () => {
  it('translates the known reasons', () => {
    expect(ptBrDecisionReason('Path is outside the allowed working directories', 'Read')).toBe(
      'O caminho fica fora das pastas liberadas para esta sessão.',
    );
    expect(
      ptBrDecisionReason(
        "Claude requested permissions to use Bash, but you haven't granted it yet.",
        'Bash',
      ),
    ).toBe('O Bash precisa da sua aprovação para continuar.');
    expect(ptBrDecisionReason('This command contains multiple operations', 'Bash')).toBe(
      'O comando junta várias operações e cada uma precisa da sua confirmação.',
    );
  });

  it('falls back to a PT-BR sentence that names the tool, and keeps a PT-BR text', () => {
    expect(ptBrDecisionReason('Something new from the CLI', 'WebFetch')).toBe(
      'O agente pediu permissão para usar o WebFetch.',
    );
    expect(ptBrDecisionReason('Precisa de você para gravar o arquivo', 'Write')).toBe(
      'Precisa de você para gravar o arquivo',
    );
    expect(ptBrDecisionReason(undefined, 'Bash')).toBeUndefined();
    expect(ptBrTitle('Claude wants to run a command', 'Bash')).toBe('Permitir o Bash?');
  });
});
