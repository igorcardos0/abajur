// Fixed PT-BR texts of the native confirmations (docs/design/ux/confirmacoes.md §3 and §5). The main fills them only
// with its own data (project name and size from the database, the session rule it built, the hooks diff of
// `HooksConfig.preview`, the folder pre-flight). Every dynamic part goes through `clean` (control, bidi and zero-width
// characters become `⟨U+XXXX⟩`), names are cut at 60 characters and paths at 80 (in the middle), lists at 10 items.
import type { HostedPermissionMode } from '@escritorio/contracts';

/** `{app}` of the microcopy (provisional name, docs/design/ux/microcopy.md). */
export const APP_DISPLAY_NAME = 'Abajur';
export const CANCEL_LABEL = 'Cancelar';

const NAME_MAX = 60;
const PATH_MAX = 80;
const LIST_MAX = 10;

function isInvisible(cp: number): boolean {
  return (
    cp < 0x20 ||
    (cp >= 0x7f && cp <= 0x9f) ||
    cp === 0x061c ||
    (cp >= 0x200b && cp <= 0x200f) ||
    (cp >= 0x202a && cp <= 0x202e) ||
    (cp >= 0x2060 && cp <= 0x2069) ||
    cp === 0xfeff
  );
}

/** Replaces control, bidi and zero-width characters by a visible `⟨U+XXXX⟩` (like the balloons do). */
export function clean(value: string): string {
  let out = '';
  for (const ch of value) {
    const cp = ch.codePointAt(0) ?? 0;
    out += isInvisible(cp) ? `⟨U+${cp.toString(16).toUpperCase().padStart(4, '0')}⟩` : ch;
  }
  return out;
}

function cutEnd(value: string, max: number): string {
  const chars = Array.from(value);
  return chars.length <= max ? value : `${chars.slice(0, max - 1).join('')}…`;
}

function cutMiddle(value: string, max: number): string {
  const chars = Array.from(value);
  if (chars.length <= max) return value;
  const head = Math.ceil((max - 1) / 2);
  const tail = max - 1 - head;
  return `${chars.slice(0, head).join('')}…${chars.slice(chars.length - tail).join('')}`;
}

export function name(value: string): string {
  return cutEnd(clean(value), NAME_MAX);
}

export function pathText(value: string): string {
  return cutMiddle(clean(value), PATH_MAX);
}

/** At most 10 lines plus "e mais N". */
export function lines(items: readonly string[], prefix = ''): string {
  const shown = items.slice(0, LIST_MAX).map((i) => `${prefix}${cutEnd(clean(i), 200)}`);
  if (items.length > LIST_MAX) shown.push(`e mais ${String(items.length - LIST_MAX)}`);
  return shown.join('\n');
}

/** Inline list for the C4 items ("a, b, c e mais N"), or "nenhum". */
export function inline(items: readonly string[]): string {
  if (items.length === 0) return 'nenhum';
  const shown = items.slice(0, LIST_MAX).map((i) => cutEnd(clean(i), NAME_MAX));
  return items.length > LIST_MAX
    ? `${shown.join(', ')} e mais ${String(items.length - LIST_MAX)}`
    : shown.join(', ');
}

const integer = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 });
const decimal = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });

export function count(n: number): string {
  return integer.format(n);
}

export function bytes(n: number): string {
  if (n < 1024) return `${integer.format(n)} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = n / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${decimal.format(value)} ${units[unit] ?? 'TB'}`;
}

// ------------------------------------------------------------------------------------------ modes

export const MODE_LABEL: Readonly<Record<HostedPermissionMode, string>> = {
  default: 'Padrão',
  plan: 'Planejar',
  dontAsk: 'Não perguntar',
  acceptEdits: 'Aceitar edições',
  auto: 'Automático',
};

/** Effect texts of console-sessao.md §2 ("Efeito (texto fixo)"), capitalised for the start of a sentence. */
export const MODE_EFFECT: Readonly<Record<HostedPermissionMode, string>> = {
  default: 'Pede permissão para comandos e edições',
  plan: 'Só planeja; não edita nem roda comandos',
  dontAsk: 'Nega o que não estiver liberado, sem perguntar',
  acceptEdits: 'Edita arquivos sem perguntar; comandos ainda pedem',
  auto: 'O Claude decide o que roda sem perguntar',
};

/** Order of permissiveness (console-sessao.md §2): plan < dontAsk < default < acceptEdits < auto. */
export const MODE_RANK: Readonly<Record<HostedPermissionMode, number>> = {
  plan: 0,
  dontAsk: 1,
  default: 2,
  acceptEdits: 3,
  auto: 4,
};

