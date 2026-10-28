// The scripted TechLead of the simulated hosted session (docs/design/ux/console-sessao.md, novo-projeto.md). Deterministic:
// three questions in one `AskUserQuestion` (one of them multi-select), a plan to approve, then three permission requests
// (Bash, Edit, Write) from a frontend sub-agent. Each step waits for the user's answer; the permission mode of the session
// decides which tools ask at all (acceptEdits skips Edit and Write, auto skips all, dontAsk and plan deny without asking).
import type { HostedPermissionMode, JsonObject, NormalizedEvent } from '@escritorio/contracts';

import { buildObservedEvent, type EventContext, type EventSpec } from './event-factory';
import type { FixtureClock } from './clock';
import type { InteractionAnswer, InteractionRegistry, PendingInteraction } from './interactions';
import { canonicalJson, sha256Hex } from './sha256';
import type { SessionRecord, World } from './world';

export const LEAD_AGENT_ID = 'fx-lead-frontend';
export const SUB_AGENT_ID = 'fx-frontend-ui';
const MINUTE = 60_000;

export interface ScriptDeps {
  readonly clock: FixtureClock;
  readonly world: World;
  readonly registry: InteractionRegistry;
  readonly newId: () => string;
  readonly eventContext: EventContext;
  readonly stepDelayMs: number;
  readonly cardTtlMs?: number;
}

export interface ScriptHandle {
  cancel(): void;
}

type Behavior = 'ask' | 'allow' | 'deny';

/** What the permission mode does with each tool (REC-10: bypassPermissions does not exist). */
export function behaviorFor(mode: HostedPermissionMode, tool: 'Bash' | 'Edit' | 'Write'): Behavior {
  switch (mode) {
    case 'auto':
      return 'allow';
    case 'acceptEdits':
      return tool === 'Bash' ? 'ask' : 'allow';
    case 'dontAsk':
    case 'plan':
      return 'deny';
    case 'default':
      return 'ask';
  }
}

const FIRST_QUESTION = 'Quem é o público principal da loja?';

const QUESTIONS = {
  questions: [
    {
      question: FIRST_QUESTION,
      header: 'Público',
      multiSelect: false,
      options: [
        { label: 'Clientes finais', description: 'Pessoas que compram pelo site' },
        { label: 'Lojistas', description: 'Revendedores com login' },
      ],
    },
    {
      question: 'Quais seções a página precisa ter?',
      header: 'Seções',
      multiSelect: true,
      options: [
        {
          label: 'Catálogo',
          description: 'Lista de produtos com filtros',
          preview:
            '## Catálogo\n\n- grade de produtos\n- filtros por categoria\n- ordenação por preço',
        },
        { label: 'Depoimentos', description: 'Frases de clientes' },
        { label: 'Contato', description: 'Formulário e mapa' },
        { label: 'Blog', description: 'Artigos curtos sobre a loja' },
      ],
    },
    {
      question: 'Qual o prazo desejado?',
      header: 'Prazo',
      multiSelect: false,
      options: [
        { label: 'Esta semana', description: 'Versão enxuta' },
        { label: 'Este mês', description: 'Versão completa' },
      ],
    },
  ],
} satisfies JsonObject;

const PLAN_MARKDOWN = [
  '# Plano da loja',
  '',
  '1. **Design**: identidade e telas principais.',
  '2. **Frontend**: Next.js com catálogo e formulário de contato.',
  '3. **QA**: testes de acessibilidade e desempenho.',
  '',
  'Comando de verificação:',
  '',
  '```bash',
  'pnpm test',
  '```',
].join('\n');

/** The wall board the TechLead writes after the plan (L-02: the strict "Onda N de M" header). */
const BOARD_MARKDOWN = [
  '# Status da loja',
  '',
  '**Onda 1 de 2**: frontend.',
  '',
  '| Tarefa | Quem | Estado |',
  '|---|---|---|',
  '| Telas principais | frontend-ui | em andamento |',
  '| Testes | qa | na fila |',
].join('\n');

/**
 * Text of the end of the turn (`payload.result` of the `stop`), shaped like the masked text the main hands over: Markdown,
 * a relative path, and a value replaced by the `redact` marker.
 */
