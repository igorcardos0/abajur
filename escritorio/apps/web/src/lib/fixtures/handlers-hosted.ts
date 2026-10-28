// Hosted-session methods of the fixture adapter (RF-17, RF-18): folder picker, session creation, permission mode, and the
// answers to questions and permission cards. The TechLead is the deterministic script of ./hosted-script.ts. The checks
// follow SR-077: the request must be pending, belong to the session and tool call, and the hash of the displayed input
// must match; a native confirmation that is cancelled leaves the request pending.
import {
  PERMISSIVE_PERMISSION_MODES,
  problem,
  type HostedPermissionMode,
  type IpcInput,
  type Result,
} from '@escritorio/contracts';

import { buildUserActionEvent, type UserActionSpec } from './event-factory';
import { runHostedScript } from './hosted-script';
import type { PendingInteraction } from './interactions';
import { fail, ok } from './problems';
import type { HandlerGroup, Runtime } from './runtime';
import type { FolderPick } from './types';
import type { SessionRecord } from './world';

type HostedMethods =
  | 'pickProjectFolder'
  | 'createHostedSession'
  | 'setSessionPermissionMode'
  | 'answerQuestion'
  | 'answerPermission';

const DEFAULT_PICKS: readonly FolderPick[] = ['loja', 'settings', 'root', 'forbidden', 'cancel'];

const FOLDERS = {
  loja: { displayPath: 'C:\\Users\\voce\\projetos\\loja', warnings: [] },
  settings: {
    displayPath: 'C:\\Users\\voce\\projetos\\blog',
    warnings: ['has_project_settings', 'has_project_mcp'],
  },
  root: { displayPath: 'C:\\Users\\voce\\Desktop\\site', warnings: ['desktop_or_documents_root'] },
} as const satisfies Record<string, { displayPath: string; warnings: readonly string[] }>;

/** Order of the permission modes, from the most restrictive (docs/design/ux/console-sessao.md §5). */
const MODE_RANK: Readonly<Record<HostedPermissionMode, number>> = {
  plan: 0,
  dontAsk: 1,
  default: 2,
  acceptEdits: 3,
  auto: 4,
};