// ------------------------------------------------------------------------------------------ catalog

export interface ConfirmText {
  readonly type: 'question' | 'warning';
  readonly message: string;
  readonly detail: string;
  /** Label of the confirm button (the other one is always "Cancelar", the default). */
  readonly action: string;
}

/**
 * USO-05: what an `edit_folder` rule covers, in words (the rule itself, `Edit(//c/.../**)`, is shown too). A `command`
 * rule (USO-05-CORR: always the exact command, no prefix rules anymore) needs no extra line: the "Regra: <comando>"
 * line already says exactly what will run, and it only ever re-runs that identical command.
 * Not in the confirmacoes.md catalog yet: request to design (report).
 */
function c1Coverage(scope: string | undefined, target: string | undefined): string {
  if (target === undefined || target === '') return '';
  if (scope === 'edit_folder') {
    return (
      `Vale para criar e editar arquivos em ${pathText(target)} e nas subpastas. Arquivos sensíveis (.git, ` +
      '.claude, .vscode e outros) continuam pedindo.\n'
    );
  }
  return '';
}

/** C1 — Aprovar para a sessão. */
export function c1AllowSession(p: {
  tool: string;
  rule: string;
  project: string;
  /** USO-05: `sessionRule.scope` and `target` of the card (built by the host). */
  scope?: string | undefined;
  target?: string | undefined;
}): ConfirmText {
  return {
    type: 'question',
    message: `Aprovar ${name(p.tool)} para o resto da sessão?`,
    detail:
      `Regra: ${cutEnd(clean(p.rule), 200)}\n` +
      c1Coverage(p.scope, p.target) +
      `Enquanto a sessão de "${name(p.project)}" estiver aberta, chamadas que batem com essa regra rodam sem ` +
      'perguntar. A regra não fica salva no projeto nem nas suas configurações.',
    action: 'Aprovar para a sessão',
  };
}

function c2Detail(mode: 'acceptEdits' | 'auto', folder: string, rootWarning: boolean): string {
  const base =
    mode === 'acceptEdits'
      ? `Neste modo, o Claude edita os arquivos de ${pathText(folder)} sem pedir sua aprovação. Comandos continuam ` +
        'pedindo permissão. Você pode voltar ao modo Padrão no console.'
      : `Neste modo, o Claude decide sozinho o que roda em ${pathText(folder)}, inclusive comandos. Use só numa pasta ` +
        'que você consiga recuperar. Você pode voltar ao modo Padrão no console.';
  return rootWarning
    ? `${base}\nAtenção: ${pathText(folder)} está no primeiro nível da Área de Trabalho ou de Documentos.`
    : base;
}

export interface PreflightLists {
  readonly hooks: readonly string[];
  /** USO-06: documented data settings with text (`model → haiku`): they run nothing. */
  readonly otherSettings: readonly string[];
  readonly mcpServers: readonly string[];
  readonly allowRules: readonly string[];
  readonly envNames: readonly string[];
  readonly defaultModes: readonly string[];
  readonly extensions: readonly string[];
}

function c4List(folder: string, p: PreflightLists): string {
  return (
    `Encontramos em ${pathText(folder)}:\n` +
    `• Hooks (rodam comandos): ${inline(p.hooks)}\n` +
    `• Servidores MCP: ${inline(p.mcpServers)}\n` +
    `• Regras que liberam ferramentas: ${inline(p.allowRules)}\n` +
    `• Variáveis de ambiente (só os nomes): ${inline(p.envNames)}\n` +
    `• Modo padrão do projeto: ${inline(p.defaultModes)}\n` +
    `• Agentes, comandos e skills: ${inline(p.extensions)}\n` +
    `• Outras configurações: ${inline(p.otherSettings)}\n` +
    'Essas configurações podem rodar comandos assim que a sessão começa e liberar ferramentas sem perguntar. ' +
    `Se esses arquivos mudarem, o ${APP_DISPLAY_NAME} pergunta de novo.`
  );
}

