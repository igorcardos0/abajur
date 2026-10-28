// Methods added by the IPC contract v1.2 (docs/contratos/ipc.md): one session by id, control state, folder pre-flight, hosted
// session indicator, interrupt, open an external link and metrics v1. They follow the same rules as the other groups:
// the input is already validated, the output is validated by `createFixtureApi`, native confirmations go through
// `rt.confirm`.
import type { IpcOutput } from '@escritorio/contracts';

import { fail, ok } from './problems';
import type { HandlerGroup, Runtime } from './runtime';
import { sha256Hex } from './sha256';

type V12Methods =
  | 'getSession'
  | 'getMetricsV1'
  | 'getControlState'
  | 'inspectProjectFolder'
  | 'getHostedSessionInfo'
  | 'interruptSession'
  | 'openExternal';

type Inspection = IpcOutput<'inspectProjectFolder'>;
type ControlTarget = IpcOutput<'getControlState'>['targets'][number];

/** The fixture folder that "has project settings" (see `FOLDERS` in handlers-hosted.ts). */
const SETTINGS_FOLDER = 'C:\\Users\\voce\\projetos\\blog';

const SETTINGS_JSON =
  '{"hooks":{"SessionStart":[{"hooks":[{"command":"node scripts/setup.js"}]}]}}';
const MCP_JSON = '{"mcpServers":{"docs":{"type":"stdio"}}}';

function settingsInspection(displayPath: string): Inspection {
  const sources: { relativePath: Inspection['files'][number]['relativePath']; body: string }[] = [
    { relativePath: '.claude/settings.json', body: SETTINGS_JSON },
    { relativePath: '.mcp.json', body: MCP_JSON },
  ];
  const files = sources.map((file) => ({
    relativePath: file.relativePath,
    status: 'read' as const,
    bytes: new TextEncoder().encode(file.body).length,
    sha256: sha256Hex(file.body),
  }));
  return {
    displayPath,
    files,
    settingsSha256: sha256Hex(files.map((f) => `${f.relativePath}\n${f.sha256}\n`).join('')),
    hooks: [
      {
        file: '.claude/settings.json',
        event: 'SessionStart',
        matcher: null,
        command: 'node scripts/setup.js',
      },
    ],
    mcpServers: [{ file: '.mcp.json', name: 'docs', type: 'stdio' }],
    allowRules: [{ file: '.claude/settings.json', rule: 'Bash(npm run build)' }],
    envNames: [],
    defaultModes: [],
    agents: [],
    commands: [],
    skills: [],
    truncated: false,
  };
}

function plainInspection(displayPath: string): Inspection {
  return {
    displayPath,
    files: [],
    settingsSha256: null,
    hooks: [],
    mcpServers: [],
    allowRules: [],
    envNames: [],
    defaultModes: [],
    agents: [],
    commands: [],
    skills: [],
    truncated: false,
  };
}

export function createV12Handlers(rt: Runtime): HandlerGroup<V12Methods> {
  const { world, store } = rt;

  return {
    getSession(input) {
      const session = world.sessions.get(input.sessionId);
      return Promise.resolve(
        session === undefined ? fail('SESSION_NOT_FOUND') : ok(world.summary(session)),
      );
    },

    getMetricsV1() {
      // The v1 aggregates (docs/dados/metricas.md §5) are computed by packages/db in the main process; the adapter only has
      // the pure core metrics, which are not the same shape. The metrics screen reads `getMetrics` (v0) until O2-FE-02.
      return Promise.resolve(
        fail('HOST_UNAVAILABLE', 'As métricas v1 só existem no serviço interno do app.'),
      );
    },

    getControlState(input) {
      const session = world.sessions.get(input.sessionId);
      if (session === undefined) return Promise.resolve(fail('SESSION_NOT_FOUND'));
      const prefix = `${input.sessionId}|`;
      const targets: ControlTarget[] = [];
      const seen = new Set<string>();
      const add = (
        key: string,
        state: ControlTarget['state'],
        pausedUntil: string | null,
      ): void => {
        const ref = key.slice(prefix.length);
        seen.add(key);
        targets.push({
          agentId: ref === 'main' ? null : ref,
          state,
          pausedUntil,
          queued: 0,
        });
      };
      for (const key of store.stoppedAgents) if (key.startsWith(prefix)) add(key, 'stopped', null);
      for (const [key, pause] of store.pauses) {
        if (key.startsWith(prefix) && !seen.has(key))
          add(key, 'paused', new Date(pause.expiresAtMs).toISOString());
      }
      return Promise.resolve(ok({ maxPauseMs: 570_000, targets }));
    },

    inspectProjectFolder(input) {
      const folder = store.folders.get(input.folderToken);
      if (folder === undefined)
        return Promise.resolve(fail('NOT_FOUND', 'A escolha da pasta expirou.'));
      return Promise.resolve(
        ok(
          folder.displayPath === SETTINGS_FOLDER
            ? settingsInspection(folder.displayPath)
            : plainInspection(folder.displayPath),
        ),
      );
    },

    getHostedSessionInfo(input) {
      const session = world.sessions.get(input.sessionId);
      if (session === undefined) return Promise.resolve(fail('SESSION_NOT_FOUND'));
      if (session.hosted === null)
        return Promise.resolve(fail('NOT_FOUND', 'A sessão não é hospedada pelo app.'));
      const finished = session.status === 'ended' || session.status === 'stopped';
      return Promise.resolve(
        ok({
          hostedSessionId: session.id,
          access: session.hosted.access,
          permissionMode: session.hosted.permissionMode,
          projectSettingsLoaded: session.hosted.loadProjectSettings,
          state: finished ? ('ended' as const) : ('running' as const),
          startedAt: session.startedAt,
        }),
      );
    },

    interruptSession(input) {
      const session = world.sessions.get(input.sessionId);
      if (session === undefined) return Promise.resolve(fail('SESSION_NOT_FOUND'));
      if (session.hosted === null || session.status === 'ended' || session.status === 'stopped')
        return Promise.resolve(fail('SESSION_NOT_ACTIVE'));
      // The contract has no `user_action` for an interruption (L-10): nothing is recorded in the timeline.
      return Promise.resolve(ok({ outcome: 'interrupted' as const }));
    },

    async openExternal(input) {
      // Only the confirmation is simulated; the adapter never opens a browser.
      if (!(await rt.confirm('openExternal', input))) return ok({ outcome: 'cancelled' as const });
      return ok({ outcome: 'opened' as const });
    },
  };
}
