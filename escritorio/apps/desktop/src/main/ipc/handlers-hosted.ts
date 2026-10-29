// Hosted-session handlers (ADR-004, RF-18): folder picker and pre-flight, start, permission mode, info, interrupt and
// the answers to the SDK's `canUseTool` cards. The renderer never sends a path (folder token), never a session rule
// (built by the main/host) and every answer is bound to the displayed request (SR-077).
import { createHash } from 'node:crypto';
import path from 'node:path';

import {
  AccessModeSchema,
  HostedPermissionModeSchema,
  MAX_MESSAGE_CHARS,
  PERMISSIVE_PERMISSION_MODES,
  PROJECT_KIND_LABELS,
  VIDEO_FORMAT_LABELS,
  VIDEO_SOURCE_LABELS,
  codePointLength,
  isJsonObject,
  isUuidV7,
  problem,
  type HostedPermissionMode,
  type NormalizedEvent,
  type Result,
} from '@escritorio/contracts';

import { assessSessionFolder, type FolderRejection } from '../../session-host/folder-policy.ts';
import { audited, type AuditNote } from './audit-trail.ts';
import { BUSY } from './confirm.ts';
import type { IpcContext } from './context.ts';
import { fail, ok } from './errors.ts';
import {
  inspectFolder,
  inspectionIsComplete,
  isRootLevelFolder,
  type FolderInspection,
} from './folders.ts';
import {
  cancelled,
  hostUnavailable,
  type HandlerInput,
  type HandlerOutput,
  type Handlers,
} from './handler-types.ts';
import { c1AllowSession, c2c4Start, c3Elevate, MODE_RANK, type PreflightLists } from './texts.ts';

type HostedHandlers = Pick<
  Handlers,
  | 'pickProjectFolder'
  | 'inspectProjectFolder'
  | 'createHostedSession'
  | 'setSessionPermissionMode'
  | 'getHostedSessionInfo'
  | 'interruptSession'
  | 'answerQuestion'
  | 'answerPermission'
>;

/** SR-077: a card must have been visible at least this long before an answer (the UI locks it for 700 ms). */
export const CARD_MIN_AGE_MS = 700;
/** The TechLead command the initial description is sent with (comum O2-BE-03a: the host does not add it). */
export const TECHLEAD_COMMAND = '/techlead ';

/**
 * R29: the initial prompt of "Novo projeto": `/techlead [Tipo: <rótulo>] <descrição>`, and for a video
 * `/techlead [Tipo: Vídeo · Formato: <rótulo> · Ponto de partida: <rótulo>] <descrição>`. The /techlead skill reads the
 * prefix to pick the team (and does not ask the type again). Without a type, the prompt of before.
 */
export function initialPromptOf(input: HandlerInput<'createHostedSession'>): string {
  if (input.projectKind === undefined) return `${TECHLEAD_COMMAND}${input.description}`;
  const parts = [`Tipo: ${PROJECT_KIND_LABELS[input.projectKind]}`];
  if (input.projectKind === 'video' && input.videoFormat !== undefined) {
    parts.push(`Formato: ${VIDEO_FORMAT_LABELS[input.videoFormat]}`);
  }
  if (input.projectKind === 'video' && input.videoSource !== undefined) {
    parts.push(`Ponto de partida: ${VIDEO_SOURCE_LABELS[input.videoSource]}`);
  }
  return `${TECHLEAD_COMMAND}[${parts.join(' · ')}] ${input.description}`;
}

const FOLDER_DETAIL: Readonly<Record<FolderRejection, string>> = {
  invalid: 'Escolha uma pasta local comum.',
  not_absolute: 'Escolha uma pasta local comum.',
  unc: 'Pastas de rede não podem ser usadas.',
  short_name: 'Escolha a pasta pelo nome completo.',
  drive_root: 'A raiz de um disco não pode ser usada; escolha uma pasta.',
  user_profile: 'A pasta do seu usuário não pode ser usada inteira; escolha uma subpasta.',
  windows_dir: 'Pastas do Windows não podem ser usadas.',
  program_files: 'Pastas de programas instalados não podem ser usadas.',
  claude_config: 'A pasta de configuração do Claude Code não pode ser usada.',
};

