// Settings methods of the fixture adapter (RF-19, RF-20): hooks, API key, sound, project history. Nothing real is touched:
// the hooks are a state machine, the API key lives in memory and is never returned (SR-100).
import { buildUserActionEvent, type UserActionSpec } from './event-factory';
import { fail, ok } from './problems';
import type { HandlerGroup, HookIssue, Runtime } from './runtime';
import type { HooksScenario } from './types';
import type { SessionRecord } from './world';

type SettingsMethods =
  | 'getHooksStatus'
  | 'installHooks'
  | 'uninstallHooks'
  | 'getApiKeyStatus'
  | 'setApiKey'
  | 'removeApiKey'
  | 'getSoundSettings'
  | 'setSoundSettings'
  | 'deleteProject';

export const HOOKS_VERSION = '1.0.0';

/** The status each scenario starts from. */
export function initialHooks(state: HooksScenario): {
  state: HooksScenario;
  version: string | null;
  issues: HookIssue[];
} {
  switch (state) {
    case 'installed':
      return { state, version: HOOKS_VERSION, issues: [] };
    case 'not_installed':
      return { state, version: null, issues: [] };
    case 'outdated':
      return { state, version: '0.9.0', issues: [] };
    case 'broken':
      return {
        state,
        version: HOOKS_VERSION,
        issues: ['executable_hash_mismatch', 'disable_all_hooks'],
      };
  }
}

export function createSettingsHandlers(rt: Runtime): HandlerGroup<SettingsMethods> {
  const { store, world, registry } = rt;

  function emitConnection(): void {
    const last = [...world.sessions.values()]
      .map((s) => s.timeline.at(-1)?.ts ?? null)
      .filter((ts): ts is string => ts !== null)
      .sort()
      .at(-1);
    rt.bus.emit('onConnectionState', {
      ingest: store.ingest,
      controlServer: store.controlServer,
      hooks: store.hooks.state,
      lastEventAt: last ?? null,
    });
  }

  function recordAnywhere(spec: UserActionSpec): void {
    // These actions belong to no session; the audit trail keeps them on the most recent one when there is one.
    const session: SessionRecord | undefined = [...world.sessions.values()]
      .filter((s) => s.status !== 'ended' && s.status !== 'stopped')
      .at(-1);
    if (session !== undefined)
      world.append(session, [buildUserActionEvent(rt.eventContext, session, spec)]);
  }

  return {
    getHooksStatus() {
      return Promise.resolve(
        ok({
          state: store.hooks.state,
          version: store.hooks.version,
          issues: [...store.hooks.issues],
        }),
      );
    },

    async installHooks() {
      if (!(await rt.confirm('installHooks', {}))) return ok({ outcome: 'cancelled' as const });
      const backupCreated = store.hooks.state !== 'not_installed';
      store.hooks = initialHooks('installed');
      emitConnection();
      recordAnywhere({
        action: 'install_hooks',
        outcome: 'applied',
        confirmation: 'native_dialog',
      });
      return ok({ outcome: 'installed' as const, backupCreated });
    },

    async uninstallHooks() {
      if (!(await rt.confirm('uninstallHooks', {}))) return ok({ outcome: 'cancelled' as const });
      const backupCreated = store.hooks.state !== 'not_installed';
      store.hooks = initialHooks('not_installed');
      emitConnection();
      recordAnywhere({
        action: 'uninstall_hooks',
        outcome: 'applied',
        confirmation: 'native_dialog',
      });
      return ok({ outcome: 'uninstalled' as const, backupCreated });
    },

    getApiKeyStatus() {
      return Promise.resolve(ok({ configured: store.apiKey !== null }));
    },

    async setApiKey(input) {
      // The dialog never shows the key; only the input method name goes to the host.
      if (!(await rt.confirm('setApiKey', {}))) return ok({ outcome: 'cancelled' as const });
      store.apiKey = input.apiKey;
      recordAnywhere({ action: 'set_api_key', outcome: 'applied', confirmation: 'native_dialog' });
      return ok({ outcome: 'saved' as const, configured: true as const });
    },

    async removeApiKey() {
      if (!(await rt.confirm('removeApiKey', {}))) return ok({ outcome: 'cancelled' as const });
      store.apiKey = null;
      const sessionsUsingPreviousKey = [...world.sessions.values()].filter(
        (s) => s.hosted?.access === 'api-key' && s.status !== 'ended' && s.status !== 'stopped',
      ).length;
      recordAnywhere({
        action: 'remove_api_key',
        outcome: 'applied',
        confirmation: 'native_dialog',
      });
      return ok({
        outcome: 'removed' as const,
        configured: false as const,
        sessionsUsingPreviousKey,
      });
    },

    getSoundSettings() {
      return Promise.resolve(ok({ ...store.sound }));
    },

    setSoundSettings(input) {
      store.sound = { muted: input.muted, volume: input.volume };
      return Promise.resolve(ok({ ...store.sound }));
    },

    async deleteProject(input) {
      const project = world.projects.get(input.projectId);
      if (project === undefined) return fail('NOT_FOUND');
      const own = world.sessionsOfProject(project.id);
      if (
        own.some((s) => s.status === 'active' || s.status === 'waiting_user' || s.status === 'idle')
      ) {
        return fail('CONFLICT', 'Pare as sessões ativas antes de apagar o histórico.');
      }
      if (!(await rt.confirm('deleteProject', input))) return ok({ outcome: 'cancelled' as const });
      for (const s of own) registry.closeSession(s.id);
      world.removeProject(project.id);
      return ok({ outcome: 'deleted' as const });
    },
  };
}
