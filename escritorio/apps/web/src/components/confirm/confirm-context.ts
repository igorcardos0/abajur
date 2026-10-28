// What the simulated Windows dialog needs to word itself (names of the project, session, agent; hooks and key state).
// The real dialog is built by the main process from the same facts; here they are read through the public API.
// Everything is best effort: a failed read falls back to a generic word, the dialog still opens (Cancel is the default).
import { resolveAgent, type EscritorioApi, type IpcOutput } from '@escritorio/contracts';

import { toSafeLabel } from '@/components/untrusted/sanitize';
import type { NativeConfirmationRequest } from '@/lib/ipc/native-confirm';

import { recallPickedFolder, type PickedFolderHint } from './folder-hint';

type SessionItem = IpcOutput<'listSessions'>['items'][number];

export interface ConfirmContext {
  readonly projectName: string | null;
  readonly sessionLabel: string | null;
  readonly hosted: boolean;
  readonly agentName: string | null;
  readonly hooksState: IpcOutput<'getHooksStatus'>['state'] | null;
  readonly apiKeyConfigured: boolean | null;
  readonly toolName: string | null;
  readonly sessionRule: string | null;
  readonly folder: PickedFolderHint | null;
  readonly sessionCount: number | null;
}

export const EMPTY_CONTEXT: ConfirmContext = {
  projectName: null,
  sessionLabel: null,
  hosted: false,
  agentName: null,
  hooksState: null,
  apiKeyConfigured: null,
  toolName: null,
  sessionRule: null,
  folder: null,
  sessionCount: null,
};

const MAX_SESSION_PAGES = 20;

/** A field of an unknown input object. */
export function inputValue(input: unknown, key: string): unknown {
  return typeof input === 'object' && input !== null ? Reflect.get(input, key) : undefined;
}

/** A string field of an unknown input object, or `null`. */
export function inputField(input: unknown, key: string): string | null {
  const value = inputValue(input, key);
  return typeof value === 'string' ? value : null;
}

async function findSession(api: EscritorioApi, sessionId: string): Promise<SessionItem | null> {
  let cursor: string | undefined;
  for (let page = 0; page < MAX_SESSION_PAGES; page += 1) {
    const result = await api.listSessions({
      limit: 200,
      ...(cursor === undefined ? {} : { cursor }),
    });
    if (!result.ok) return null;
    const found = result.data.items.find((s) => s.sessionId === sessionId);
    if (found) return found;
    if (result.data.nextCursor === null) return null;
    cursor = result.data.nextCursor;
  }
  return null;
}

async function projectOf(
  api: EscritorioApi,
  projectId: string,
): Promise<IpcOutput<'listProjects'>['items'][number] | null> {
  const result = await api.listProjects({ limit: 200 });
  if (!result.ok) return null;
  return result.data.items.find((p) => p.projectId === projectId) ?? null;
}

async function agentNameOf(
  api: EscritorioApi,
  sessionId: string,
  agentId: string | null,
): Promise<string | null> {
  if (agentId === null) return 'TechLead';
  const result = await api.getSessionTimeline({
    sessionId,
    agentId,
    kinds: ['agent_start'],
    limit: 1,
  });
  if (!result.ok) return null;
  const type = result.data.items[0]?.agent_type;
  if (type === undefined) return null;
  const resolved = resolveAgent(type);
  const technical = toSafeLabel(type, 60);
  return `${toSafeLabel(resolved.label, 40)} (${technical})`;
}

/** `Bash(pnpm add:*)`, or the bare tool name when the rule has no content. */
export function sessionRuleText(toolName: string, ruleContent: string | undefined): string {
  return ruleContent === undefined || ruleContent === '' ? toolName : `${toolName}(${ruleContent})`;
}

async function load(
  api: EscritorioApi,
  request: NativeConfirmationRequest,
): Promise<ConfirmContext> {
  const { method, input } = request;
  const sessionId = inputField(input, 'sessionId');
  let context: ConfirmContext = EMPTY_CONTEXT;

  if (sessionId !== null) {
    const session = await findSession(api, sessionId);
    if (session !== null) {
      const project = await projectOf(api, session.projectId);
      context = {
        ...context,
        projectName: project === null ? null : toSafeLabel(project.name, 60),
        sessionLabel: toSafeLabel(session.title ?? '', 60) || null,
        hosted: session.origin === 'hosted',
      };
    }
  }

  switch (method) {
    case 'stopAgent': {
      const agentId = inputField(input, 'agentId');
      const name = sessionId === null ? null : await agentNameOf(api, sessionId, agentId);
      return { ...context, agentName: name };
    }
    case 'answerPermission': {
      const requestId = inputField(input, 'requestId');
      if (sessionId === null || requestId === null) return context;
      const pending = await api.listPendingInteractions({ sessionId });
      const item = pending.ok
        ? pending.data.items.find((p) => p.requestId === requestId)
        : undefined;
      if (item === undefined) return context;
      const rule = item.sessionRule;
      return {
        ...context,
        toolName: toSafeLabel(item.toolName, 60),
        sessionRule:
          rule === undefined
            ? toSafeLabel(item.toolName, 60)
            : toSafeLabel(sessionRuleText(rule.toolName, rule.ruleContent), 120),
      };
    }
    case 'installHooks': {
      const status = await api.getHooksStatus();
      return { ...context, hooksState: status.ok ? status.data.state : null };
    }
    case 'setApiKey': {
      const status = await api.getApiKeyStatus();
      return { ...context, apiKeyConfigured: status.ok ? status.data.configured : null };
    }
    case 'createHostedSession': {
      const token = inputField(input, 'folderToken');
      return { ...context, folder: token === null ? null : recallPickedFolder(token) };
    }
    case 'deleteProject': {
      const projectId = inputField(input, 'projectId');
      const project = projectId === null ? null : await projectOf(api, projectId);
      return {
        ...context,
        projectName: project === null ? null : toSafeLabel(project.name, 60),
        sessionCount: project?.sessionCount ?? null,
      };
    }
    default:
      return context;
  }
}

/** Reads what the dialog of `request` needs. Never throws. */
export async function loadConfirmContext(
  api: EscritorioApi,
  request: NativeConfirmationRequest,
): Promise<ConfirmContext> {
  try {
    return await load(api, request);
  } catch {
    return EMPTY_CONTEXT;
  }
}