const isPermissive = (mode: HostedPermissionMode): boolean =>
  PERMISSIVE_PERMISSION_MODES.includes(mode);

function preflightLists(i: FolderInspection): PreflightLists {
  return {
    hooks: i.hooks.map((h) => `${h.event} → ${h.command}`),
    otherSettings: (i.otherSettings ?? []).map((o) => `${o.name} → ${o.value}`),
    mcpServers: i.mcpServers.map((s) => `${s.name} (${s.type})`),
    allowRules: i.allowRules.map((r) => r.rule),
    envNames: i.envNames.map((e) => e.name),
    defaultModes: i.defaultModes.map((m) => m.mode),
    extensions: [
      ...i.agents.map((n) => `agente ${n}`),
      ...i.commands.map((n) => `/${n}`),
      ...i.skills.map((n) => `skill ${n}`),
    ],
  };
}

const NO_PREFLIGHT: PreflightLists = {
  hooks: [],
  otherSettings: [],
  mcpServers: [],
  allowRules: [],
  envNames: [],
  defaultModes: [],
  extensions: [],
};

function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** C-17: pages of `user_action` read to find the last mode change of an ended session (200 each). */
const MAX_MODE_PAGES = 25;

type HostedInfo = HandlerOutput<'getHostedSessionInfo'>;

/**
 * C-17: what the host wrote about a hosted session in its first `session_start` (`payload.host_session`, host.ts), or
 * `null` when the event is not one of ours or the fields are not valid.
 */
function hostSessionOf(event: NormalizedEvent): Omit<HostedInfo, 'state'> | null {
  if (event.kind !== 'session_start' || event.source !== 'sdk') return null;
  const meta = event.payload.host_session;
  if (!isJsonObject(meta)) return null;
  const id = meta.hosted_session_id;
  const access = AccessModeSchema.safeParse(meta.access);
  const mode = HostedPermissionModeSchema.safeParse(meta.permission_mode);
  const loaded = meta.project_settings_loaded;
  if (typeof id !== 'string' || !isUuidV7(id) || !access.success || !mode.success) return null;
  if (typeof loaded !== 'boolean') return null;
  return {
    hostedSessionId: id,
    access: access.data,
    permissionMode: mode.data,
    projectSettingsLoaded: loaded,
    startedAt: event.ts,
  };
}

/** `settingsSha256` when the user confirmed loading a folder that has none of the settings files. */
const EMPTY_SHA256 = sha256Hex('');

/** Trail action of each card decision (RF-21). */
const DECISION_ACTION = {
  allow_once: 'approve_once',
  allow_session: 'approve_session',
  deny: 'deny',
} as const;