export const TURN_RESULT = [
  'Pronto: a primeira versão da loja está no ar no ambiente local.',
  '',
  '- Tela inicial com o catálogo e o formulário de contato (`src/components/contact-form.tsx`).',
  '- Dependência nova: `react-hook-form@7.66.0`.',
  '- A chave do serviço de e-mail ficou fora do código: `CONTACT_API_KEY=[REDACTED:api_key]`.',
  '',
  'Quer que eu siga para os testes de acessibilidade?',
].join('\n');

const BASH_INPUT = {
  command: 'pnpm add react-hook-form@7.66.0',
  description: 'Instala a biblioteca de formulários',
} satisfies JsonObject;

const EDIT_INPUT = {
  file_path: 'src/app/page.tsx',
  old_string: '<h1>Loja</h1>',
  new_string: '<h1>Loja da Aurora</h1>',
} satisfies JsonObject;

const WRITE_INPUT = {
  file_path: 'src/components/contact-form.tsx',
  content: 'export function ContactForm() {\n  return <form aria-label="Contato" />;\n}\n',
} satisfies JsonObject;

export function runHostedScript(
  deps: ScriptDeps,
  session: SessionRecord,
  description: string,
): ScriptHandle {
  const { clock, world, registry, newId, eventContext } = deps;
  const ttl = deps.cardTtlMs ?? 30 * MINUTE;
  const state = { cancelled: false };
  // A function, so the checks after each `await` are not narrowed away by the compiler.
  const cancelled = (): boolean => state.cancelled;
  let sleepTimer: unknown = null;
  let counter = 0;

  const emit = (spec: EventSpec): NormalizedEvent => {
    const event = buildObservedEvent(eventContext, session, spec);
    world.append(session, [event]);
    return event;
  };

  const sleep = (ms: number): Promise<void> =>
    new Promise((resolve) => {
      sleepTimer = clock.setTimeout(resolve, ms);
    });

  const who = (agentId: string | null, agentType?: string) => ({
    ...(agentId === null ? {} : { agentId }),
    ...(agentType === undefined ? {} : { agentType }),
  });

  const mode = (): HostedPermissionMode => session.hosted?.permissionMode ?? 'default';

  const setStatus = (status: SessionRecord['status']): void => {
    if (session.status === 'stopped' || session.status === 'ended') return;
    session.status = status;
  };

  /** Registers a pending interaction and waits for the user. The event that shows it on the scene is emitted first. */
  async function ask(p: {
    readonly kind: 'permission' | 'question';
    readonly toolName: string;
    readonly input: JsonObject;
    readonly agentId: string | null;
    readonly agentType?: string;
    readonly target: string;
    readonly questions?: PendingInteraction['questions'];
    readonly title?: string;
    readonly decisionReason?: string;
    readonly sessionRule?: PendingInteraction['sessionRule'];
  }): Promise<{ answer: InteractionAnswer; toolUseId: string }> {
    counter += 1;
    const toolUseId = `toolu_fx_${String(counter).padStart(3, '0')}`;
    const createdAt = clock.now();
    const interaction: PendingInteraction = {
      requestId: newId(),
      toolUseId,
      sessionId: session.id,
      agentId: p.agentId,
      kind: p.kind,
      toolName: p.toolName,
      input: p.input,
      inputSha256: sha256Hex(canonicalJson(p.input)),
      ...(p.questions === undefined ? {} : { questions: p.questions }),
      ...(p.title === undefined ? {} : { title: p.title }),
      ...(p.decisionReason === undefined ? {} : { decisionReason: p.decisionReason }),
      ...(p.sessionRule === undefined ? {} : { sessionRule: p.sessionRule }),
      createdAt: new Date(createdAt).toISOString(),
      expiresAt: new Date(createdAt + ttl).toISOString(),
    };
    const actor = who(p.agentId, p.agentType);
    if (p.kind === 'question') {
      emit({
        kind: 'question',
        ...actor,
        toolUseId,
        tool: p.toolName,
        target: p.target,
        payload: { tool_input: p.input },
      });
    } else {
      emit({
        kind: 'permission_request',
        ...actor,
        tool: p.toolName,
        target: p.target,
        payload: { tool_input: p.input },
      });
    }
    setStatus('waiting_user');
    const answer = await registry.add(interaction);
    setStatus('active');
    return { answer, toolUseId };
  }

  /** A tool that ran (allowed by the user or by the mode) or was refused. */
  function toolRan(
    tool: string,
    target: string,
    input: JsonObject,
    agentId: string,
    agentType: string,
    toolUseId: string,
    allowed: boolean,
  ): void {
    const base = { ...who(agentId, agentType), toolUseId, tool, target };
    emit({ kind: 'tool_start', ...base, payload: { tool_input: input } });
    if (allowed) emit({ kind: 'tool_end', ...base, durationMs: 120 });
    else emit({ kind: 'tool_error', ...base, payload: { error: 'Negado pelo usuário' } });
  }

  async function permissionStep(
    tool: 'Bash' | 'Edit' | 'Write',
    input: JsonObject,
    target: string,
    sessionRule: PendingInteraction['sessionRule'],
    decisionReason?: string,
  ): Promise<boolean> {
    const behavior = behaviorFor(mode(), tool);
    if (behavior === 'ask') {
      const { answer, toolUseId } = await ask({
        kind: 'permission',
        toolName: tool,
        input,
        agentId: SUB_AGENT_ID,
        agentType: 'frontend-ui',
        target,
        sessionRule,
        ...(decisionReason === undefined ? {} : { decisionReason }),
      });
      if (cancelled()) return false;
      const allowed = answer.outcome === 'allowed';
      toolRan(tool, target, input, SUB_AGENT_ID, 'frontend-ui', toolUseId, allowed);
      return allowed;
    }
    counter += 1;
    toolRan(
      tool,
      target,
      input,
      SUB_AGENT_ID,
      'frontend-ui',
      `toolu_fx_${String(counter).padStart(3, '0')}`,
      behavior === 'allow',
    );
    return behavior === 'allow';
  }

  async function run(): Promise<void> {
    emit({ kind: 'session_start', payload: { source: 'startup' } });
    emit({
      kind: 'prompt',
      target: `/techlead ${description}`,
      payload: { prompt: `/techlead ${description}` },
    });
    emit({
      kind: 'usage',
      messageId: 'msg_fx_001',
      usage: {
        input: 6,
        output: 410,
        cacheCreation: 9_800,
        cacheRead: 18_400,
        model: 'claude-opus-5-5',
      },
    });
    await sleep(deps.stepDelayMs);
    if (cancelled()) return;

    // 1. Questions (one AskUserQuestion call with three questions).
    const asked = await ask({
      kind: 'question',
      toolName: 'AskUserQuestion',
      input: QUESTIONS,
      agentId: null,
      target: FIRST_QUESTION,
      questions: QUESTIONS.questions,
    });
    if (cancelled()) return;
    emit({
      kind: 'tool_end',
      toolUseId: asked.toolUseId,
      tool: 'AskUserQuestion',
      target: FIRST_QUESTION,
      durationMs: 1_000,
    });
    await sleep(deps.stepDelayMs);
    if (cancelled()) return;

    // 2. Plan approval (ExitPlanMode); "Pedir mudanças" sends a deny with a message and the TechLead proposes it again.
    for (let version = 1; ; version += 1) {
      const plan = {
        plan: version === 1 ? PLAN_MARKDOWN : `${PLAN_MARKDOWN}\n\n_Revisado conforme o pedido._`,
      } satisfies JsonObject;
      const proposed = await ask({
        kind: 'permission',
        toolName: 'ExitPlanMode',
        input: plan,
        agentId: null,
        target: 'plano',
        title: 'O TechLead propôs um plano',
      });
      if (cancelled()) return;
      if (proposed.answer.outcome === 'allowed') {
        emit({
          kind: 'tool_end',
          toolUseId: proposed.toolUseId,
          tool: 'ExitPlanMode',
          target: 'plano',
          durationMs: 800,
        });
        break;
      }
      emit({
        kind: 'tool_error',
        toolUseId: proposed.toolUseId,
        tool: 'ExitPlanMode',
        target: 'plano',
        payload: { error: 'Mudanças pedidas' },
      });
      await sleep(deps.stepDelayMs);
      if (cancelled()) return;
    }
    await sleep(deps.stepDelayMs);
    if (cancelled()) return;

    // The TechLead writes the wall board (getSessionBoard reads the last `Write` of it; `wave` comes from "Onda N de M").
    const board = {
      file_path: 'docs/techlead/status.md',
      content: BOARD_MARKDOWN,
    } satisfies JsonObject;
    emit({
      kind: 'tool_start',
      toolUseId: 'toolu_fx_board',
      tool: 'Write',
      target: board.file_path,
      payload: { tool_input: board },
    });
    emit({
      kind: 'tool_end',
      toolUseId: 'toolu_fx_board',
      tool: 'Write',
      target: board.file_path,
      durationMs: 40,
      payload: { tool_input: board },
    });

    // 3. The TechLead calls the frontend lead, which calls the UI sub-agent (hierarchy for the scene).
    emit({
      kind: 'tool_start',
      toolUseId: 'toolu_fx_lead',
      tool: 'Agent',
      target: 'lead-frontend',
      payload: { tool_input: { description: 'Construir a loja' } },
    });
    emit({
      kind: 'agent_start',
      agentId: LEAD_AGENT_ID,
      agentType: 'lead-frontend',
      hookEventName: 'SubagentStart',
    });
    emit({
      kind: 'tool_start',
      agentId: LEAD_AGENT_ID,
      agentType: 'lead-frontend',
      toolUseId: 'toolu_fx_sub',
      tool: 'Agent',
      target: 'frontend-ui',
      payload: { tool_input: { description: 'Montar as telas' } },
    });
    emit({
      kind: 'agent_start',
      agentId: SUB_AGENT_ID,
      agentType: 'frontend-ui',
      hookEventName: 'SubagentStart',
    });
    await sleep(deps.stepDelayMs);
    if (cancelled()) return;

    // 4. Three permission requests: a command and a folder the host can turn into a session rule, and a file write it
    // cannot (the card then offers only "Aprovar só desta vez" and "Negar").
    await permissionStep(
      'Bash',
      BASH_INPUT,
      BASH_INPUT.command,
      { toolName: 'Bash', ruleContent: 'pnpm add:*' },
      'O comando altera o package.json',
    );
    if (cancelled()) return;
    await sleep(deps.stepDelayMs);
    if (cancelled()) return;
    await permissionStep('Edit', EDIT_INPUT, EDIT_INPUT.file_path, {
      toolName: 'Edit',
      ruleContent: 'src/app/**',
    });
    if (cancelled()) return;
    await sleep(deps.stepDelayMs);
    if (cancelled()) return;
    await permissionStep('Write', WRITE_INPUT, WRITE_INPUT.file_path, undefined);
    if (cancelled()) return;
    await sleep(deps.stepDelayMs);
    if (cancelled()) return;

    // 5. Everybody reports back and the TechLead waits for the next message.
    emit({
      kind: 'agent_end',
      agentId: SUB_AGENT_ID,
      agentType: 'frontend-ui',
      hookEventName: 'SubagentStop',
      payload: {
        last_assistant_message: 'STATUS: CONCLUIDO\nTela inicial e formulário de contato prontos.',
      },
    });
    emit({
      kind: 'tool_end',
      agentId: LEAD_AGENT_ID,
      agentType: 'lead-frontend',
      toolUseId: 'toolu_fx_sub',
      tool: 'Agent',
      target: 'frontend-ui',
      spawnedAgentId: SUB_AGENT_ID,
    });
    emit({
      kind: 'agent_end',
      agentId: LEAD_AGENT_ID,
      agentType: 'lead-frontend',
      hookEventName: 'SubagentStop',
      payload: { last_assistant_message: 'STATUS: CONCLUIDO\nFrente de frontend entregue.' },
    });
    emit({
      kind: 'tool_end',
      toolUseId: 'toolu_fx_lead',
      tool: 'Agent',
      target: 'lead-frontend',
      spawnedAgentId: LEAD_AGENT_ID,
    });
    // End of the turn: the SDK `result` message becomes a `stop` with `payload.result` (the TechLead's last words, already
    // masked by `redact` in the main). The chat shows it as an approximation of L-09 (pedido P-3, O2-FE-02).
    emit({ kind: 'stop', payload: { subtype: 'success', result: TURN_RESULT } });
    setStatus('idle');
    world.append(session, []);
  }

  void run().catch((error: unknown) => {
    console.error('fixture adapter: the hosted-session script failed', error);
  });

  return {
    cancel() {
      state.cancelled = true;
      if (sleepTimer !== null) clock.clearTimeout(sleepTimer);
    },
  };
}
