// Settings handlers: hooks (status/install/uninstall), API key (status/set/remove), sound settings, project deletion
// and opening external links. Every destructive or privileged action runs only after the native confirmation.
//
// SR-100: the value of `setApiKey` exists only inside its handler until `apiKey.set`; it is never logged, never put in
// a problem, an output or `errors[]` (the dispatcher builds field errors without values). As a last guard, a result
// that would carry the key is replaced by a bare INTERNAL_ERROR. The trail (RF-21) records that a key was saved or
// replaced, never the key nor a hash of it.
//
// Trail: install/uninstall hooks, set/remove the API key and delete a project have no session, so their lines go to
// the local record (audit-trail.ts); `delete_project` could not live in a session the deletion erases.
import path from 'node:path';

import { normalizeExternalUrl, problem, type Result } from '@escritorio/contracts';

import type { HooksState } from '../hooks-config/ports.ts';
import type { IpcContext } from './context.ts';
import { fail, ok } from './errors.ts';
import { audited } from './audit-trail.ts';
import { DEFAULT_EXTERNAL_HOSTS, isExternalUrlAllowed } from './external-allowlist.ts';
import { cancelled, type Handlers } from './handler-types.ts';
import {
  c10c11SetKey,
  c12RemoveKey,
  c5Install,
  c6Uninstall,
  c9DeleteProject,
  openExternalText,
  type HooksAction,
} from './texts.ts';

type SettingsHandlers = Pick<
  Handlers,
  | 'getHooksStatus'
  | 'installHooks'
  | 'uninstallHooks'
  | 'getApiKeyStatus'
  | 'setApiKey'
  | 'removeApiKey'
  | 'getSoundSettings'
  | 'setSoundSettings'
  | 'deleteProject'
  | 'openExternal'
>;

const ACTIVE_STATUSES = new Set(['active', 'idle', 'waiting_user', 'stopping']);

const INSTALL_ACTION: Readonly<Record<HooksState, HooksAction>> = {
  not_installed: 'install',
  outdated: 'update',
  broken: 'repair',
  installed: 'update',
};

/** Only the last path segment ever leaves the main (L-05: the name, never the path). */
function fileNameOnly(value: string | null): string | null {
  if (value === null) return null;
  const base = path.win32.basename(value.replaceAll('/', '\\'));
  return base.length === 0 || base === '.' || base === '..' || base.includes(':') ? null : base;
}

