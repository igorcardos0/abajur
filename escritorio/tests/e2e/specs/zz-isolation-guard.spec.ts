// Guarda de isolamento (O3-QA-01.2). O nome começa com `zz-` para rodar por último na suíte (ordem alfabética, 1 worker).
//
// 1. A trava do launcher recusa iniciar o app quando uma variável de isolamento sai da pasta temporária do teste ou entra
//    na pasta real do Claude Code (`~/.claude`): testada sem iniciar nenhum processo.
// 2. O `settings.json` REAL (`~/.claude/settings.json`) tem o mesmo tamanho e o mesmo mtime de antes da suíte. O carimbo foi
//    tirado pelo `globalSetup` (nunca o conteúdo do arquivo); o mesmo confronto roda também no teardown global.
import { homedir } from 'node:os';
import path from 'node:path';

import { launchApp } from '../helpers/launch.ts';
import { expect, test } from '../helpers/fixtures.ts';
import {
  assertSandboxEnv,
  createSandbox,
  describeSettingsChange,
  readSuiteStamp,
  removeSandbox,
  sandboxEnv,
  SANDBOX_VARIABLES,
  SandboxViolation,
  stampRealSettings,
} from '../helpers/sandbox.ts';

test.describe('isolamento: a suíte não sai do sandbox', () => {
  test('a trava aceita o ambiente do sandbox e recusa cada variável fora dele', async () => {
    const sandbox = createSandbox();
    try {
      const good = sandboxEnv(sandbox);
      expect(() => {
        assertSandboxEnv(good, sandbox.root);
      }).not.toThrow();

      const elsewhere = path.join(path.dirname(sandbox.root), 'outra-pasta-qualquer');
      const realClaude = path.join(homedir(), '.claude');
      for (const name of SANDBOX_VARIABLES) {
        // Fora da pasta temporária do teste.
        expect(() => {
          assertSandboxEnv({ ...good, [name]: elsewhere }, sandbox.root);
        }, `${name} fora do sandbox`).toThrow(SandboxViolation);
        // Dentro do `~/.claude` real (inclusive um subcaminho).
        for (const target of [realClaude, path.join(realClaude, 'projects')]) {
          expect(() => {
            assertSandboxEnv({ ...good, [name]: target }, sandbox.root);
          }, `${name} em ${target}`).toThrow(/real Claude Code folder/);
        }
        // Ausente ou relativo.
        expect(() => {
          assertSandboxEnv({ ...good, [name]: '' }, sandbox.root);
        }).toThrow(/is not set/);
        expect(() => {
          assertSandboxEnv({ ...good, [name]: 'relativo\\x' }, sandbox.root);
        }).toThrow(/absolute/);
      }
    } finally {
      await removeSandbox(sandbox);
    }
  });

  test('o launcher recusa iniciar (nenhum processo) quando o teste tenta apontar para ~/.claude', async () => {
    const bad = path.join(homedir(), '.claude', 'settings.json');
    await expect(launchApp({ env: { ESCRITORIO_CLAUDE_SETTINGS_PATH: bad } })).rejects.toThrow(
      /Isolation guard: ESCRITORIO_CLAUDE_SETTINGS_PATH points into the real Claude Code folder/,
    );
    await expect(
      launchApp({ env: { CLAUDE_CONFIG_DIR: path.join(homedir(), '.claude') } }),
    ).rejects.toThrow(/Isolation guard: CLAUDE_CONFIG_DIR/);
  });

  test('o settings.json real tem o mesmo tamanho e mtime de antes da suíte', () => {
    const before = readSuiteStamp();
    expect(before, 'o globalSetup tirou o carimbo').toBeDefined();
    if (before === undefined) return;
    expect(describeSettingsChange(before, stampRealSettings())).toBe('');
  });
});
