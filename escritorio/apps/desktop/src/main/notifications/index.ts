// Public entry of the notifier (O2-BE-03c.3). See notifier.ts, templates.ts and ports.ts.
export {
  DEFAULT_LIMITS,
  createNotifier,
  type NotificationFactoryLike,
  type NotificationLike,
  type NotifierImpl,
  type NotifierLimits,
  type NotifierOptions,
  type SessionTrust,
} from './notifier.ts';
export {
  NO_PROJECT,
  TEMPLATE_KIND,
  agentDisplay,
  bodyOf,
  projectDisplayName,
  render,
  renderSummary,
  summaryBody,
  type AgentDisplay,
  type TemplateId,
} from './templates.ts';
export type * from './ports.ts';
