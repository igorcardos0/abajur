import type { NormalizedEvent } from '@escritorio/contracts';
import { describe, expect, it } from 'vitest';

import {
  agentParty,
  buildConversation,
  CHAT_MAX_MESSAGES,
  clip,
  gistOf,
  promptText,
  taskOf,
  turnText,
  type ChatMessage,
} from './chat-model';
import { headerText, messageText } from './chat-text';

let seq = 0;
function ev(
  partial: Partial<NormalizedEvent> & Pick<NormalizedEvent, 'kind' | 'ts'>,
): NormalizedEvent {
  seq += 1;
  return {
    event_id: `e-${String(seq)}`,
    schema_version: 1,
    source: 'sdk',
    session_id: 'sessao-galetos-1',
    project_dir: 'X:\\projects\\galetos',
    redact_version: '0',
    payload: {},
    ...partial,
  } as NormalizedEvent;
}

const at = (minute: number, second = 0) =>
  `2026-10-29T03:${String(minute).padStart(2, '0')}:${String(second).padStart(2, '0')}.000Z`;

function spawn(
  minute: number,
  toolUseId: string,
  subagentType: string,
  description: string,
  by?: { agentId: string; agentType: string },
): NormalizedEvent {
  return ev({
    kind: 'tool_start',
    ts: at(minute),
    tool: 'Agent',
    tool_use_id: toolUseId,
    target: subagentType,
    ...(by === undefined ? {} : { agent_id: by.agentId, agent_type: by.agentType }),
    payload: {
      tool_input: {
        description,
        subagent_type: subagentType,
        prompt: `Você recebeu a tarefa do techlead. O briefing está em docs/techlead/tarefas/${toolUseId}.md.`,
      },
    },
  });
}

function start(minute: number, agentId: string, agentType: string, toolUseId?: string) {
  return ev({
    kind: 'agent_start',
    ts: at(minute, 2),
    agent_id: agentId,
    agent_type: agentType,
    ...(toolUseId === undefined ? {} : { tool_use_id: toolUseId }),
  });
}

function end(
  minute: number,
  agentId: string,
  agentType: string,
  payload: Record<string, unknown>,
  toolUseId?: string,
) {
  return ev({
    kind: 'agent_end',
    ts: at(minute, 5),
    agent_id: agentId,
    agent_type: agentType,
    ...(toolUseId === undefined ? {} : { tool_use_id: toolUseId }),
    payload: payload as NormalizedEvent['payload'],
  });
}

const hook = (event: NormalizedEvent): NormalizedEvent =>
  ({ ...event, source: 'hook' }) as NormalizedEvent;

const lines = (messages: readonly ChatMessage[]) =>
  messages.map((m) => `[${headerText(m)}] ${messageText(m)}`);

describe('buildConversation (hosted session, SDK events)', () => {
  const events = [
    ev({
      kind: 'prompt',
      ts: at(10),
      payload: { prompt: '/techlead [Tipo: Site ou landing page] um site da Galetos com reserva' },
    }),
    spawn(20, 'tu-infra', 'lead-infra', 'O0-IN-01 scaffold Next.js'),
    start(20, 'a-infra', 'lead-infra', 'tu-infra'),
    spawn(22, 'tu-ui', 'frontend-ui', 'UI: site structure and pages', {
      agentId: 'a-infra',
      agentType: 'lead-infra',
    }),
    spawn(22, 'tu-cro', 'frontend-cro-analytics', 'CRO: consent, tracking O1-FE-01.2', {
      agentId: 'a-infra',
      agentType: 'lead-infra',
    }),
    start(22, 'a-ui', 'frontend-ui', 'tu-ui'),
    end(
      30,
      'a-ui',
      'frontend-ui',
      {
        status: 'completed',
        handback_report: {
          text: '## Subagente → lead\n\n**STATUS: CONCLUIDO_COM_RESSALVAS.** Todas as rotas estão prontas. O resto está no relatório.',
        },
      },
      'tu-ui',
    ),
    end(
      40,
      'a-infra',
      'lead-infra',
      {
        status: 'completed',
        handback_report: {
          text: 'STATUS: APROVADO\nTarefa: O0-IN-01 | Lead: lead-infra\n\n## Delegações\n| Sub | Frente |\n|---|---|\n- O scaffold passa em tudo: lint, testes e build.',
        },
      },
      'tu-infra',
    ),
    ev({
      kind: 'stop',
      ts: at(41),
      payload: { result: 'O scaffold está pronto. Agora sigo com o design.' },
    }),
  ];

  it('tells the story in plain words, with names and the boss', () => {
    expect(lines(buildConversation(events))).toEqual([
      '[Você → TechLead] um site da Galetos com reserva',
      expect.stringMatching(/^\[TechLead → Lead de Infra\] Infra, .*: scaffold Next\.js\.$/),
      expect.stringMatching(/^\[Lead de Infra → TechLead\] .*chefe!/),
      '[Lead de Infra → equipe] Vou pedir pro UI (site structure and pages) e pro CRO e Analytics (consent, tracking).',
      '[UI → Lead de Infra] Pronto, chefe, mas com ressalvas: Todas as rotas estão prontas.',
      expect.stringMatching(
        /^\[Lead de Infra → TechLead\] (Pronto|Feito|Terminei), chefe! O scaffold passa em tudo: lint, testes e build\.$/,
      ),
      '[TechLead → Você] O scaffold está pronto.',
    ]);
  });

  it('is the same whatever the order and the repeats of the events', () => {
    const shuffled = [...events].reverse();
    expect(lines(buildConversation([...shuffled, ...events]))).toEqual(
      lines(buildConversation(events)),
    );
  });

  it('keeps the same phrasing for the same message', () => {
    const a = buildConversation(events).map((m) => m.variant);
    const b = buildConversation(events).map((m) => m.variant);
    expect(a).toEqual(b);
  });
});

