// Options, scenarios and the extra handle of the fixture adapter (`createFixtureApi`). See apps/web/docs/dados.md.
import type {
  EscritorioApi,
  HostedPermissionMode,
  InvokeMethodName,
  ProblemCode,
} from '@escritorio/contracts';

import type { FixtureClock } from './clock';
import type { FixtureSource } from './source';

/** Live playback speed: `1` = real time, `30` = 30x, `'instant'` = every event is already there. */
export type FixtureSpeed = number | 'instant';

/** What the next click on "Escolher pasta" gives: a good folder, one with project settings, a Desktop root, a forbidden one, or a cancel. */
export type FolderPick = 'loja' | 'settings' | 'root' | 'forbidden' | 'cancel';

export type HooksScenario = 'installed' | 'not_installed' | 'outdated' | 'broken';

/** Makes a method fail on purpose, so a screen can show its error state. */
export interface FailSpec {
  readonly code: ProblemCode;
  /** Calls that succeed before the failures start. Default 0. */
  readonly after?: number;
  /** How many calls fail. Default: all of them. */
  readonly times?: number;
  /** Text of the problem (must not contain paths). */
  readonly detail?: string;
}

/** Variations of the demo world, so each screen can exercise its states (docs/design/ux/README.md "estados globais"). */
export interface FixtureScenario {
  /** `catching_up` = the app is reading old events ("Atualizando..."); `stopped` = ingestion off. Default `live`. */
  readonly connection?: 'live' | 'catching_up' | 'stopped';
  /** `down` = the control server is off (G2): control methods answer HOST_UNAVAILABLE. Default `up`. */
  readonly controlServer?: 'up' | 'down';
  /** State of the Claude Code hooks. Default `installed`. */
  readonly hooks?: HooksScenario;
  /** `empty`: no project and no session at all. Default `demo`. */
  readonly list?: 'demo' | 'empty';
  /** Adds an external session that has no events (`getSessionTimeline` is an empty page, metrics are unavailable). */
  readonly emptySession?: boolean;
  /** Methods that fail. `'*'` applies to every invoke method that has no entry of its own. */
  readonly failMethod?: Partial<Record<InvokeMethodName | '*', FailSpec>>;
  /** Delay before each invoke answers (ms): one number for all, or per method. */
  readonly latencyMs?: number | Partial<Record<InvokeMethodName, number>>;
  /** `false`: the app window is not focused, so approvals fail with WINDOW_NOT_FOCUSED. Default true. */
  readonly windowFocused?: boolean;
  /** The API key already saved. Default false. */
  readonly apiKeyConfigured?: boolean;
  /** Messages end in `unconfirmed` or `failed` (reason `agent_ended`) instead of `delivered`. Default `delivered`. */
  readonly messageOutcome?: 'delivered' | 'unconfirmed' | 'failed';
  /** Starts a hosted session already running (script in progress), so the Console can be opened without Novo projeto. */
  readonly hostedSession?: 'none' | 'running';
  /** Mode of that preloaded hosted session. Default `default`. */
  readonly hostedMode?: HostedPermissionMode;
  /** Sequence of the folder picker answers, repeating. Default loja, settings, root, forbidden, cancel. */
  readonly folderPicks?: readonly FolderPick[];
  /** `createHostedSession` answers `sessionId: null` and the session appears after this many ms (system/init lag). Default 0. */
  readonly hostedSessionIdLag?: number;
  /** v1.2 (L-03): spool lines still unread while `connection` is `catching_up` (`ConnectionState.pendingEvents`). Default 1840. */
  readonly pendingEvents?: number;
  /** v1.2 (L-14): `eol` = the embedded Electron lost upstream security support (strip G7). Default `supported`. */
  readonly electronSupport?: 'supported' | 'eol';
  /** `down` = the link to the app is broken from the start (see `FixtureHandle.setLink`). Default `up`. */
  readonly link?: 'up' | 'down';
}

export interface FixtureApiOptions {
  /** Where the JSONL comes from. Default: `fetch` of `/fixtures` (own origin). */
  readonly source?: FixtureSource;
  /** Time source (tests inject `createManualClock()`). */
  readonly clock?: FixtureClock;
  /** Speed of the live session. Default 30. In dev the URL `?fixtureSpeed=` overrides it. */
  readonly speed?: FixtureSpeed;
  /** Fixture that plays as the live session. `null` = none. Default `produto-medio`. */
  readonly liveFixture?: string | null;
  /** Events already shown when the live session starts. Default 150. */
  readonly liveStartEvents?: number;
  /** Fixture presented as "needs you" (status `waiting_user`). `null` = none. Default `com-erro-e-correcao`. */
  readonly waitingFixture?: string | null;
  readonly scenario?: FixtureScenario;
  /** Seed of the generated ids. Default 1. */
  readonly seed?: number;
  /** Pause between steps of the hosted-session script (ms). Default 1500. */
  readonly hostedStepDelayMs?: number;
  /** A replay snapshot every N events. Default 1000. */
  readonly snapshotEvery?: number;
  /** Validates every answer with the contract output schema. Default true: a contract bug must show up here. */
  readonly validateOutput?: boolean;
  /** Minimum age of an approval card (SR-077 `CARD_TOO_RECENT`), ms. Default 700; 0 turns the check off. */
  readonly cardMinAgeMs?: number;
}

/** What the screens and tests can do beyond the contract. Never present on the real preload. */
export interface FixtureHandle {
  readonly speed: FixtureSpeed;
  readonly scenario: FixtureScenario;
  /** Resolves when the manifest and the live/waiting fixtures are parsed. */
  ready(): Promise<void>;
  /** Pretends the user clicked a Windows notification. */
  simulateOpenSession(sessionId: string): void;
  /**
   * Changes the connection state and emits `onConnectionState`. `pendingEvents` only shows while `ingest` is
   * `catching_up` (it is 0 otherwise, as in the main).
   */
  setConnection(
    next: Partial<{
      ingest: 'live' | 'catching_up' | 'stopped';
      controlServer: 'up' | 'down';
      pendingEvents: number;
      electronSupport: 'supported' | 'eol';
    }>,
  ): void;
  /**
   * Breaks (`down`) or repairs (`up`) the simulated link between the window and the app: while down, every invoke answers
   * `INTERNAL_ERROR`, which is what the real preload gives when the main stops answering. `useIpcLink()` checks at once:
   * `reconnecting` right away, `unavailable` after ~15 s, `connected` again after `setLink('up')`. Pushes keep flowing
   * (simplification: the scene does not lose events).
   */
  setLink(next: 'up' | 'down'): void;
  /** The simulated link now. */
  readonly link: 'up' | 'down';
  /** Called when `setLink` changes the link (the link monitor of src/lib/ipc listens, to check without waiting). */
  onLinkChange(listener: () => void): () => void;
  /** Stops timers; the API keeps answering but nothing moves any more. */
  dispose(): void;
}

export type FixtureApi = EscritorioApi & { readonly fixture: FixtureHandle };

export const FIXTURE_REDACT_VERSION = '0.0.0-fixture+000000000000';

/** Names shown for the three fixture projects (the project folders are `cafe-aurora`, `bistro-pedidos`, `agenda-patas`). */
export const FIXTURE_PROJECT_NAMES: Readonly<Record<string, string>> = {
  'landing-pequena': 'Café Aurora',
  'produto-medio': 'Bistrô Ponto',
  'com-erro-e-correcao': 'Clínica Patas',
};
