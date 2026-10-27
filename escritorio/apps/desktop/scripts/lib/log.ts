// Output of the CLI scripts. They print progress by design, so they write to stdout directly (the shared
// ESLint preset only allows console.warn/console.error, which is right for application code).

export function log(message: string): void {
  process.stdout.write(`${message}\n`);
}
