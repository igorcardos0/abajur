// Small helpers shared by the scenario CLIs (output, arguments, number options).

export function log(line = ''): void {
  process.stdout.write(`${line}\n`);
}

export function logError(line: string): void {
  process.stderr.write(`${line}\n`);
}

/** Arguments of the CLI; a leading `--` (added by `pnpm run script -- args`) is dropped. */
export function cliArgs(argv: readonly string[] = process.argv): string[] {
  const args = argv.slice(2);
  return args[0] === '--' ? args.slice(1) : args;
}

/** The command line to repeat a run: `<base> <arguments>`. */
export function commandLine(base: string, argv: readonly string[] = process.argv): string {
  return [base, ...cliArgs(argv)].join(' ').trim();
}

export interface NumberRule {
  /** Smallest accepted value (default: any). */
  readonly min?: number;
  readonly max?: number;
  readonly integer?: boolean;
}

/** `--name <raw>` as a number inside the rule, or `fallback` when the option is absent. */
export function numberOption(
  name: string,
  raw: string | undefined,
  fallback: number,
  rule: NumberRule = {},
): number {
  if (raw === undefined) return fallback;
  const value = Number(raw);
  const bounds: string[] = [];
  if (rule.integer === true) bounds.push('an integer');
  if (rule.min !== undefined) bounds.push(`>= ${String(rule.min)}`);
  if (rule.max !== undefined) bounds.push(`<= ${String(rule.max)}`);
  const message = `--${name} must be ${bounds.length === 0 ? 'a number' : bounds.join(' and ')}`;
  if (raw.trim() === '' || !Number.isFinite(value)) throw new Error(message);
  if (rule.integer === true && !Number.isInteger(value)) throw new Error(message);
  if (rule.min !== undefined && value < rule.min) throw new Error(message);
  if (rule.max !== undefined && value > rule.max) throw new Error(message);
  return value;
}

/** Prints the message of an error (and its cause) and returns exit code 2: "could not measure". */
export function reportFailure(command: string, error: unknown): 2 {
  logError(`${command}: ${error instanceof Error ? error.message : String(error)}`);
  if (error instanceof Error && error.cause instanceof Error) {
    logError(`  cause: ${error.cause.message}`);
  }
  return 2;
}

export const fixed = (value: number, digits = 1): string => value.toFixed(digits);

export async function pause(ms: number): Promise<void> {
  if (ms > 0) await new Promise<void>((resolve) => setTimeout(resolve, ms));
}
