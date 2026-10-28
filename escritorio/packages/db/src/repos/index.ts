export { RepoError } from './errors.ts';
export type { RepoErrorCode } from './errors.ts';
export type { Instant } from './cursor.ts';
export type {
  AgentSummary,
  Page,
  ProjectSummary,
  ReplaySnapshot,
  SessionOrigin,
  SessionStatus,
  SessionSummary,
  SnapshotInfo,
  UserActionRecord,
} from './types.ts';

export { getProject, listProjects } from './projects.ts';
export type { ListProjectsOptions } from './projects.ts';

export {
  getSession,
  listAgents,
  listSessions,
  registerSession,
  setSessionLiveState,
} from './sessions.ts';
export type {
  ListSessionsOptions,
  LiveStateChange,
  RegisterSessionInput,
  RegisteredSession,
} from './sessions.ts';

export { countEvents, iterateTimeline, readTimelinePage } from './timeline.ts';
export type { IterateTimelineOptions, TimelineFilter, TimelinePageOptions } from './timeline.ts';

export {
  deleteSnapshots,
  getSnapshotAtOrBefore,
  listSnapshots,
  readEventsAfter,
  saveSnapshot,
  snapshotIndex,
} from './snapshots.ts';
export type {
  DeleteSnapshotsOptions,
  EventsAfter,
  ListSnapshotsOptions,
  ReadEventsAfterOptions,
  SaveSnapshotInput,
} from './snapshots.ts';

export { loadReplay } from './replay.ts';
export type { LoadReplayOptions, ReplayLoad } from './replay.ts';

export { listUserActions } from './user-actions.ts';
export type { ListUserActionsOptions } from './user-actions.ts';

export { databaseFileBytes, deleteProject, truncateWal } from './delete-project.ts';
export type {
  DeleteProgress,
  DeleteProjectOptions,
  DeleteStats,
  VacuumMode,
} from './delete-project.ts';
