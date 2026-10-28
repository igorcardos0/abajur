// Integration port of the Windows notifications (O2-BE-03c, RF-19, SR-087, SR-103). Written by lead-backend #6 as the
// seam between the fronts; implemented by `backend-async-integracoes` (notifications/**), fed by the runtime
// composition, and its output goes to the IPC push channels (`onNotification`, `onOpenSession`) of the IPC layer.
import type { NormalizedEvent, Unsubscribe } from '@escritorio/contracts';

export type NotificationKind = 'needs_you' | 'wave_done' | 'error' | 'delivered';

/** Payload of `onNotification` (contract `NotificationPayloadSchema`, v1.2 adds `subkind` and `systemSound`). */
export interface AppNotification {
  readonly notificationId: string;
  readonly kind: NotificationKind;
  readonly subkind?: string;
  readonly sessionId: string;
  /** Fixed templates of docs/design/ux/notificacoes.md, filled only with project name, agent display name and area. */
  readonly title: string;
  readonly body: string;
  /** The Windows toast played its own sound (the UI then stays silent). */
  readonly systemSound?: boolean;
  readonly createdAt: string;
}

export interface Notifier {
  /** Derives notifications from masked, freshly ingested events (needs you, wave done, error, delivered). */
  observe(events: readonly NormalizedEvent[]): void;
  /** Hosted-session interaction cards also notify (`needs_you`). */
  notifyInteraction(input: { sessionId: string; kind: 'permission' | 'question' | 'plan' }): void;
  /**
   * Window focused -> only `toast` (the UI shows an in-app toast); otherwise a Windows notification is shown and also
   * reported here. A click on the Windows notification focuses the window and emits `open` with the session id.
   */
  onNotification(listener: (notification: AppNotification) => void): Unsubscribe;
  onOpenSession(listener: (sessionId: string) => void): Unsubscribe;
  dispose(): void;
}
