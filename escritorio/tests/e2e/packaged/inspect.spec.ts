/* eslint-disable no-empty-pattern -- Playwright requires a destructuring pattern as the first argument of a test without fixtures */
// SR-086 / SR-134 / SR-164 (E2E no app EMPACOTADO), EL-13 e EL-14; threat model v1.2.
//
//   - cada switch de depuração (`--inspect-brk`, `--inspect-brk-node`, `--inspect`, `--inspect-wait`, `--remote-debugging-port`,
//     `--remote-debugging-pipe`) e os que enfraquecem o Chromium (`--js-flags`, `--no-sandbox`, `--disable-web-security`):
//     o processo sai com código 1 em até 3 s e a porta 9229 não aceita conexão (nem durante, nem depois). SEC-053: as opções
//     `--inspect*` do Node são tratadas ANTES do script do main, então só o fuse `enableNodeCliInspectArguments:false` as fecha;
//     este teste prova o fuse pelo efeito (o inspector não abre), e o teste dos fuses o prova pelo valor gravado no exe;
//   - os 9 fuses de SR-134 batem com a lista (`electron-fuses read`);
//   - `ELECTRON_RUN_AS_NODE=1 Abajur.exe -e "console.log(...)"` não imprime nada (o exe não vira um interpretador).
//
// App alvo: o sabor `release` (`apps/desktop/release/release/win-unpacked/Abajur.exe`) ou E2E_PACKAGED_EXE. O sabor de teste
// (`Abajur Teste.exe`) tem o fuse do inspector LIGADO de propósito (GT-18) e é recusado. Sem o exe, os testes PULAM com
// "NAO_DISPONIVEL"; nada é construído nem baixado. Cada execução usa o sandbox de pastas do teste (LOCALAPPDATA, APPDATA,
// USERPROFILE...), nunca o perfil real, e o processo é encerrado com a árvore inteira ao fim.
import { spawn, spawnSync } from 'node:child_process';

import { test, expect } from '@playwright/test';

import {
  findPackagedExe,
  fuseViolations,
  parseFuses,
  portAccepts,
  REFUSED_SWITCHES,
} from '../helpers/packaged.ts';
import { REPO_ROOT } from '../helpers/paths.ts';
import { assertSandboxEnv, createSandbox, removeSandbox, sandboxEnv } from '../helpers/sandbox.ts';

const BUDGET_MS = 3_000;
const KILL_AFTER_MS = 20_000;
const lookup = findPackagedExe(REPO_ROOT);

/** The sandboxed environment of the packaged app: nothing of the user's profile, no node-mode, no credentials. */
function packagedEnv(
  root: ReturnType<typeof createSandbox>,
  extra: Record<string, string> = {},
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value;
  }
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.ESCRITORIO_RENDERER_URL;
  for (const key of Object.keys(env)) {
    if (key.startsWith('ANTHROPIC_') || key.startsWith('CLAUDE_CODE_'))
      Reflect.deleteProperty(env, key);
  }
  const full = { ...env, ...sandboxEnv(root), ...extra };
  assertSandboxEnv(full, root.root);
  return full;
}

function killTree(pid: number | undefined): void {
  if (pid !== undefined)
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true });
}

interface Run {
  readonly code: number | null;
  readonly elapsedMs: number;
  readonly portOpened: boolean;
  readonly killed: boolean;
  readonly stdout: string;
}