describe('buildConversation (external session, hook events)', () => {
  it('links a hook agent_start (no tool_use_id) to the open call of the same type', () => {
    const messages = buildConversation([
      ev({ kind: 'prompt', ts: at(1), source: 'hook', payload: { prompt: 'arruma o login' } }),
      hook(spawn(2, 'tu-be', 'lead-backend', 'R29-BE corrigir o login')),
      hook(start(2, 'a-be', 'lead-backend')),
      hook(
        end(9, 'a-be', 'lead-backend', {
          last_assistant_message: 'STATUS: BLOQUEADO\nFalta a chave do provedor de e-mail.',
        }),
      ),
    ]);
    expect(lines(messages)).toEqual([
      '[Você → Claude Códigos] arruma o login',
      expect.stringMatching(
        /^\[Claude Códigos → Lead de Backend\] Backend, .*: corrigir o login\.$/,
      ),
      expect.stringMatching(/^\[Lead de Backend → Claude Códigos\] /),
      '[Lead de Backend → Claude Códigos] Chefe, travei aqui: Falta a chave do provedor de e-mail.',
    ]);
  });

  it('names a visitor by its type and skips internal agents and injected prompts', () => {
    const messages = buildConversation([
      spawn(2, 'tu-gp', 'general-purpose', 'pesquisar specs'),
      start(2, 'a-gp', 'general-purpose', 'tu-gp'),
      ev({ kind: 'agent_start', ts: at(3), agent_id: 'a-compact', agent_type: '' }),
      ev({
        kind: 'prompt',
        ts: at(4),
        payload: { prompt: '<task-notification>\n<task-id>x</task-id>' },
      }),
      end(5, 'a-gp', 'general-purpose', { status: 'completed' }, 'tu-gp'),
    ]);
    expect(lines(messages)).toEqual([
      expect.stringMatching(
        /^\[Claude Códigos → Visitante \(general-purpose\)\] Visitante, .*: pesquisar specs\.$/,
      ),
      expect.stringMatching(/^\[Visitante \(general-purpose\) → Claude Códigos\] /),
      '[Visitante (general-purpose) → Claude Códigos] Pronto, chefe! Terminei: pesquisar specs.',
    ]);
  });

  it('tells a failed and a stopped agent apart', () => {
    const messages = buildConversation([
      spawn(2, 'tu-qa', 'lead-qa', 'gate de QA'),
      start(2, 'a-qa', 'lead-qa', 'tu-qa'),
      end(4, 'a-qa', 'lead-qa', { status: 'failed', result: 'Erro: o build quebrou.' }, 'tu-qa'),
      spawn(5, 'tu-sec', 'lead-seguranca', 'gate de segurança'),
      start(5, 'a-sec', 'lead-seguranca', 'tu-sec'),
      end(6, 'a-sec', 'lead-seguranca', { status: 'stopped' }, 'tu-sec'),
    ]);
    const said = lines(messages);
    expect(said).toContain(
      '[Lead de QA → Claude Códigos] Chefe, deu problema: Erro: o build quebrou.',
    );
    expect(said).toContain('[Lead de Segurança → Claude Códigos] Parei aqui, chefe.');
  });

  it('says each question once, addressed to the user', () => {
    const messages = buildConversation([
      ev({
        kind: 'question',
        ts: at(3),
        tool: 'AskUserQuestion',
        target: 'Onde hospedar o site estático?',
      }),
    ]);
    expect(lines(messages)).toEqual([
      '[Claude Códigos → Você] Tenho uma pergunta pra você: Onde hospedar o site estático?',
    ]);
  });

  it('repeats no end of turn and keeps at most the last messages', () => {
    const many: NormalizedEvent[] = [];
    for (let i = 0; i < CHAT_MAX_MESSAGES + 30; i += 1) {
      many.push(
        ev({
          kind: 'prompt',
          ts: new Date(Date.parse(at(0)) + i * 1000).toISOString(),
          payload: { prompt: `pedido ${String(i)}` },
        }),
      );
    }
    const same = { result: 'Tudo certo.' };
    many.push(ev({ kind: 'stop', ts: at(59, 1), payload: same }));
    many.push(ev({ kind: 'stop', ts: at(59, 2), source: 'hook', payload: same }));
    const messages = buildConversation(many);
    expect(messages).toHaveLength(CHAT_MAX_MESSAGES);
    expect(messages.filter((m) => m.line.kind === 'reply')).toHaveLength(1);
  });
});