function lastSegment(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

function titleCase(slug: string): string {
  return slug
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

export interface HostedStart {
  readonly displayPath: string;
  readonly access: 'claude-login' | 'api-key';
  readonly permissionMode: HostedPermissionMode;
  readonly description: string;
  readonly loadProjectSettings: boolean;
  /** How the creation was confirmed (REC-13). */
  readonly confirmation: 'none' | 'native_dialog';
}

/** Creates the project and the session of a hosted run and starts the TechLead script. Returns the session id. */
export function startHostedSession(rt: Runtime, start: HostedStart): string {
  const { world, store } = rt;
  let project = [...world.projects.values()].find((p) => p.hosted && p.dir === start.displayPath);
  if (project === undefined) {
    project = {
      id: rt.newId(),
      name: titleCase(lastSegment(start.displayPath)),
      dir: start.displayPath,
      hosted: true,
    };
    world.addProject(project);
  }
  const id = rt.newId();
  const session = world.newRecord({
    id,
    projectId: project.id,
    origin: 'hosted',
    kind: 'hosted',
    title: start.description.slice(0, 80),
    startedAt: new Date(rt.clock.now()).toISOString(),
    status: 'active',
    hosted: {
      access: start.access,
      permissionMode: start.permissionMode,
      loadProjectSettings: start.loadProjectSettings,
    },
  });
  const lag = rt.scenario.hostedSessionIdLag ?? 0;
  const begin = (): void => {
    world.addSession(session);
    store.scripts.set(
      id,
      runHostedScript(
        {
          clock: rt.clock,
          world,
          registry: rt.registry,
          newId: rt.newId,
          eventContext: rt.eventContext,
          stepDelayMs: rt.options.hostedStepDelayMs,
        },
        session,
        start.description,
      ),
    );
    world.append(session, [
      buildUserActionEvent(rt.eventContext, session, {
        action: 'create_session',
        outcome: 'applied',
        confirmation: start.confirmation,
      }),
    ]);
  };
  if (lag > 0) rt.after(lag, begin);
  else begin();
  return id;
}

export function createHostedHandlers(rt: Runtime): HandlerGroup<HostedMethods> {
  const { world, store, registry } = rt;

  function record(session: SessionRecord, spec: UserActionSpec): void {
    world.append(session, [buildUserActionEvent(rt.eventContext, session, spec)]);
  }

  /** The pending request an answer refers to, or the problem to answer (SR-077). */
  function lookup(
    input: Pick<
      IpcInput<'answerPermission'>,
      'sessionId' | 'requestId' | 'toolUseId' | 'inputSha256'
    >,
    kind: PendingInteraction['kind'],
  ): { readonly interaction: PendingInteraction } | { readonly failure: Result<never> } {
    const entry = registry.get(input.requestId);
    if (entry?.interaction.sessionId !== input.sessionId)
      return { failure: fail('REQUEST_NOT_FOUND') };
    if (entry.state === 'answered' || entry.state === 'denied')
      return { failure: fail('REQUEST_ALREADY_ANSWERED') };
    if (entry.state !== 'pending') return { failure: fail('REQUEST_EXPIRED') };
    const { interaction } = entry;
    if (interaction.toolUseId !== input.toolUseId || interaction.kind !== kind) {
      return { failure: fail('CONFLICT', 'O pedido não corresponde a esta resposta.') };
    }
    if (interaction.inputSha256 !== input.inputSha256)
      return { failure: fail('INPUT_HASH_MISMATCH') };
    if (rt.scenario.windowFocused === false) return { failure: fail('WINDOW_NOT_FOCUSED') };
    if (
      rt.options.cardMinAgeMs > 0 &&
      rt.clock.now() - Date.parse(interaction.createdAt) < rt.options.cardMinAgeMs
    ) {
      return { failure: fail('CARD_TOO_RECENT') };
    }
    return { interaction };
  }

  return {
    pickProjectFolder() {
      const picks = rt.scenario.folderPicks ?? DEFAULT_PICKS;
      const pick = picks[store.folderPickIndex % picks.length] ?? 'cancel';
      store.folderPickIndex += 1;
      if (pick === 'cancel') return Promise.resolve(ok({ outcome: 'cancelled' as const }));
      if (pick === 'forbidden') {
        return Promise.resolve(
          fail('FOLDER_NOT_ALLOWED', 'A pasta está na pasta do usuário, que não é aceita.'),
        );
      }
      const folder = FOLDERS[pick];
      const folderToken = rt.newId();
      store.folders.set(folderToken, { displayPath: folder.displayPath });
      return Promise.resolve(
        ok({
          outcome: 'picked' as const,
          folderToken,
          displayPath: folder.displayPath,
          warnings: [...folder.warnings],
        }),
      );
    },

    async createHostedSession(input) {
      const folder = store.folders.get(input.folderToken);
      if (folder === undefined) return fail('NOT_FOUND', 'A escolha da pasta expirou.');
      if (input.access === 'api-key' && store.apiKey === null)
        return fail('API_KEY_NOT_CONFIGURED');
      const needsDialog =
        PERMISSIVE_PERMISSION_MODES.includes(input.permissionMode) || input.loadProjectSettings;
      if (needsDialog && !(await rt.confirm('createHostedSession', input))) {
        return ok({ outcome: 'cancelled' as const });
      }
      store.folders.delete(input.folderToken);
      const lag = rt.scenario.hostedSessionIdLag ?? 0;
      const sessionId = startHostedSession(rt, {
        displayPath: folder.displayPath,
        access: input.access,
        permissionMode: input.permissionMode,
        description: input.description,
        loadProjectSettings: input.loadProjectSettings,
        confirmation: needsDialog ? 'native_dialog' : 'none',
      });
      return ok({
        outcome: 'created' as const,
        hostedSessionId: sessionId,
        sessionId: lag > 0 ? null : sessionId,
      });
    },

    async setSessionPermissionMode(input) {
      const session = world.sessions.get(input.sessionId);
      if (session === undefined) return fail('SESSION_NOT_FOUND');
      if (session.hosted === null || session.status === 'ended' || session.status === 'stopped') {
        return fail('SESSION_NOT_ACTIVE');
      }
      const elevation = MODE_RANK[input.mode] > MODE_RANK[session.hosted.permissionMode];
      if (elevation && !(await rt.confirm('setSessionPermissionMode', input))) {
        record(session, {
          action: 'set_permission_mode',
          outcome: 'cancelled',
          confirmation: 'native_dialog',
        });
        return ok({ outcome: 'cancelled' as const });
      }
      session.hosted.permissionMode = input.mode;
      record(session, {
        action: 'set_permission_mode',
        outcome: 'applied',
        confirmation: elevation ? 'native_dialog' : 'none',
        payload: { mode: input.mode },
      });
      return ok({ outcome: 'applied' as const, mode: input.mode });
    },

    answerQuestion(input) {
      const found = lookup(input, 'question');
      if ('failure' in found) return Promise.resolve(found.failure);
      const session = world.sessions.get(input.sessionId);
      const expected = (found.interaction.questions ?? []).map((q) => q.question).sort();
      const given = Object.keys(input.answers).sort();
      if (session === undefined || expected.join('\n') !== given.join('\n')) {
        return Promise.resolve({
          ok: false as const,
          error: problem('VALIDATION_FAILED', {
            errors: [
              {
                path: 'answers',
                code: 'ANSWERS_MISMATCH',
                message: 'cada pergunta precisa de uma resposta',
              },
            ],
          }),
        });
      }
      registry.resolve(input.requestId, { outcome: 'answered', answers: input.answers });
      record(session, {
        action: 'answer_question',
        outcome: 'applied',
        confirmation: 'card',
        contentSha256: input.inputSha256,
      });
      return Promise.resolve(ok({ outcome: 'answered' as const }));
    },

    async answerPermission(input) {
      const found = lookup(input, 'permission');
      if ('failure' in found) return found.failure;
      const session = world.sessions.get(input.sessionId);
      if (session === undefined) return fail('SESSION_NOT_FOUND');
      const audit = {
        outcome: 'applied',
        contentSha256: input.inputSha256,
      } as const;
      if (input.decision === 'allow_session') {
        // Like the main: no rule built for the request, nothing to approve for the session (no dialog either).
        if (found.interaction.sessionRule === undefined) {
          return fail('CONFLICT', 'Este pedido não tem uma regra de sessão.');
        }
        // The dialog shows the rule the main built; cancelling leaves the request pending.
        if (!(await rt.confirm('answerPermission', input))) {
          return ok({ outcome: 'cancelled' as const });
        }
        const again = lookup(input, 'permission');
        if ('failure' in again) return again.failure;
        registry.resolve(input.requestId, { outcome: 'allowed', scope: 'session' });
        record(session, { ...audit, action: 'approve_session', confirmation: 'native_dialog' });
        return ok({ outcome: 'applied' as const });
      }
      if (input.decision === 'deny') {
        registry.resolve(input.requestId, { outcome: 'denied', message: input.message ?? null });
        record(session, { ...audit, action: 'deny', confirmation: 'card' });
        return ok({ outcome: 'applied' as const });
      }
      registry.resolve(input.requestId, { outcome: 'allowed', scope: 'once' });
      record(session, { ...audit, action: 'approve_once', confirmation: 'card' });
      return ok({ outcome: 'applied' as const });
    },
  };
}
