// Collector of the stdout/stderr of the Electron main process (the `[security] blocked ...` lines, errors).
import type { ElectronApplication } from '@playwright/test';

export class MainLog {
  readonly #lines: string[] = [];

  /** Starts collecting; call right after `_electron.launch` so no line is lost. */
  attach(app: ElectronApplication): void {
    const collect = (chunk: Buffer | string): void => {
      const text = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
      this.#lines.push(...text.split(/\r?\n/).filter((line) => line.trim() !== ''));
    };
    app.process().stdout?.on('data', collect);
    app.process().stderr?.on('data', collect);
  }

  /** Every line collected so far (a copy). */
  get lines(): readonly string[] {
    return [...this.#lines];
  }

  /** Lines where the main process logged a blocked navigation, window, request or webview. */
  get blocked(): readonly string[] {
    return this.#lines.filter((line) => line.includes('[security] blocked'));
  }

  /**
   * `blocked` lines about one kind: `navigation` (also matches `frame navigation`: a main-frame navigation
   * is reported by `will-frame-navigate` first), `redirect`, `request`, `window.open`, `webview`.
   */
  blockedOf(kind: string): readonly string[] {
    return this.blocked.filter((line) => new RegExp(`blocked (?:frame )?${kind}:`).test(line));
  }

  /** The whole log as text, for attachments. */
  toString(): string {
    return this.#lines.join('\n');
  }
}
