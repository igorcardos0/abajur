// Settings methods of the fixture adapter (RF-19, RF-20): hooks, API key, sound, project history. Nothing real is touched:
// the hooks are a state machine, the API key lives in memory and is never returned (SR-100).
import { connectionState } from './connection';
import { buildUserActionEvent, type UserActionSpec } from './event-factory';
import { fail, ok } from './problems';
import type { HandlerGroup, HookIssue, Runtime, SoundSettings } from './runtime';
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

const DEFAULT_VOLUME = 0.7;

/** v1.2 (L-04): the three buses of docs/design/sons.md §2, all enabled at the general volume. */
export function defaultSound(): SoundSettings {
  const bus = { enabled: true, volume: DEFAULT_VOLUME };
  return { muted: false, volume: DEFAULT_VOLUME, buses: { ui: bus, cena: bus, ambiente: bus } };
}

function copySound(sound: SoundSettings): SoundSettings {
  return {
    muted: sound.muted,
    volume: sound.volume,
    ...(sound.buses === undefined
      ? {}
      : {
          buses: {
            ui: { ...sound.buses.ui },
            cena: { ...sound.buses.cena },
            ambiente: { ...sound.buses.ambiente },
          },
        }),
  };
}

/**
 * v1.2 (L-05): name of the backup the main writes before touching `settings.json` (only the name, never the path). The
 * time comes from the adapter clock, so tests get a stable name.
 */
function backupName(nowMs: number): string {
  const stamp = new Date(nowMs).toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  return `settings-${stamp}.json`;
}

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
    rt.bus.emit('onConnectionState', connectionState(rt));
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
      // Also the repair of a `broken`/`outdated` installation (L-05: same method).
      const backupCreated = store.hooks.state !== 'not_installed';
      store.hooks = initialHooks('installed');
      emitConnection();
      recordAnywhere({
        action: 'install_hooks',
        outcome: 'applied',
        confirmation: 'native_dialog',
      });
      return ok({
        outcome: 'installed' as const,
        backupCreated,
        backupFileName: backupCreated ? backupName(rt.clock.now()) : null,
      });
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
      return ok({
        outcome: 'uninstalled' as const,
        backupCreated,
        backupFileName: backupCreated ? backupName(rt.clock.now()) : null,
      });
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
      return Promise.resolve(ok(copySound(store.sound)));
    },

    setSoundSettings(input) {
      // An input without `buses` (a screen that only edits mute and volume) keeps the buses already saved.
      store.sound = copySound({
        muted: input.muted,
        volume: input.volume,
        ...(input.buses === undefined
          ? store.sound.buses === undefined
            ? {}
            : { buses: store.sound.buses }
          : { buses: input.buses }),
      });
      return Promise.resolve(ok(copySound(store.sound)));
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