/** Starts the exe, probes the debugging port while it lives, and resolves when it exits (or is killed after 20 s). */
async function runPackaged(
  exe: string,
  args: readonly string[],
  env: Record<string, string>,
  port: number | null,
): Promise<Run> {
  const started = Date.now();
  const child = spawn(exe, [...args], {
    env,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  child.stdout.on('data', (chunk: Buffer) => {
    stdout += chunk.toString('utf8');
  });
  const state = { exited: false };
  let code: number | null = null;
  const exit = new Promise<void>((resolve) => {
    child.once('close', (value) => {
      state.exited = true;
      code = value;
      resolve();
    });
    child.once('error', () => {
      state.exited = true;
      resolve();
    });
  });
  let portOpened = false;
  let killed = false;
  const watcher = (async (): Promise<void> => {
    while (!state.exited) {
      if (port !== null && (await portAccepts(port))) portOpened = true;
      if (Date.now() - started > KILL_AFTER_MS) {
        killed = true;
        killTree(child.pid);
      }
    }
  })();
  await exit;
  await watcher;
  return { code, elapsedMs: Date.now() - started, portOpened, killed, stdout };
}

test.describe('app empacotado: switches de depuração, fuses e modo Node (SR-086, SR-134)', () => {
  test.skip(lookup.exe === null, `NAO_DISPONIVEL: ${lookup.reason ?? ''}`);
  const exe = lookup.exe ?? '';

  test.beforeEach(async () => {
    // Se algo já escuta em 9229 o teste não distingue o app do outro programa: não é o app que está sendo medido.
    test.skip(
      await portAccepts(9229),
      'NAO_DISPONIVEL: a porta 9229 já está em uso por outro programa; libere-a e rode de novo.',
    );
  });

  for (const { arg, port } of REFUSED_SWITCHES) {
    test(`SR-086 - ${arg}: saída com código 1 em até ${String(BUDGET_MS / 1000)} s e nenhuma porta de depuração aberta`, async ({}, testInfo) => {
      const sandbox = createSandbox();
      try {
        const run = await runPackaged(exe, [arg], packagedEnv(sandbox), port);
        await testInfo.attach('resultado.json', {
          body: JSON.stringify({ arg, ...run, stdout: undefined }, null, 2),
          contentType: 'application/json',
        });
        // "Não confirmado" do threat model (EL-13): se a porta abriu por instantes, o resultado registra, mesmo que o app tenha saído.
        testInfo.annotations.push({
          type: 'porta-abriu-por-instantes',
          description: String(run.portOpened),
        });
        expect(
          run.killed,
          'o app não saiu sozinho em 20 s (parado no primeiro statement? o fuse do inspector está ligado?)',
        ).toBe(false);
        expect(run.code, 'código de saída').toBe(1);
        expect.soft(run.elapsedMs, 'tempo até sair').toBeLessThanOrEqual(BUDGET_MS);
        if (port !== null) {
          expect(
            run.portOpened,
            `a porta ${String(port)} aceitou conexão enquanto o app vivia`,
          ).toBe(false);
          await expect
            .poll(() => portAccepts(port), { timeout: 3_000, intervals: [250] })
            .toBe(false);
        }
      } finally {
        await removeSandbox(sandbox).catch(() => false);
      }
    });
  }

  test('SR-134 - os 9 fuses gravados no executável batem com a lista (electron-fuses read)', async ({}, testInfo) => {
    const result = spawnSync(
      'pnpm',
      ['--filter', '@escritorio/desktop', 'exec', 'electron-fuses', 'read', '--app', exe],
      { cwd: REPO_ROOT, encoding: 'utf8', shell: true, windowsHide: true, timeout: 60_000 },
    );
    const output = `${result.stdout}\n${result.stderr}`;
    await testInfo.attach('fuses.txt', { body: output, contentType: 'text/plain' });
    expect(result.status, 'electron-fuses read terminou com sucesso').toBe(0);
    const fuses = parseFuses(output);
    expect(Object.keys(fuses).length, 'fuses lidos').toBeGreaterThanOrEqual(9);
    expect(fuseViolations(fuses)).toEqual([]);
  });

  test('SR-134 - ELECTRON_RUN_AS_NODE=1 com -e não executa código: o exe não vira um interpretador', async ({}, testInfo) => {
    const sandbox = createSandbox();
    try {
      const marker = 'SR134_RODOU_COMO_NODE_4711';
      // Com o fuse desligado o Electron ignora a variável e sobe o app; um `--no-sandbox` junto o faz abortar na hora (SR-086),
      // sem abrir janela. Com o fuse LIGADO ele rodaria `-e` como Node e imprimiria o marcador.
      const run = await runPackaged(
        exe,
        ['-e', `console.log("${marker}")`, '--no-sandbox'],
        packagedEnv(sandbox, { ELECTRON_RUN_AS_NODE: '1' }),
        null,
      );
      await testInfo.attach('resultado.json', {
        body: JSON.stringify({ ...run, stdout: undefined }),
        contentType: 'application/json',
      });
      expect(run.stdout, 'o exe imprimiu o resultado do -e').not.toContain(marker);
      expect(run.killed).toBe(false);
    } finally {
      await removeSandbox(sandbox).catch(() => false);
    }
  });
});
