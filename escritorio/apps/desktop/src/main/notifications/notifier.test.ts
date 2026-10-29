// Notifier (RF-19, SR-087, SR-103, LG-02, LG-08, LG-09) with the Electron notification mocked: no Electron, no window.
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  NotificationPayloadSchema,
  uuidv7,
  type NormalizedEvent,
  type Result,
} from '@escritorio/contracts';

import {
  agentDisplay,
  bodyOf,
  createNotifier,
  projectDisplayName,
  type AppNotification,
  type NotificationFactoryLike,
  type NotifierOptions,
  type SessionTrust,
  type TemplateId,
} from './index.ts';

const S1 = '2420a440-4efe-4f52-ba7b-770525fb8b92';
const S2 = '9c1d2e3f-4a5b-4c6d-8e7f-0a1b2c3d4e5f';
const CANARY = 'sk-ant-api03-CANARIO-notif-0123456789abcdef0123456789abcdef';

afterEach(() => {
  vi.useRealTimers();
});

function ev(over: Partial<NormalizedEvent> & Pick<NormalizedEvent, 'kind'>): NormalizedEvent {
  return {
    event_id: uuidv7(),
    schema_version: 1,
    source: 'hook',
    session_id: S1,
    project_dir: 'C:\\projetos\\loja',
    ts: '2026-10-28T03:00:00.000Z',
    redact_version: 'test',
    payload: {},
    ...over,
  } as NormalizedEvent;
}

interface Toast {
  readonly title: string;
  readonly body: string;
  readonly handlers: Map<string, () => void>;
  shown: boolean;
}

function harness(over: Partial<NotifierOptions> & { trust?: SessionTrust } = {}) {
  let now = Date.parse('2026-10-28T03:00:00.000Z');
  let focused = false;
  const toasts: Toast[] = [];
  const factory: NotificationFactoryLike = {
    isSupported: () => true,
    create: ({ title, body }) => {
      const toast: Toast = { title, body, handlers: new Map(), shown: false };
      toasts.push(toast);
      return {
        show: () => {
          toast.shown = true;
        },
        on: (event, listener) => {
          toast.handlers.set(event, listener);
          return undefined;
        },
      };
    },
  };
  const focusWindow = vi.fn();
  const notifier = createNotifier({
    notifications: factory,
    isWindowFocused: () => focused,
    focusWindow,
    newId: uuidv7,
    now: () => now,
    sessionTrust: () => over.trust ?? 'confirmed',
    warn: () => undefined,
    ...over,
  });
  const got: AppNotification[] = [];
  const opened: string[] = [];
  notifier.onNotification((n) => got.push(n));
  notifier.onOpenSession((s) => opened.push(s));
  return {
    notifier,
    got,
    opened,
    toasts,
    focusWindow,
    advance: (ms: number) => {
      now += ms;
    },
    setFocused: (f: boolean) => {
      focused = f;
    },
  };
}

describe('templates (SR-103)', () => {
  it('fixed texts of notificacoes.md, filled only with catalog labels and areas', () => {
    const design = agentDisplay('a1', 'lead-design');
    const ui = agentDisplay('a2', 'frontend-ui');
    const all: Record<TemplateId, string> = {
      'needs_you.permission': bodyOf('needs_you.permission', design),
      'needs_you.question': bodyOf('needs_you.question', ui),
      'needs_you.plan': bodyOf('needs_you.plan', design),
      'needs_you.external': bodyOf('needs_you.external', agentDisplay(null, undefined)),
      wave_done: bodyOf('wave_done', design),
      'error.repeated': bodyOf('error.repeated', agentDisplay('a3', 'not-a-team-agent')),
      'error.session': bodyOf('error.session', design),
      'error.expired': bodyOf('error.expired', design),
      delivered: bodyOf('delivered', design),
    };
    expect(all).toEqual({
      'needs_you.permission': 'O Lead de Design (Design) precisa de você: uma permissão.',
      'needs_you.question': 'O UI (Frontend) precisa de você: responder uma pergunta.',
      'needs_you.plan': 'O TechLead precisa de você: aprovar o plano.',
      'needs_you.external': 'O TechLead precisa de você na sessão do Claude.',
      wave_done: 'Onda concluída. O time segue para a próxima.',
      'error.repeated': 'Um visitante falhou 3 vezes seguidas. Veja o que aconteceu no Abajur.',
      'error.session': 'A sessão parou por um erro. Veja o que aconteceu no Abajur.',
      'error.expired': 'Um pedido ficou 30 min sem resposta e foi negado.',
      delivered: 'Projeto entregue! O TechLead mandou o relatório final.',
    });
    expect(agentDisplay('x', 'techlead')).toEqual({ agent: 'O TechLead', area: null });
    expect(agentDisplay('x', 'seguranca-codigo')).toEqual({ agent: 'O Código', area: 'Segurança' });
  });

  it('project name: last folder segment, without control/bidi characters, capped', () => {
    expect(projectDisplayName('C:\\projetos\\loja')).toBe('loja');
    expect(projectDisplayName('C:\\projetos\\lo\u202Eja\u0007\\')).toBe('loja');
    expect(projectDisplayName(null)).toBe('(sem projeto)');
    expect(projectDisplayName('C:\\')).toBe('(sem projeto)');
    expect(Array.from(projectDisplayName(`C:\\${'x'.repeat(200)}`))).toHaveLength(60);
  });
});