export function createSettingsHandlers(ctx: IpcContext): SettingsHandlers {
  const { deps } = ctx;

  function runningOnApiKey(): number {
    const host = deps.sessionHost();
    if (host === undefined) return 0;
    return host.list().filter((s) => s.state === 'running' && s.access === 'api-key').length;
  }

  return {
    async getHooksStatus() {
      const r = await deps.hooks.status();
      if (!r.ok) return r;
      ctx.setHooksState(r.data.state);
      // USO-01: the hooks that are failing now (only when there is one: an empty list is the same as none).
      const failures = r.data.failures ?? [];
      return ok({
        state: r.data.state,
        version: r.data.version,
        issues: [...r.data.issues],
        ...(failures.length === 0
          ? {}
          : {
              failures: failures.map((f) => ({
                hook: f.hook,
                reason: f.reason,
                since: f.since,
                lastAt: f.lastAt,
                count: f.count,
              })),
            }),
      });
    },

    installHooks: () =>
      audited(ctx.audit, { action: 'install_hooks', sessionId: null }, async (note) => {
        const status = await deps.hooks.status();
        if (!status.ok) return status;
        const action = INSTALL_ACTION[status.data.state];
        note.payload.state_before = status.data.state;
        note.payload.mode = action;
        const preview = await deps.hooks.preview('install');
        if (!preview.ok) return preview;
        const answer = await ctx.confirm(
          c5Install({
            action,
            settingsPath: preview.data.settingsPath,
            added: preview.data.added,
            removed: preview.data.removed,
          }),
        );
        if (answer === 'busy') return fail('OPERATION_IN_PROGRESS');
        note.confirmation = 'native_dialog';
        if (answer === 'cancelled') return ok(cancelled);
        const r = await deps.hooks.install();
        await ctx.refreshHooks();
        if (!r.ok) return r;
        note.payload.backup_created = r.data.backupCreated;
        return ok({
          outcome: 'installed',
          backupCreated: r.data.backupCreated,
          backupFileName: fileNameOnly(r.data.backupFileName),
        });
      }),

    uninstallHooks: () =>
      audited(ctx.audit, { action: 'uninstall_hooks', sessionId: null }, async (note) => {
        const preview = await deps.hooks.preview('uninstall');
        if (!preview.ok) return preview;
        const answer = await ctx.confirm(
          c6Uninstall({ settingsPath: preview.data.settingsPath, removed: preview.data.removed }),
        );
        if (answer === 'busy') return fail('OPERATION_IN_PROGRESS');
        note.confirmation = 'native_dialog';
        if (answer === 'cancelled') return ok(cancelled);
        const r = await deps.hooks.uninstall();
        await ctx.refreshHooks();
        if (!r.ok) return r;
        note.payload.backup_created = r.data.backupCreated;
        return ok({
          outcome: 'uninstalled',
          backupCreated: r.data.backupCreated,
          backupFileName: fileNameOnly(r.data.backupFileName),
        });
      }),

    async getApiKeyStatus() {
      const r = await deps.apiKey.status();
      return r.ok ? ok({ configured: r.data.configured }) : r;
    },

    setApiKey: (input) =>
      audited(ctx.audit, { action: 'set_api_key', sessionId: null }, async (note) => {
        const before = await deps.apiKey.status();
        if (!before.ok) return before;
        note.payload.replacing = before.data.configured;
        const answer = await ctx.confirm(c10c11SetKey({ replacing: before.data.configured }));
        if (answer === 'busy') return fail('OPERATION_IN_PROGRESS');
        note.confirmation = 'native_dialog';
        if (answer === 'cancelled') return ok(cancelled);
        let r: Result<{ readonly configured: true }>;
        try {
          r = await deps.apiKey.set(input.apiKey);
        } catch {
          return fail('INTERNAL_ERROR');
        }
        const out: Result<{ outcome: 'saved'; configured: true }> = r.ok
          ? ok({ outcome: 'saved', configured: true })
          : { ok: false, error: r.error };
        let serialized: string;
        try {
          serialized = JSON.stringify(out);
        } catch {
          return fail('INTERNAL_ERROR');
        }
        if (serialized.includes(input.apiKey)) {
          ctx.count('api_key_in_result');
          return { ok: false, error: problem('INTERNAL_ERROR') };
        }
        return out;
      }),

    removeApiKey: () =>
      audited(ctx.audit, { action: 'remove_api_key', sessionId: null }, async (note) => {
        const answer = await ctx.confirm(c12RemoveKey());
        if (answer === 'busy') return fail('OPERATION_IN_PROGRESS');
        note.confirmation = 'native_dialog';
        if (answer === 'cancelled') return ok(cancelled);
        const r = await deps.apiKey.remove();
        if (!r.ok) return r;
        const sessionsUsingPreviousKey = runningOnApiKey();
        note.payload.sessions_using_previous_key = sessionsUsingPreviousKey;
        return ok({ outcome: 'removed', configured: false, sessionsUsingPreviousKey });
      }),

    async getSoundSettings() {
      return ok(await ctx.sound.read());
    },

    async setSoundSettings(input) {
      try {
        await ctx.sound.write(input);
      } catch {
        ctx.count('sound_settings_write_failed');
        return fail('INTERNAL_ERROR', 'Não foi possível salvar as configurações de som.');
      }
      return ok(input);
    },

    deleteProject: (input) =>
      audited(
        ctx.audit,
        { action: 'delete_project', sessionId: null, payload: { project_id: input.projectId } },
        async (note) => {
          const info = await deps.ingest.queries.getProjectDeletionInfo({
            projectId: input.projectId,
          });
          if (!info.ok) return info;
          const sessions = await deps.ingest.queries.listSessions({
            projectId: input.projectId,
            limit: 200,
          });
          if (sessions.ok && sessions.data.items.some((s) => ACTIVE_STATUSES.has(s.status))) {
            return fail(
              'CONFLICT',
              'O projeto tem uma sessão em andamento; pare a sessão antes de apagar.',
            );
          }
          const answer = await ctx.confirm(
            c9DeleteProject({
              project: info.data.name,
              sessions: info.data.sessionCount,
              events: info.data.eventCount,
              bytes: info.data.databaseBytes,
            }),
          );
          if (answer === 'busy') return fail('OPERATION_IN_PROGRESS');
          note.confirmation = 'native_dialog';
          if (answer === 'cancelled') return ok(cancelled);
          note.payload.sessions = info.data.sessionCount;
          note.payload.events = info.data.eventCount;
          const r = await deps.ingest.queries.deleteProject({ projectId: input.projectId });
          return r.ok ? ok({ outcome: 'deleted' }) : r;
        },
      ),

    async openExternal(input) {
      const url = normalizeExternalUrl(input.url);
      if (url === null) {
        return {
          ok: false,
          error: problem('VALIDATION_FAILED', {
            errors: [{ path: 'url', code: 'URL_NOT_ALLOWED', message: 'valor não permitido' }],
          }),
        };
      }
      // SR-081: fail closed. No list injected = the product's own default; an explicit empty list denies everything.
      if (!isExternalUrlAllowed(url, deps.externalHostAllowlist ?? DEFAULT_EXTERNAL_HOSTS)) {
        return {
          ok: false,
          error: problem('VALIDATION_FAILED', {
            detail: 'Este endereço não está na lista de sites permitidos; copie o link.',
            errors: [{ path: 'url', code: 'HOST_NOT_ALLOWED', message: 'valor não permitido' }],
          }),
        };
      }
      const answer = await ctx.confirm(openExternalText({ url, host: new URL(url).hostname }));
      if (answer === 'busy') return fail('OPERATION_IN_PROGRESS');
      if (answer === 'cancelled') return ok(cancelled);
      try {
        await deps.electron.shell.openExternal(url);
      } catch {
        ctx.count('open_external_failed');
        return fail('INTERNAL_ERROR', 'Não foi possível abrir o navegador.');
      }
      return ok({ outcome: 'opened' });
    },
  };
}