/** C2 (permissive mode), C4 (project settings) or C2 + C4 in one dialog. */
export function c2c4Start(p: {
  mode: HostedPermissionMode;
  permissive: boolean;
  loadSettings: boolean;
  project: string;
  folder: string;
  rootWarning: boolean;
  preflight: PreflightLists;
}): ConfirmText {
  const label = MODE_LABEL[p.mode];
  const permissiveMode = p.mode === 'auto' ? 'auto' : 'acceptEdits';
  if (p.permissive && p.loadSettings) {
    return {
      type: 'question',
      message: `Começar no modo ${label} e com as configurações do projeto?`,
      detail: `${c2Detail(permissiveMode, p.folder, p.rootWarning)}\n\n${c4List(p.folder, p.preflight)}`,
      action: 'Começar assim',
    };
  }
  if (p.permissive) {
    return {
      type: 'question',
      message: `Começar o projeto no modo ${label}?`,
      detail: c2Detail(permissiveMode, p.folder, p.rootWarning),
      action: `Começar em ${label}`,
    };
  }
  return {
    type: 'question',
    message: `Carregar as configurações do projeto "${name(p.project)}"?`,
    detail: c4List(p.folder, p.preflight),
    action: 'Carregar e começar',
  };
}

/** C3 — Elevar o modo de uma sessão. */
export function c3Elevate(p: { mode: HostedPermissionMode; project: string }): ConfirmText {
  const label = MODE_LABEL[p.mode];
  return {
    type: 'question',
    message: `Mudar a sessão para o modo ${label}?`,
    detail:
      `${MODE_EFFECT[p.mode]}. A sessão de "${name(p.project)}" está em andamento: a mudança vale a partir da ` +
      'próxima ação.',
    action: `Mudar para ${label}`,
  };
}

export type HooksAction = 'install' | 'update' | 'repair';

/** C5 — Instalar, atualizar ou reparar os hooks. */
export function c5Install(p: {
  action: HooksAction;
  settingsPath: string;
  added: readonly string[];
  removed: readonly string[];
}): ConfirmText {
  const message = {
    install: `Instalar os hooks do ${APP_DISPLAY_NAME} no Claude Code?`,
    update: `Atualizar os hooks do ${APP_DISPLAY_NAME}?`,
    repair: `Reparar os hooks do ${APP_DISPLAY_NAME}?`,
  }[p.action];
  const action = { install: 'Instalar hooks', update: 'Atualizar hooks', repair: 'Reparar hooks' }[
    p.action
  ];
  const entries =
    p.action === 'install'
      ? `Vão ser acrescentadas (os seus hooks continuam):\n${lines(p.added)}`
      : `Vão ser trocadas:\n${lines([...p.removed, ...p.added])}`;
  return {
    type: 'question',
    message,
    detail:
      `Arquivo: ${pathText(p.settingsPath)}\n${entries}\n` +
      'Um backup com a data é criado antes da mudança.\n' +
      'Os transcripts do próprio Claude Code continuam guardando o conteúdo bruto das sessões.',
    action,
  };
}

/** C6 — Desinstalar os hooks. */
export function c6Uninstall(p: { settingsPath: string; removed: readonly string[] }): ConfirmText {
  return {
    type: 'warning',
    message: `Remover os hooks do ${APP_DISPLAY_NAME} do Claude Code?`,
    detail:
      `Arquivo: ${pathText(p.settingsPath)}\n` +
      `Vão ser removidas só as entradas do ${APP_DISPLAY_NAME}:\n${lines(p.removed)}\n` +
      'Os seus outros hooks continuam. Um backup com a data é criado antes.\n' +
      `Depois disso, as sessões externas param de aparecer no ${APP_DISPLAY_NAME} e não podem ser controladas por ele.`,
    action: 'Remover hooks',
  };
}

/** C7 — Parar um agente. */
export function c7StopAgent(p: {
  agent: string;
  hosted: boolean;
  project: string;
  session: string;
}): ConfirmText {
  const effect = p.hosted
    ? 'Ele é interrompido agora e não retoma sozinho.'
    : 'Os próximos passos dele vão ser negados. Ele não retoma sozinho.';
  return {
    type: 'warning',
    message: `Parar o ${name(p.agent)}?`,
    detail: `${effect}\nSessão: ${name(p.project)} · ${name(p.session)}`,
    action: 'Parar agente',
  };
}

/** C8 — Parar a sessão. */
/** "HH:MM" in local time of an ISO timestamp, or null when it does not parse. */
function localTime(iso: string | undefined): string | null {
  if (iso === undefined) return null;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  const d = new Date(t);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** The session title without the TechLead command and the "[Tipo: …]" prefix of "Novo projeto". */
export function sessionTitleText(title: string): string {
  return title
    .replace(/^\s*\/techlead\s+/i, '')
    .replace(/^\[Tipo:[^\]]*\]\s*/, '')
    .trim();
}

/**
 * C8 — Parar a sessão. R29: names the session (project, origin, start, title), so the user knows which one stops, and
 * says how to undo it (an external session resumes with "Retomar" or with a new message in Claude Code).
 */