describe('Notifier', () => {
  it('LG-02 canary: secrets and free text of the event never reach title or body', async () => {
    const h = harness();
    h.notifier.observe([
      ev({
        kind: 'permission_request',
        tool: 'Bash',
        target: `curl -H "Authorization: Bearer ${CANARY}"`,
        agent_id: 'a1',
        agent_type: `evil-${CANARY}`,
        payload: { tool_input: { command: CANARY }, message: CANARY },
        project_dir: `C:\\projetos\\${CANARY}`,
      }),
    ]);
    await h.notifier.idle();
    expect(h.got).toHaveLength(1);
    const n = h.got[0];
    expect(JSON.stringify(n)).not.toContain(CANARY);
    expect(JSON.stringify(h.toasts)).not.toContain(CANARY);
    expect(n?.body).toBe('Um visitante precisa de você: uma permissão.');
    expect(NotificationPayloadSchema.safeParse(n).success).toBe(true);
  });

  it('LG-08: a spool-only (unconfirmed) session never says "precisa de você"; confirmed / acted-on sessions do', async () => {
    const h = harness({ trust: 'unconfirmed' });
    h.notifier.observe([ev({ kind: 'notification', target: 'permission_prompt' })]);
    await h.notifier.idle();
    expect(h.got).toHaveLength(0);
    h.notifier.observe([ev({ kind: 'user_action', source: 'app', session_id: S1 })]);
    h.advance(3_000);
    h.notifier.observe([ev({ kind: 'notification', target: 'idle_prompt' })]);
    await h.notifier.idle();
    expect(h.got.map((n) => n.body)).toEqual(['O TechLead precisa de você na sessão do Claude.']);
    const confirmed = harness({ trust: 'confirmed' });
    confirmed.notifier.observe([
      ev({ kind: 'question', tool: 'AskUserQuestion', agent_id: 'a1', agent_type: 'lead-qa' }),
    ]);
    await confirmed.notifier.idle();
    expect(confirmed.got[0]?.subkind).toBe('question');
    expect(confirmed.got[0]?.body).toBe(
      'O Lead de QA (QA) precisa de você: responder uma pergunta.',
    );
  });

  it('hosted sessions: hook events are ignored, the host cards notify (plan, permission with the agent name)', async () => {
    const h = harness({
      trust: 'hosted',
      queries: {
        getSessionContext: () =>
          Promise.resolve({
            ok: true,
            data: {
              sessionId: S2,
              projectId: 'p',
              origin: 'hosted',
              projectDir: 'C:\\x\\blog',
              status: 'active',
            },
          } as const),
        listAgents: () =>
          Promise.resolve({
            ok: true,
            data: [{ agentId: 'u1', agentType: 'frontend-ui', firstAt: 'a', lastAt: 'b' }],
          } as Result<
            readonly {
              agentId: string | null;
              agentType: string | null;
              firstAt: string;
              lastAt: string;
            }[]
          >),
      },
    });
    h.notifier.observe([
      ev({ kind: 'permission_request', tool: 'Bash', session_id: S2, project_dir: null }),
    ]);
    await h.notifier.idle();
    expect(h.got).toHaveLength(0);
    h.notifier.notifyInteraction({ sessionId: S2, kind: 'permission', agentId: 'u1' });
    await h.notifier.idle();
    h.advance(2_500);
    h.notifier.notifyInteraction({ sessionId: S2, kind: 'plan' });
    await h.notifier.idle();
    expect(h.got.map((n) => [n.title, n.body, n.subkind])).toEqual([
      ['blog', 'O UI (Frontend) precisa de você: uma permissão.', 'permission'],
      ['blog', 'O TechLead precisa de você: aprovar o plano.', 'plan'],
    ]);
  });

  it('window focused: only the push (no Windows notification, systemSound false)', async () => {
    const h = harness();
    h.setFocused(true);
    h.notifier.notifyHostProblem({ sessionId: S1, problem: 'request_expired' });
    await h.notifier.idle();
    expect(h.toasts).toHaveLength(0);
    expect(h.got).toHaveLength(1);
    expect(h.got[0]).toMatchObject({ kind: 'error', subkind: 'expired', systemSound: false });
  });

  it('window not focused: Windows notification + push; the click focuses the window and opens the session by id', async () => {
    const h = harness();
    h.notifier.notifyHostProblem({ sessionId: S1, problem: 'session_error' });
    await h.notifier.idle();
    expect(h.toasts).toHaveLength(1);
    expect(h.toasts[0]?.shown).toBe(true);
    // R29 (B9): the Windows notification is silent, so it never plays its own sound.
    expect(h.got[0]).toMatchObject({ kind: 'error', subkind: 'session', systemSound: false });
    h.toasts[0]?.handlers.get('click')?.();
    expect(h.focusWindow).toHaveBeenCalledTimes(1);
    expect(h.opened).toEqual([S1]);
  });

  it('a failing Windows notification still pushes (systemSound false) and logs only a code', async () => {
    const warnings: string[] = [];
    const h = harness({
      notifications: {
        isSupported: () => true,
        create: () => {
          throw new Error('no AppUserModelID');
        },
      },
      warn: (c) => warnings.push(c),
    });
    h.notifier.notifyHostProblem({ sessionId: S1, problem: 'session_error' });
    await h.notifier.idle();
    expect(h.got[0]?.systemSound).toBe(false);
    expect(warnings).toEqual(['windows_notification_failed']);
  });

  it('LG-09: at most 6 per minute; the rest becomes one summary after the minute', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const h = harness();
    const ids = Array.from(
      { length: 8 },
      (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
    );
    for (const id of ids) h.notifier.notifyHostProblem({ sessionId: id, problem: 'session_error' });
    await h.notifier.idle();
    expect(h.got).toHaveLength(6);
    h.advance(60_000);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(h.got).toHaveLength(7);
    expect(h.got[6]).toMatchObject({
      title: 'Abajur',
      body: 'Mais 2 avisos. Abra o Abajur para ver.',
    });
    expect(NotificationPayloadSchema.safeParse(h.got[6]).success).toBe(true);
  });

  it('"precisa de você" of the same session within 2 s is one; the same request within 60 s is one; a new request is new (USO-15)', async () => {
    const h = harness();
    h.notifier.observe([
      ev({ kind: 'permission_request', tool: 'Bash', tool_use_id: 'toolu_p1' }),
      ev({ kind: 'notification', target: 'permission_prompt' }),
    ]);
    h.advance(1_000);
    h.notifier.observe([
      ev({ kind: 'question', tool: 'AskUserQuestion', tool_use_id: 'toolu_q1' }),
    ]);
    h.advance(1_500);
    h.notifier.observe([
      ev({ kind: 'question', tool: 'AskUserQuestion', tool_use_id: 'toolu_q1' }),
    ]);
    h.advance(2_500);
    h.notifier.observe([
      ev({ kind: 'question', tool: 'AskUserQuestion', tool_use_id: 'toolu_q1' }),
    ]);
    await h.notifier.idle();
    expect(h.got.map((n) => n.subkind)).toEqual(['permission', 'question']);
    // USO-15: a 2nd card of the session right after the 1st one (another request) still notifies.
    h.advance(2_500);
    h.notifier.observe([
      ev({ kind: 'question', tool: 'AskUserQuestion', tool_use_id: 'toolu_q2' }),
    ]);
    await h.notifier.idle();
    expect(h.got.map((n) => n.subkind)).toEqual(['permission', 'question', 'question']);
  });

  it('error.repeated: 3 failures in a row of the same agent within 2 min; a success resets the count', async () => {
    const h = harness();
    const fail = () =>
      ev({ kind: 'tool_error', agent_id: 'b1', agent_type: 'backend-api', tool: 'Read' });
    h.notifier.observe([
      fail(),
      fail(),
      ev({ kind: 'tool_end', agent_id: 'b1', tool: 'Read' }),
      fail(),
      fail(),
    ]);
    await h.notifier.idle();
    expect(h.got).toHaveLength(0);
    h.notifier.observe([fail()]);
    await h.notifier.idle();
    expect(h.got.map((n) => n.body)).toEqual([
      'O API (Backend) falhou 3 vezes seguidas. Veja o que aconteceu no Abajur.',
    ]);
    // Failures spread over more than 2 min do not count as "in a row".
    const slow = harness();
    for (let i = 0; i < 3; i += 1) {
      slow.notifier.observe([fail()]);
      slow.advance(70_000);
    }
    await slow.notifier.idle();
    expect(slow.got).toHaveLength(0);
  });

  it('StopFailure of the hook => error.session', async () => {
    const h = harness();
    h.notifier.observe([ev({ kind: 'stop', hook_event_name: 'StopFailure' })]);
    await h.notifier.idle();
    expect(h.got[0]).toMatchObject({ kind: 'error', subkind: 'session', title: 'loja' });
  });

  it('wave_done when the board header advances; delivered once at the final Stop of the TechLead', async () => {
    const waves: ({ current: number; total: number } | null)[] = [
      { current: 1, total: 3 },
      { current: 2, total: 3 },
      { current: 3, total: 3 },
      { current: 3, total: 3 },
      { current: 3, total: 3 },
    ];
    let reads = 0;
    const h = harness({
      limits: { boardThrottleMs: 0 },
      documents: {
        getSessionBoard: () => {
          const wave = waves[Math.min(reads, waves.length - 1)] ?? null;
          reads += 1;
          return Promise.resolve({
            ok: true,
            data: {
              outcome: 'available',
              relativePath: 'docs/techlead/status.md',
              markdown: '# Onda',
              truncated: false,
              updatedAt: '2026-10-28T03:00:00.000Z',
              wave,
            },
          });
        },
      },
    });
    const writeStatus = () =>
      ev({
        kind: 'tool_end',
        tool: 'Write',
        target: 'C:\\projetos\\loja\\docs\\techlead\\status.md',
      });
    h.notifier.observe([writeStatus()]); // baseline 1/3
    await h.notifier.idle();
    h.notifier.observe([writeStatus()]); // 2/3
    await h.notifier.idle();
    h.notifier.observe([
      ev({ kind: 'agent_start', agent_id: 's1', agent_type: 'qa-unit-integracao' }),
    ]);
    h.notifier.observe([writeStatus()]); // 3/3
    await h.notifier.idle();
    h.notifier.observe([ev({ kind: 'stop' })]); // a subagent is still active: not delivered
    await h.notifier.idle();
    h.notifier.observe([ev({ kind: 'agent_end', agent_id: 's1' }), ev({ kind: 'stop' })]);
    await h.notifier.idle();
    h.advance(120_000);
    h.notifier.observe([ev({ kind: 'stop' })]);
    await h.notifier.idle();
    expect(h.got.map((n) => n.kind)).toEqual(['wave_done', 'wave_done', 'delivered']);
    expect(h.got.every((n) => NotificationPayloadSchema.safeParse(n).success)).toBe(true);
  });

  it('dispose: nothing is delivered afterwards', async () => {
    const h = harness();
    h.notifier.dispose();
    h.notifier.notifyHostProblem({ sessionId: S1, problem: 'session_error' });
    h.notifier.observe([ev({ kind: 'stop', hook_event_name: 'StopFailure' })]);
    await h.notifier.idle();
    expect(h.got).toHaveLength(0);
  });
});