export function createHostedHandlers(ctx: IpcContext): HostedHandlers {
  const { deps } = ctx;
  const tokens = ctx.folderTokens;

  async function exists(p: string): Promise<boolean> {
    try {
      await ctx.fs.lstat(p);
      return true;
    } catch {
      return false;
    }
  }

  function windowFocused(): boolean {
    const window = deps.getMainWindow();
    return window !== null && !window.isDestroyed() && window.isFocused();
  }

  /** Host failures that mean the request is gone for good. */
  function terminal(r: Result<unknown>): boolean {
    return (
      !r.ok &&
      (r.error.code === 'REQUEST_EXPIRED' ||
        r.error.code === 'REQUEST_ALREADY_ANSWERED' ||
        r.error.code === 'REQUEST_NOT_FOUND')
    );
  }

  const result: HostedHandlers = {
    async pickProjectFolder() {
      const window = deps.getMainWindow();
      if (window === null || window.isDestroyed()) return ok(cancelled);
      const picked = await ctx.gate.run(async () => {
        try {
          return await deps.electron.dialog.showOpenDialog(window, {
            title: 'Escolher a pasta do projeto',
            properties: ['openDirectory'],
          });
        } catch {
          ctx.warn('open_dialog_failed');
          return { canceled: true, filePaths: [] };
        }
      });
      if (picked === BUSY) return fail('OPERATION_IN_PROGRESS');
      const chosen = picked.filePaths[0];
      if (picked.canceled || chosen === undefined) return ok(cancelled);
      let real: string;
      try {
        real = await ctx.fs.realpath(chosen);
      } catch {
        return fail('FOLDER_NOT_ALLOWED', 'Não foi possível abrir essa pasta.');
      }
      const assessed = assessSessionFolder(real, ctx.env);
      if (!assessed.ok) return fail('FOLDER_NOT_ALLOWED', FOLDER_DETAIL[assessed.reason]);
      const cwd = assessed.cwd;
      const warnings: ('desktop_or_documents_root' | 'has_project_settings' | 'has_project_mcp')[] =
        [];
      if (isRootLevelFolder(cwd, deps.knownFolders ?? []))
        warnings.push('desktop_or_documents_root');
      if (
        (await exists(path.join(cwd, '.claude', 'settings.json'))) ||
        (await exists(path.join(cwd, '.claude', 'settings.local.json')))
      ) {
        warnings.push('has_project_settings');
      }
      if (await exists(path.join(cwd, '.mcp.json'))) warnings.push('has_project_mcp');
      const folderToken = tokens.issue({ cwd, displayPath: cwd, createdAt: ctx.now() });
      return ok({ outcome: 'picked', folderToken, displayPath: cwd, warnings });
    },

    async inspectProjectFolder(input) {
      const entry = tokens.peek(input.folderToken);
      if (entry === undefined)
        return fail('NOT_FOUND', 'A escolha da pasta expirou; escolha de novo.');
      return ok(await inspectFolder(ctx.fs, entry.cwd, entry.displayPath));
    },

    createHostedSession: (input) =>
      audited(
        ctx.audit,
        {
          action: 'create_session',
          sessionId: null,
          payload: {
            access: input.access,
            permission_mode: input.permissionMode,
            load_project_settings: input.loadProjectSettings,
          },
        },
        (note) => createHostedSession(input, note),
      ),

    setSessionPermissionMode: (input) =>
      audited(
        ctx.audit,
        { action: 'set_permission_mode', sessionId: input.sessionId, payload: { to: input.mode } },
        (note) => setSessionPermissionMode(input, note),
      ),

    getHostedSessionInfo(input) {
      const hosted = ctx.hostedSession(input.sessionId);
      // C-17: a session the host no longer knows (the app was reopened) is read from its own events.
      if (hosted === undefined) return storedHostedInfo(input.sessionId);
      return Promise.resolve(
        ok({
          hostedSessionId: hosted.hostedSessionId,
          access: hosted.access,
          permissionMode: hosted.permissionMode,
          projectSettingsLoaded:
            ctx.hosted.get(hosted.hostedSessionId)?.loadProjectSettings ?? false,
          state: hosted.state,
          startedAt: new Date(hosted.startedAt).toISOString(),
        }),
      );
    },

    async interruptSession(input) {
      const hosted = ctx.hostedSession(input.sessionId);
      if (hosted === undefined)
        return fail('SESSION_NOT_FOUND', 'Sessão hospedada não encontrada.');
      const host = deps.sessionHost();
      if (host === undefined) return hostUnavailable();
      if (hosted.state !== 'running') return fail('SESSION_NOT_ACTIVE');
      const r = await host.api.interrupt({ hostedSessionId: hosted.hostedSessionId });
      return r.ok ? ok({ outcome: 'interrupted' }) : r;
    },

    answerQuestion: (input) =>
      audited(
        ctx.audit,
        {
          action: 'answer_question',
          sessionId: input.sessionId,
          confirmation: 'card',
          payload: { request_id: input.requestId, answers: Object.keys(input.answers).length },
        },
        (note) => {
          noteStoredRequest(note, input.requestId);
          return answerQuestion(input);
        },
      ),

    answerPermission: (input) =>
      audited(
        ctx.audit,
        {
          action: DECISION_ACTION[input.decision],
          sessionId: input.sessionId,
          confirmation: 'card',
          payload: { request_id: input.requestId, decision: input.decision },
        },
        (note) => {
          noteStoredRequest(note, input.requestId);
          return answerPermission(input, note);
        },
      ),
  };
  return result;

  /**
   * C-17: the info of an ENDED hosted session from the database: the `host_session` of its first `session_start` (mode,
   * access and project settings at the start) and the last mode change the user applied (`user_action`
   * `set_permission_mode`, outcome `applied`, `payload.to`). `SESSION_NOT_FOUND` when the session has no such event (a
   * session hosted before this version, or not hosted at all): never a guess.
   */
  async function storedHostedInfo(sessionId: string): Promise<Result<HostedInfo>> {
    const notFound = fail<HostedInfo>('SESSION_NOT_FOUND', 'Sessão hospedada não encontrada.');
    const { queries } = deps.ingest;
    let base: Omit<HostedInfo, 'state'> | null = null;
    try {
      const starts = await queries.getSessionTimeline({
        sessionId,
        kinds: ['session_start'],
        limit: 20,
      });
      if (!starts.ok) return notFound;
      for (const event of starts.data.items) {
        base = hostSessionOf(event);
        if (base !== null) break;
      }
      if (base === null) return notFound;
      let mode: HostedPermissionMode = base.permissionMode;
      let cursor: string | undefined;
      for (let page = 0; page < MAX_MODE_PAGES; page += 1) {
        const actions = await queries.getSessionTimeline({
          sessionId,
          kinds: ['user_action'],
          limit: 200,
          ...(cursor === undefined ? {} : { cursor }),
        });
        if (!actions.ok) break;
        for (const event of actions.data.items) {
          if (event.kind !== 'user_action' || event.action !== 'set_permission_mode') continue;
          if (event.outcome !== 'applied') continue;
          const to = HostedPermissionModeSchema.safeParse(event.payload.to);
          if (to.success) mode = to.data;
        }
        if (actions.data.nextCursor === null) break;
        cursor = actions.data.nextCursor;
      }
      return ok({ ...base, permissionMode: mode, state: 'ended' });
    } catch {
      ctx.warn('hosted_info_read_failed');
      return notFound;
    }
  }

  /**
   * SD-10: the trail binds a card decision to what the MAIN stored for the request (tool, tool use, agent and the
   * SHA-256 of the displayed input), never to what the renderer sent. Unknown request: only the request id stays.
   */
  function noteStoredRequest(note: AuditNote, requestId: string): void {
    const stored = ctx.interactions.peek(requestId)?.interaction;
    // A request of another session is "not found" for this one: nothing of it goes to this session's line.
    if (stored?.sessionId !== note.sessionId) return;
    note.agentId = stored.agentId;
    note.toolUseId = stored.toolUseId;
    note.tool = stored.toolName;
    note.contentSha256 = stored.inputSha256;
  }

  async function createHostedSession(
    input: HandlerInput<'createHostedSession'>,
    note: AuditNote,
  ): Promise<Result<HandlerOutput<'createHostedSession'>>> {
    const entry = tokens.peek(input.folderToken);
    if (entry === undefined)
      return fail('NOT_FOUND', 'A escolha da pasta expirou; escolha de novo.');
    const host = deps.sessionHost();
    if (host === undefined) return hostUnavailable();
    const assessed = assessSessionFolder(entry.cwd, ctx.env);
    if (!assessed.ok) return fail('FOLDER_NOT_ALLOWED', FOLDER_DETAIL[assessed.reason]);
    if (input.access === 'api-key') {
      const status = await deps.apiKey.status();
      if (!status.ok) return status;
      if (!status.data.configured) return fail('API_KEY_NOT_CONFIGURED');
    }
    const initialPrompt = initialPromptOf(input);
    // The content of the action: the initial prompt, by its hash only (never the description).
    note.contentSha256 = sha256Hex(initialPrompt);
    if (codePointLength(initialPrompt) > MAX_MESSAGE_CHARS) {
      return {
        ok: false,
        error: problem('VALIDATION_FAILED', {
          detail: `A descrição com o comando do TechLead passa de ${String(MAX_MESSAGE_CHARS)} caracteres.`,
          errors: [{ path: 'description', code: 'TOO_BIG', message: 'grande demais' }],
        }),
      };
    }
    const permissive = isPermissive(input.permissionMode);
    let inspection: FolderInspection | null = null;
    if (input.loadProjectSettings) {
      inspection = await inspectFolder(ctx.fs, assessed.cwd, entry.displayPath);
      if (!inspectionIsComplete(inspection)) {
        return fail(
          'FOLDER_NOT_ALLOWED',
          'Não deu para ler todas as configurações do projeto para você conferir; comece sem carregá-las.',
        );
      }
    }
    if (permissive || inspection !== null) {
      const answer = await ctx.confirm(
        c2c4Start({
          mode: input.permissionMode,
          permissive,
          loadSettings: inspection !== null,
          project: path.win32.basename(assessed.cwd),
          folder: entry.displayPath,
          rootWarning: isRootLevelFolder(assessed.cwd, deps.knownFolders ?? []),
          preflight: inspection === null ? NO_PREFLIGHT : preflightLists(inspection),
        }),
      );
      if (answer === 'busy') return fail('OPERATION_IN_PROGRESS');
      note.confirmation = 'native_dialog';
      if (answer === 'cancelled') return ok(cancelled);
    }
    if (inspection?.settingsSha256 != null)
      note.payload.settings_sha256 = inspection.settingsSha256;
    const r = await host.api.start({
      cwd: assessed.cwd,
      access: input.access,
      permissionMode: input.permissionMode,
      ...(permissive ? { permissiveConfirmedByMain: true } : {}),
      projectSettings:
        inspection === null
          ? { load: false }
          : {
              load: true,
              confirmedByMain: true,
              settingsSha256: inspection.settingsSha256 ?? EMPTY_SHA256,
            },
      initialPrompt,
    });
    if (!r.ok) return r;
    tokens.consume(input.folderToken);
    ctx.hosted.set(r.data.hostedSessionId, {
      loadProjectSettings: inspection !== null,
      cwd: assessed.cwd,
    });
    note.payload.hosted_session_id = r.data.hostedSessionId;
    // With the Claude Code session id the line goes to the ingestor (with the folder, so the session gets its
    // project); without it (not known yet) to the local record.
    if (r.data.sessionId !== null) {
      note.sessionId = r.data.sessionId;
      note.projectDir = assessed.cwd;
    }
    return ok({
      outcome: 'created',
      hostedSessionId: r.data.hostedSessionId,
      sessionId: r.data.sessionId,
    });
  }

  async function setSessionPermissionMode(
    input: HandlerInput<'setSessionPermissionMode'>,
    note: AuditNote,
  ): Promise<Result<HandlerOutput<'setSessionPermissionMode'>>> {
    const hosted = ctx.hostedSession(input.sessionId);
    if (hosted === undefined) return fail('SESSION_NOT_FOUND', 'Sessão hospedada não encontrada.');
    const host = deps.sessionHost();
    if (host === undefined) return hostUnavailable();
    if (hosted.state !== 'running') return fail('SESSION_NOT_ACTIVE');
    const elevation = MODE_RANK[input.mode] > MODE_RANK[hosted.permissionMode];
    note.payload.from = hosted.permissionMode;
    note.payload.elevation = elevation;
    if (elevation) {
      const answer = await ctx.confirm(
        c3Elevate({ mode: input.mode, project: await ctx.projectLabel(input.sessionId) }),
      );
      if (answer === 'busy') return fail('OPERATION_IN_PROGRESS');
      note.confirmation = 'native_dialog';
      if (answer === 'cancelled') return ok(cancelled);
    }
    // A permissive target needs the main's word: confirmed now, or a lowering from an even more permissive mode
    // the user already confirmed (auto -> acceptEdits).
    const r = await host.api.setPermissionMode({
      hostedSessionId: hosted.hostedSessionId,
      mode: input.mode,
      ...(isPermissive(input.mode) ? { permissiveConfirmedByMain: true } : {}),
    });
    return r.ok ? ok({ outcome: 'applied', mode: r.data.mode }) : r;
  }

  async function answerQuestion(
    input: HandlerInput<'answerQuestion'>,
  ): Promise<Result<HandlerOutput<'answerQuestion'>>> {
    const host = deps.sessionHost();
    if (host === undefined) return hostUnavailable();
    const claim = ctx.interactions.claim({ ...input, kind: 'question' });
    if (!claim.ok) return fail(claim.code);
    let used = false;
    try {
      if (!windowFocused()) return fail('WINDOW_NOT_FOCUSED');
      if (ctx.now() - claim.entry.receivedAt < CARD_MIN_AGE_MS) return fail('CARD_TOO_RECENT');
      const questions = claim.entry.interaction.questions;
      if (questions !== undefined) {
        const known = new Set(questions.map((q) => q.question));
        if (Object.keys(input.answers).some((q) => !known.has(q))) {
          return {
            ok: false,
            error: problem('VALIDATION_FAILED', {
              detail: 'A resposta não corresponde às perguntas exibidas.',
              errors: [
                { path: 'answers', code: 'UNKNOWN_QUESTION', message: 'pergunta desconhecida' },
              ],
            }),
          };
        }
      }
      const r = await host.api.answerQuestion({
        hostedSessionId: claim.entry.hostedSessionId,
        requestId: input.requestId,
        toolUseId: input.toolUseId,
        inputSha256: input.inputSha256,
        answers: input.answers,
        ...(input.annotations === undefined ? {} : { annotations: input.annotations }),
      });
      used = r.ok || terminal(r);
      return r.ok ? ok({ outcome: 'answered' }) : r;
    } finally {
      claim.release(used);
    }
  }

  async function answerPermission(
    input: HandlerInput<'answerPermission'>,
    note: AuditNote,
  ): Promise<Result<HandlerOutput<'answerPermission'>>> {
    const host = deps.sessionHost();
    if (host === undefined) return hostUnavailable();
    const claim = ctx.interactions.claim({ ...input, kind: 'permission' });
    if (!claim.ok) return fail(claim.code);
    let used = false;
    try {
      if (!windowFocused()) return fail('WINDOW_NOT_FOCUSED');
      if (ctx.now() - claim.entry.receivedAt < CARD_MIN_AGE_MS) return fail('CARD_TOO_RECENT');
      const allowSession = input.decision === 'allow_session';
      if (allowSession) {
        const rule = claim.entry.interaction.sessionRule;
        if (rule === undefined) return fail('CONFLICT', 'Este pedido não tem uma regra de sessão.');
        const answer = await ctx.confirm(
          c1AllowSession({
            tool: claim.entry.interaction.toolName,
            rule:
              rule.ruleContent === undefined
                ? rule.toolName
                : `${rule.toolName}(${rule.ruleContent})`,
            project: await ctx.projectLabel(input.sessionId),
            scope: rule.scope,
            target: rule.target,
          }),
        );
        if (answer === 'busy') return fail('OPERATION_IN_PROGRESS');
        note.confirmation = 'native_dialog';
        if (answer === 'cancelled') return ok(cancelled);
        if (!ctx.interactions.isPending(input.requestId)) return fail('REQUEST_EXPIRED');
      }
      const r = await host.api.answerPermission({
        hostedSessionId: claim.entry.hostedSessionId,
        requestId: input.requestId,
        toolUseId: input.toolUseId,
        inputSha256: input.inputSha256,
        decision: input.decision,
        ...(input.message === undefined ? {} : { message: input.message }),
        ...(allowSession ? { sessionRuleConfirmedByMain: true } : {}),
      });
      used = r.ok || terminal(r);
      return r.ok ? ok({ outcome: 'applied' }) : r;
    } finally {
      claim.release(used);
    }
  }
}