export function c8StopSession(p: {
  hosted: boolean;
  project: string;
  startedAt?: string;
  title?: string | null;
}): ConfirmText {
  const origin = p.hosted ? 'hospedada pelo Abajur' : 'Claude Code, fora do Abajur';
  const at = localTime(p.startedAt);
  const title = p.title === undefined || p.title === null ? '' : sessionTitleText(p.title);
  const which =
    `Sessão: ${name(p.project)} (${origin}${at === null ? '' : `, iniciada às ${at}`})` +
    (title === ''
      ? '.'
      : `.
Pedido: "${cutEnd(clean(title), 120)}"`);
  return {
    type: 'warning',
    message: `Parar a sessão de "${name(p.project)}"?`,
    detail: p.hosted
      ? `${which}
O TechLead e todos os agentes são interrompidos, o que estava na fila é cancelado e a sessão é ` +
        'encerrada.'
      : `${which}
Todos os agentes desta sessão vão ter os próximos passos negados enquanto ela estiver parada. ` +
        'Para continuar, clique em Retomar no Abajur ou mande uma nova mensagem nessa sessão do Claude Code.',
    action: 'Parar sessão',
  };
}

/** C9 — Apagar o histórico do projeto. */
export function c9DeleteProject(p: {
  project: string;
  sessions: number;
  events: number;
  bytes: number;
}): ConfirmText {
  return {
    type: 'warning',
    message: `Apagar o histórico do projeto "${name(p.project)}"?`,
    detail:
      `${count(p.sessions)} sessões e ${count(p.events)} eventos (${bytes(p.bytes)}) serão apagados deste ` +
      'computador. Não dá para desfazer.\n' +
      'Os transcripts do próprio Claude Code, na pasta de configuração dele, não são apagados e continuam com o ' +
      'conteúdo bruto.',
    action: 'Apagar histórico',
  };
}

/** C10 (no key before) / C11 (replacing a key). */
export function c10c11SetKey(p: { replacing: boolean }): ConfirmText {
  return p.replacing
    ? {
        type: 'question',
        message: 'Trocar a chave da API?',
        detail:
          'A chave atual é apagada e a nova passa a valer para os próximos projetos. Sessões em andamento ' +
          'continuam com a chave anterior até terminar.',
        action: 'Trocar chave',
      }
    : {
        type: 'question',
        message: `Salvar a chave da API no ${APP_DISPLAY_NAME}?`,
        detail:
          'A chave fica guardada com a criptografia do Windows nesta conta e só é usada nos projetos que você ' +
          'iniciar com "Chave da API". Ela não é mostrada de novo.',
        action: 'Salvar chave',
      };
}

/** C12 — Remover a chave da API. */
export function c12RemoveKey(): ConfirmText {
  return {
    type: 'warning',
    message: 'Remover a chave da API?',
    detail:
      'A chave é apagada deste computador. Os próximos projetos com "Chave da API" vão pedir uma chave nova. ' +
      'Sessões em andamento continuam com a chave anterior até terminar.',
    action: 'Remover chave',
  };
}

/**
 * C13 — Fechar o app com sessão hospedada em andamento (USO-03). Not in the confirmacoes.md catalog yet: request to
 * design (report). Closing ends the session for good (SR-095, QA-235).
 */
export function c13CloseWithSessions(p: { count: number }): ConfirmText {
  const one = p.count <= 1;
  return {
    type: 'warning',
    message: one
      ? 'Há uma sessão em andamento. Fechar vai encerrá-la.'
      : `Há ${count(p.count)} sessões em andamento. Fechar vai encerrá-las.`,
    detail:
      'O TechLead e os agentes são interrompidos, os pedidos pendentes são negados e a sessão não pode ser retomada ' +
      `depois. Para continuar, deixe o ${APP_DISPLAY_NAME} aberto.`,
    action: 'Fechar',
  };
}

/**
 * Open a link (SR-081, L-21). Not in the confirmacoes.md catalog yet: request to design (report). Shows the
 * normalized URL (punycode host) in full, cut in the middle above 300 characters.
 */
export function openExternalText(p: { url: string; host: string }): ConfirmText {
  return {
    type: 'question',
    message: `Abrir ${cutEnd(clean(p.host), 120)} no navegador?`,
    detail: `Endereço: ${cutMiddle(clean(p.url), 300)}\nO link abre no navegador padrão do Windows, fora do ${APP_DISPLAY_NAME}.`,
    action: 'Abrir no navegador',
  };
}
