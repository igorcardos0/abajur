// Fixed templates of the Windows notifications (docs/design/ux/notificacoes.md §3 and §8, microcopy `notif.*`), SR-103:
// the only variable parts are the project name (last segment of the session folder), the display name of the agent (a
// label of the team catalog, "Um visitante" otherwise) and its area. Nothing from a tool, a message, a command or a
// path ever reaches a title or a body; both still go through `redactText`.
import { resolveAgent, type AgentArea } from '@escritorio/contracts';
import { redactText } from '@escritorio/core/redact';

import { APP_DISPLAY_NAME } from '../ipc/texts.ts';
import type { NotificationKind } from './ports.ts';

export type TemplateId =
  | 'needs_you.permission'
  | 'needs_you.question'
  | 'needs_you.plan'
  | 'needs_you.external'
  | 'wave_done'
  | 'error.repeated'
  | 'error.session'
  | 'error.expired'
  | 'delivered';

/** `kind` and the contract `subkind` of each template (`needs_you.external` has no subkind in the contract). */
export const TEMPLATE_KIND: Readonly<
  Record<TemplateId, { readonly kind: NotificationKind; readonly subkind?: string }>
> = {
  'needs_you.permission': { kind: 'needs_you', subkind: 'permission' },
  'needs_you.question': { kind: 'needs_you', subkind: 'question' },
  'needs_you.plan': { kind: 'needs_you', subkind: 'plan' },
  'needs_you.external': { kind: 'needs_you' },
  wave_done: { kind: 'wave_done' },
  'error.repeated': { kind: 'error', subkind: 'repeated' },
  'error.session': { kind: 'error', subkind: 'session' },
  'error.expired': { kind: 'error', subkind: 'expired' },
  delivered: { kind: 'delivered' },
};

const AREA_NAME: Readonly<Record<Exclude<AgentArea, 'techlead'>, string>> = {
  frontend: 'Frontend',
  backend: 'Backend',
  dados: 'Dados',
  infra: 'Infra',
  design: 'Design',
  qa: 'QA',
  seguranca: 'Segurança',
  mobile: 'Mobile',
  video: 'Vídeo',
  social: 'Mídia Social',
};

export interface AgentDisplay {
  /** "O TechLead", "O Lead de Design", "O UI"…, or "Um visitante". */
  readonly agent: string;
  /** Area name, `null` for the TechLead and for visitors (the template then omits the parentheses). */
  readonly area: string | null;
}

export const TECHLEAD: AgentDisplay = { agent: 'O TechLead', area: null };
export const VISITOR: AgentDisplay = { agent: 'Um visitante', area: null };

/**
 * Display of an agent from its `agent_type` only (never the raw type: a name outside the catalog is "Um visitante").
 * The main thread (`agentId === null`) is the TechLead: the sessions of the product start with `/techlead`.
 */
export function agentDisplay(
  agentId: string | null,
  agentType: string | null | undefined,
): AgentDisplay {
  if (agentId === null) return TECHLEAD;
  const resolved = resolveAgent(agentType ?? null);
  if (resolved.kind !== 'team') return VISITOR;
  if (resolved.area === 'techlead') return TECHLEAD;
  return { agent: `O ${resolved.label}`, area: AREA_NAME[resolved.area] };
}

const PROJECT_MAX = 60;
export const NO_PROJECT = '(sem projeto)';

function isInvisible(cp: number): boolean {
  return (
    cp < 0x20 ||
    (cp >= 0x7f && cp < 0xa0) ||
    cp === 0x00ad ||
    (cp >= 0x200b && cp <= 0x200f) ||
    (cp >= 0x202a && cp <= 0x202e) ||
    (cp >= 0x2060 && cp <= 0x206f) ||
    cp === 0xfeff
  );
}

/** Last segment of the folder, without control, bidi or zero-width characters, at most 60 code points. */
export function projectDisplayName(projectDir: string | null | undefined): string {
  if (projectDir === null || projectDir === undefined) return NO_PROJECT;
  const segments = projectDir.split(/[\\/]+/).filter((s) => s.trim() !== '');
  const last = segments.at(-1);
  if (last === undefined) return NO_PROJECT;
  let clean = '';
  for (const ch of last) if (!isInvisible(ch.codePointAt(0) ?? 0)) clean += ch;
  clean = clean.trim();
  if (clean === '' || /^[A-Za-z]:$/.test(clean)) return NO_PROJECT;
  const chars = Array.from(clean);
  return chars.length > PROJECT_MAX ? `${chars.slice(0, PROJECT_MAX - 1).join('')}…` : clean;
}

function who(a: AgentDisplay): string {
  return a.area === null ? a.agent : `${a.agent} (${a.area})`;
}

/** The body of each template (§8 of notificacoes.md, word for word). */
export function bodyOf(template: TemplateId, agent: AgentDisplay): string {
  switch (template) {
    case 'needs_you.permission':
      return `${who(agent)} precisa de você: uma permissão.`;
    case 'needs_you.question':
      return `${who(agent)} precisa de você: responder uma pergunta.`;
    case 'needs_you.plan':
      return 'O TechLead precisa de você: aprovar o plano.';
    case 'needs_you.external':
      return `${who(agent)} precisa de você na sessão do Claude.`;
    case 'wave_done':
      return 'Onda concluída. O time segue para a próxima.';
    case 'error.repeated':
      return `${who(agent)} falhou 3 vezes seguidas. Veja o que aconteceu no ${APP_DISPLAY_NAME}.`;
    case 'error.session':
      return `A sessão parou por um erro. Veja o que aconteceu no ${APP_DISPLAY_NAME}.`;
    case 'error.expired':
      return 'Um pedido ficou 30 min sem resposta e foi negado.';
    case 'delivered':
      return 'Projeto entregue! O TechLead mandou o relatório final.';
  }
}

export function summaryBody(n: number): string {
  return n === 1
    ? `Mais 1 aviso. Abra o ${APP_DISPLAY_NAME} para ver.`
    : `Mais ${String(n)} avisos. Abra o ${APP_DISPLAY_NAME} para ver.`;
}

export interface RenderedText {
  readonly title: string;
  readonly body: string;
}

/** Title = project, body = template; both masked again (SR-103). */
export function render(
  template: TemplateId,
  projectDir: string | null,
  agent: AgentDisplay,
): RenderedText {
  return {
    title: redactText(projectDisplayName(projectDir)),
    body: redactText(bodyOf(template, agent)),
  };
}

export function renderSummary(n: number): RenderedText {
  return { title: redactText(APP_DISPLAY_NAME), body: redactText(summaryBody(n)) };
}