describe('text helpers', () => {
  it('taskOf drops task codes and area prefixes, or falls back to the prompt', () => {
    expect(taskOf('O0-IN-01 scaffold Next.js', null)).toBe('scaffold Next.js');
    expect(taskOf('R29-FE-A escritório completo', null)).toBe('escritório completo');
    expect(taskOf('Perf-SEO: metadata and Lighthouse', null)).toBe('metadata and Lighthouse');
    expect(taskOf('E2E Playwright suite O2-QA-01.1', null)).toBe('E2E Playwright suite');
    expect(taskOf(null, '## Contexto\n\nMonte a home. Depois o resto.')).toBe('Monte a home.');
    expect(taskOf(null, null)).toBeNull();
  });

  it('gistOf reads the STATUS line and the first real sentence', () => {
    expect(
      gistOf('**STATUS: CONCLUÍDO.** Todos os entregáveis estão publicados. Há dois desvios.'),
    ).toEqual({
      tone: 'ok',
      summary: 'Todos os entregáveis estão publicados.',
    });
    expect(
      gistOf('**Status: CONCLUÍDO, com 2 desvios registrados.**\nO logo ficou em PNG.'),
    ).toEqual({
      tone: 'caveat',
      summary: 'O logo ficou em PNG.',
    });
    expect(
      gistOf('# Relatório\n```\ncodigo\n```\nSTATUS: REPROVADO\nTarefa: X | Agente: y'),
    ).toEqual({
      tone: 'failed',
      summary: null,
    });
    expect(
      gistOf(
        'This agent\'s report was delivered to you as a message from "a1" (its SubagentHandback call).',
      ),
    ).toEqual({ tone: null, summary: null });
  });

  it('promptText cleans the Novo projeto header and paste tags, and drops injected prompts', () => {
    expect(promptText('/techlead [Tipo: Vídeo · Formato: Reels] um reels do app')).toBe(
      'um reels do app',
    );
    expect(promptText('<pasted_content id="1">Retome o projeto</pasted_content>')).toBe(
      'Retome o projeto',
    );
    expect(promptText('<agent-message from="a1">relatório</agent-message>')).toBeNull();
    expect(promptText('   ')).toBeNull();
  });

  it('turnText takes the first sentence and ignores the CLI login notice', () => {
    expect(turnText('**A Onda 0 está pronta.** O frontend já começou.')).toBe(
      'A Onda 0 está pronta.',
    );
    expect(turnText('Not logged in · Please run /login')).toBeNull();
  });

  it('clip cuts at a word and adds an ellipsis', () => {
    expect(clip('uma frase bem comprida para cortar', 16)).toBe('uma frase bem…');
    expect(clip('curta', 16)).toBe('curta');
  });

  it('agentParty calls a lead by its area and a sub by its label', () => {
    expect(agentParty('a', 'lead-frontend')).toMatchObject({
      label: 'Lead de Frontend',
      callName: 'Frontend',
      role: 'lead',
    });
    expect(agentParty('b', 'frontend-ui')).toMatchObject({
      label: 'UI',
      callName: 'UI',
      role: 'sub',
    });
  });
});
