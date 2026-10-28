// Settings handlers: hooks (status/install/uninstall), API key (status/set/remove), sound settings, project deletion
// and opening external links. Every destructive or privileged action runs only after the native confirmation.
//
// SR-100: the value of `setApiKey` exists only inside its handler until `apiKey.set`; it is never logged, never put in
// a problem, an output or `errors[]` (the dispatcher builds field errors without values). As a last guard, a result
// that would carry the key is replaced by a bare INTERNAL_ERROR.
import path from 'node:path';

import { normalizeExternalUrl, problem, type Result } from '@escritorio/contracts';

import type { HooksState } from '../hooks-config/ports.ts';
import type { IpcContext } from './context.ts';
import { fail, ok } from './errors.ts';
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

function hostAllowed(host: string, allowlist: readonly string[]): boolean {
  if (allowlist.length === 0) return true;
  const h = host.toLowerCase();
  return allowlist.some((entry) => {
    const a = entry.toLowerCase();
    return h === a || h.endsWith(`.${a}`);
  });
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
      return ok({ state: r.data.state, version: r.data.version, issues: [...r.data.issues] });
    },

    async installHooks() {
      const status = await deps.hooks.status();
      if (!status.ok) return status;
      const preview = await deps.hooks.preview('install');
      if (!preview.ok) return preview;
      const answer = await ctx.confirm(
        c5Install({
          action: INSTALL_ACTION[status.data.state],
          settingsPath: preview.data.settingsPath,
          added: preview.data.added,
          removed: preview.data.removed,
        }),
      );
      if (answer === 'busy') return fail('OPERATION_IN_PROGRESS');
      if (answer === 'cancelled') return ok(cancelled);
      const r = await deps.hooks.install();
      await ctx.refreshHooks();
      if (!r.ok) return r;
      return ok({
        outcome: 'installed',
        backupCreated: r.data.backupCreated,
        backupFileName: fileNameOnly(r.data.backupFileName),
      });
    },

    async uninstallHooks() {
      const preview = await deps.hooks.preview('uninstall');
      if (!preview.ok) return preview;
      const answer = await ctx.confirm(
        c6Uninstall({ settingsPath: preview.data.settingsPath, removed: preview.data.removed }),
      );
      if (answer === 'busy') return fail('OPERATION_IN_PROGRESS');
      if (answer === 'cancelled') return ok(cancelled);
      const r = await deps.hooks.uninstall();
      await ctx.refreshHooks();
      if (!r.ok) return r;
      return ok({
        outcome: 'uninstalled',
        backupCreated: r.data.backupCreated,
        backupFileName: fileNameOnly(r.data.backupFileName),
      });
    },

    async getApiKeyStatus() {
      const r = await deps.apiKey.status();
      return r.ok ? ok({ configured: r.data.configured }) : r;
    },

    async setApiKey(input) {
      const before = await deps.apiKey.status();
      if (!before.ok) return before;
      const answer = await ctx.confirm(c10c11SetKey({ replacing: before.data.configured }));
      if (answer === 'busy') return fail('OPERATION_IN_PROGRESS');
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
    },

    async removeApiKey() {
      const answer = await ctx.confirm(c12RemoveKey());
      if (answer === 'busy') return fail('OPERATION_IN_PROGRESS');
      if (answer === 'cancelled') return ok(cancelled);
      const r = await deps.apiKey.remove();
      if (!r.ok) return r;
      return ok({
        outcome: 'removed',
        configured: false,
        sessionsUsingPreviousKey: runningOnApiKey(),
      });
    },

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

    async deleteProject(input) {
      const info = await deps.ingest.queries.getProjectDeletionInfo({ projectId: input.projectId });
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
      if (answer === 'cancelled') return ok(cancelled);
      const r = await deps.ingest.queries.deleteProject({ projectId: input.projectId });
      return r.ok ? ok({ outcome: 'deleted' }) : r;
    },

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
      const host = new URL(url).hostname;
      if (!hostAllowed(host, deps.externalHostAllowlist ?? [])) {
        return {
          ok: false,
          error: problem('VALIDATION_FAILED', {
            detail: 'Este endereço não está na lista de sites permitidos; copie o link.',
            errors: [{ path: 'url', code: 'HOST_NOT_ALLOWED', message: 'valor não permitido' }],
          }),
        };
      }
      const answer = await ctx.confirm(openExternalText({ url, host }));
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
