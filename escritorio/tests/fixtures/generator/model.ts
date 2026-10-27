/**
 * Scenario description (data, not code): waves, tasks, who delegates to whom, files, commands, interventions.
 * The engine (engine.ts + programs.ts) expands it into a deterministic execution of the team.
 */

export type ShellSpeed = 'quick' | 'medium' | 'slow';

export interface ShellCmd {
  readonly command: string;
  readonly description: string;
  readonly speed: ShellSpeed;
  /** `PowerShell` tool instead of `Bash`. */
  readonly powershell?: boolean;
  /** Output kept in `tool_response.stdout` (already masked when it carries `[REDACTED:<tipo>]`). */
  readonly stdout?: string;
  /** Exit code != 0: the call ends in `PostToolUseFailure` with this text after `Exit code 1`. */
  readonly fail?: string;
  /** Needs approval: `PermissionRequest` + `Notification(permission_prompt)` before it runs. */
  readonly permission?: boolean;
}

export type Intervention =
  /** Message typed in the app; queued, then delivered by the control hook on the target's next PreToolUse. */
  | { readonly type: 'message'; readonly beforeCall: number; readonly text: string }
  /** Pause: the target's next PreToolUse is held for `holdMs`, then released by "resume". */
  | { readonly type: 'pause'; readonly beforeCall: number; readonly holdMs: number }
  /** Stop (native confirmation): the target's next PreToolUse is denied; the agent ends. */
  | { readonly type: 'stop'; readonly beforeCall: number };

export interface Report {
  readonly status:
    'CONCLUIDO' | 'CONCLUIDO_COM_RESSALVAS' | 'BLOQUEADO' | 'APROVADO' | 'APROVADO_COM_RESSALVAS';
  readonly summary: string;
}

export interface SubTask {
  readonly agent: string;
  readonly taskId: string;
  readonly title: string;
  /** Project-relative files read (contracts, existing code). */
  readonly reads: readonly string[];
  readonly writes: readonly string[];
  readonly edits: readonly string[];
  /** Glob/Grep searches (each one 1 call; pairs may run in parallel). */
  readonly searches: number;
  readonly verify: readonly ShellCmd[];
  /** Extra shell commands in the middle of the work (quick checks). */
  readonly shell?: readonly ShellCmd[];
  readonly webFetch?: readonly string[];
  /** A Read of a missing file (tool_error), as in the spike. */
  readonly missingRead?: string;
  /** Content returned by the Read of some of `reads` (already masked when it carries `[REDACTED:<tipo>]`). */
  readonly readContent?: Readonly<Record<string, string>>;
  readonly interventions?: readonly Intervention[];
  /**
   * Work cycles after the first draft (read -> edit -> targeted check), like a real sub iterating on its files.
   * Default: `Scenario.subCycles`.
   */
  readonly cycles?: number;
  /** Targeted check of each cycle (`<command> <file stem>`); absent = docs-only work (read -> edit -> grep). */
  readonly cycleCommand?: string;
  readonly report: Report;
}

export interface LeadTask {
  readonly lead: string;
  readonly taskId: string;
  readonly title: string;
  readonly type: 'IMPLEMENTACAO' | 'ESPECIFICACAO' | 'REVISAO' | 'CORRECAO';
  /** Sequential groups; the subs of a group run in parallel. */
  readonly groups: readonly (readonly SubTask[])[];
  readonly reads: readonly string[];
  readonly review: readonly ShellCmd[];
  /** The lead fixes a deliverable personally (PROTOCOLO §2/§4): edits outside docs/ + re-run. */
  readonly correction?: { readonly edits: readonly string[]; readonly verify: readonly ShellCmd[] };
  readonly interventions?: readonly Intervention[];
  readonly report: Report;
}

export interface Wave {
  /** Wave label used in task ids (`O1`, `O2`...). */
  readonly id: string;
  readonly title: string;
  readonly tasks: readonly LeadTask[];
}

export interface Question {
  readonly question: string;
  readonly header: string;
  readonly options: readonly string[];
  readonly answer: string;
}

export interface VisitorTask {
  readonly agentType: string;
  readonly description: string;
  readonly prompt: string;
  readonly background: boolean;
  readonly reads: readonly string[];
  readonly searches: number;
  readonly webFetch?: readonly string[];
  readonly result: string;
}

export interface Scenario {
  readonly name: string;
  readonly description: string;
  readonly defaultSeed: number;
  /** Fictitious project folder: `C:\Users\usuario\projetos\<project>`. */
  readonly project: string;
  /** Base clock (ISO UTC). */
  readonly start: string;
  readonly gitBranch: string;
  readonly redactVersion: string;
  readonly initialPrompt: string;
  readonly approvalPrompt: string;
  /** Visitor launched by the techlead before the questionnaire (Explore, general-purpose...). */
  readonly visitorsBeforePlan: readonly VisitorTask[];
  readonly questionnaire: readonly (readonly Question[])[];
  readonly planFiles: readonly string[];
  readonly waves: readonly Wave[];
  /** Default number of work cycles of each sub (see `SubTask.cycles`). */
  readonly subCycles: number;
  /** Auto-compaction of the main thread after this wave index (1-based). */
  readonly compactAfterWave?: number;
  readonly finalReport: string;
}
