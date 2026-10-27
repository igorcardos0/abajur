import type { ShellCmd, ShellSpeed } from '../model.ts';

/** `under('apps/web/components', ['Hero.tsx', 'Menu.tsx'])` -> project-relative paths. */
export function under(dir: string, names: readonly string[]): string[] {
  return names.map((n) => `${dir}/${n}`);
}

export function sh(
  command: string,
  description: string,
  speed: ShellSpeed,
  stdout?: string,
  extra: Partial<Pick<ShellCmd, 'powershell' | 'fail' | 'permission'>> = {},
): ShellCmd {
  return { command, description, speed, ...(stdout === undefined ? {} : { stdout }), ...extra };
}

export function ps(command: string, description: string, stdout?: string): ShellCmd {
  return sh(command, description, 'quick', stdout, { powershell: true });
}

export const gitStatus = sh('git status --short', 'Arquivos alterados', 'quick', ' M package.json');
