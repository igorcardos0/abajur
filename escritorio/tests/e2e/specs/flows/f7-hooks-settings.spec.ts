// F7 (PLANO §13, fluxo 7; estratégia §4.7, variante B): instalar e desinstalar os hooks preserva o `settings.json`.
//
// O `settings.json` é SEMPRE o do sandbox (`ESCRITORIO_CLAUDE_SETTINGS_PATH` dentro da pasta temporária do teste) e os
// executáveis dos hooks são uma cópia dos binários de produção na pasta `ESCRITORIO_HOOKS_BIN_DIR` do sandbox. O
// instalador é o do próprio app, chamado pelo preload (`installHooks`/`uninstallHooks`); a confirmação do Windows (C5/C6) é
// o stub de diálogos, que registra o texto. Nada toca `~/.claude`: o guarda global confere tamanho e mtime ao fim da suíte.
//
// Cada cenário roda um app novo. Os 12 cenários da estratégia (C01..C12) estão cobertos abaixo; C11 ("versão antiga") é
// exercitado por adulteração de uma entrada nossa (a versão antiga real exigiria um build antigo dos executáveis).
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { callIpc, callIpcOk, type IpcResult } from '../../helpers/app.ts';
import { stubDialogs, type DialogStub } from '../../helpers/dialogs.ts';
import { CTL_EXE, installHooksBinCopy, OBSERVE_EXE } from '../../helpers/hooks-bin.ts';
import { expect, test, type LaunchFunction } from '../../helpers/fixtures.ts';
import type { AppHandle } from '../../helpers/launch.ts';
import { DESKTOP_DIR, electronExecutable } from '../../helpers/paths.ts';
import { assertSandboxEnv, sandboxEnv, type Sandbox } from '../../helpers/sandbox.ts';

const MARKER = '--escritorio-hook=v1';
const BOM = Buffer.from([0xef, 0xbb, 0xbf]);

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
interface HookEntry {
  readonly type?: string;
  readonly command?: string;
  readonly args?: readonly string[];
  readonly async?: boolean;
  readonly timeout?: number;
  readonly onFailure?: string;
  readonly shell?: unknown;
  readonly url?: unknown;
}
interface HookGroup {
  readonly matcher?: string;
  readonly hooks: readonly HookEntry[];
}
type Settings = { hooks?: Record<string, HookGroup[]> } & Record<
  string,
  Json | Record<string, HookGroup[]> | undefined
>;

interface HooksStatus {
  readonly state: 'installed' | 'not_installed' | 'outdated' | 'broken';
  readonly issues: readonly unknown[];
}
interface InstallOutcome {
  readonly outcome: string;
  readonly backupCreated?: boolean;
}

const sha = (data: Buffer): string => createHash('sha256').update(data).digest('hex');
const text = (value: string): Buffer => Buffer.from(value, 'utf8');
const parse = (data: Buffer): Settings =>
  JSON.parse(
    (data.subarray(0, 3).equals(BOM) ? data.subarray(3) : data).toString('utf8'),
  ) as Settings;

/** An entry is ours when it carries the versioned marker (SR-017). */
function isOurs(entry: HookEntry): boolean {
  return JSON.stringify(entry).includes(MARKER);
}

/** The settings without the entries that carry our marker; empty groups, events and `hooks` that WE created vanish. */
function withoutOurs(settings: Settings): Settings {
  const copy = structuredClone(settings);
  const hooks = copy.hooks;
  if (hooks === undefined) return copy;
  for (const [event, groups] of Object.entries(hooks)) {
    const kept = groups
      .map((group) => ({ ...group, hooks: group.hooks.filter((entry) => !isOurs(entry)) }))
      .filter((group) => group.hooks.length > 0);
    if (kept.length === 0) Reflect.deleteProperty(hooks, event);
    else hooks[event] = kept;
  }
  if (Object.keys(hooks).length === 0) delete copy.hooks;
  return copy;
}

function ourEntries(settings: Settings): { event: string; entry: HookEntry }[] {
  return Object.entries(settings.hooks ?? {}).flatMap(([event, groups]) =>
    groups.flatMap((group) => group.hooks.filter(isOurs).map((entry) => ({ event, entry }))),
  );
}

function backupsOf(sandbox: Sandbox): string[] {
  const dir = path.join(sandbox.dataDir, 'backups');
  return existsSync(dir) ? readdirSync(dir).filter((name) => name.startsWith('settings-')) : [];
}

interface Scenario {
  /** Bytes of the input `settings.json`; `null` = the file does not exist. */
  readonly input: Buffer | null;
  /** Folder under which the sandbox is created (C10: a profile with spaces, accents and `&`). */
  readonly userDataRoot?: string;
}

interface Running {
  readonly desktop: AppHandle;
  readonly dialogs: DialogStub;
  readonly settingsPath: string;
  readonly hooksBinDir: string;
  read(): Buffer | null;
  status(): Promise<HooksStatus>;
  install(): Promise<IpcResult<InstallOutcome>>;
  uninstall(): Promise<IpcResult<InstallOutcome>>;
}

async function start(launch: LaunchFunction, scenario: Scenario): Promise<Running> {
  const desktop = await launch({
    ...(scenario.userDataRoot === undefined ? {} : { userDataRoot: scenario.userDataRoot }),
    beforeLaunch: async (sandbox) => {
      await installHooksBinCopy(sandbox);
      if (scenario.input !== null) writeFileSync(sandbox.settingsPath, scenario.input);
    },
  });
  const dialogs = await stubDialogs(desktop.app, { messageBox: 'confirm' });
  const { page, sandbox } = desktop;
  return {
    desktop,
    dialogs,
    settingsPath: sandbox.settingsPath,
    hooksBinDir: sandbox.hooksBinDir,
    read: () => (existsSync(sandbox.settingsPath) ? readFileSync(sandbox.settingsPath) : null),
    status: () => callIpcOk<HooksStatus>(page, 'getHooksStatus'),
    install: () => callIpc<InstallOutcome>(page, 'installHooks', {}),
    uninstall: () => callIpc<InstallOutcome>(page, 'uninstallHooks', {}),
  };
}

/** What every installation must look like (estratégia §4.7 passo 4, itens a, c e d). */
function expectOurEntriesWellFormed(settings: Settings, binDir: string): void {
  const ours = ourEntries(settings);
  expect(ours.length).toBeGreaterThanOrEqual(11);
  for (const { event, entry } of ours) {
    expect(entry.type, event).toBe('command');
    expect(path.isAbsolute(entry.command ?? ''), `${event}: command absoluto`).toBe(true);
    expect(path.dirname(entry.command ?? '').toLowerCase()).toBe(binDir.toLowerCase());
    expect(
      Array.isArray(entry.args) && entry.args.includes(MARKER),
      `${event}: args em array com o marcador`,
    ).toBe(true);
    expect(entry.shell).toBeUndefined();
    expect(entry.url).toBeUndefined();
    expect(entry.onFailure).toBe('continue');
    if (path.basename(entry.command ?? '').toLowerCase() === OBSERVE_EXE) {
      expect(entry.args?.[0]).toBe('observe');
      expect(entry.async).toBe(true);
      expect(entry.timeout).toBe(10);
    } else {
      // O controle só existe em PreToolUse e segura o hook por mais do que a pausa máxima (+ margem de 30 s).
      expect(path.basename(entry.command ?? '').toLowerCase()).toBe(CTL_EXE);
      expect(event).toBe('PreToolUse');
      expect(entry.async).toBeUndefined();
      expect(entry.timeout).toBeGreaterThanOrEqual(595);
    }
  }
  const controlEvents = ours.filter(
    ({ entry }) => path.basename(entry.command ?? '').toLowerCase() === CTL_EXE,
  );
  expect(controlEvents.map(({ event }) => event)).toEqual(['PreToolUse']);
}

const USER_HOOKS: Settings = {
  hooks: {
    PreToolUse: [
      { matcher: 'Bash', hooks: [{ type: 'command', command: 'echo antes', timeout: 5 }] },
    ],
    PostToolUse: [{ matcher: 'Edit|Write', hooks: [{ type: 'command', command: 'echo depois' }] }],
  },
};

/** Looks like our command but has no marker: it is the user's and must never be touched (C06). */
const LOOKALIKE: Settings = {
  hooks: {
    SessionStart: [
      {
        hooks: [{ type: 'command', command: 'C:\\outra\\escritorio-hook.exe', args: ['observe'] }],
      },
    ],
    Stop: [{ hooks: [{ type: 'command', command: 'echo parar' }] }],
    SubagentStop: [{ hooks: [{ type: 'command', command: 'C:\\x\\escritorio-hook-ctl.exe ctl' }] }],
  },
};

// Os cenários que não têm entradas nossas na entrada: instalar e desinstalar devolve o arquivo BYTE A BYTE.
const BYTE_EXACT: readonly { id: string; name: string; input: Buffer }[] = [
  { id: 'C02', name: 'só espaços', input: text('   \n') },
  { id: 'C03', name: '{}', input: text('{}') },
  {
    id: 'C04',
    name: 'chaves desconhecidas, env, model e permissions',
    input: text(
      JSON.stringify(
        {
          zzUnknown: { a: [1, 2, { b: null }] },
          env: { TOKEN_FICTICIO: 'x' },
          model: 'opus',
          permissions: { allow: ['Bash(ls)'], deny: ['Read(.env)'] },
        },
        null,
        2,
      ) + '\n',
    ),
  },
  {
    id: 'C05',
    name: 'hooks do usuário em PreToolUse e PostToolUse',
    input: text(JSON.stringify(USER_HOOKS, null, 2) + '\n'),
  },
  {
    id: 'C06',
    name: 'hooks do usuário parecidos com os nossos',
    input: text(JSON.stringify(LOOKALIKE, null, 4)),
  },
  {
    id: 'C09',
    name: 'BOM, CRLF e indentação por tabulação',
    input: Buffer.concat([
      BOM,
      text(
        JSON.stringify({ model: 'opus', ...USER_HOOKS }, null, '\t').replace(/\n/g, '\r\n') +
          '\r\n',
      ),
    ]),
  },
];

test.describe('F7: instalar e desinstalar hooks preservam o settings.json', () => {
  test.beforeEach(() => {
    test.setTimeout(90_000);
  });

  for (const scenario of BYTE_EXACT) {
    test(`F7 - ${scenario.id} (${scenario.name}): instala, é idempotente e desinstala devolvendo o arquivo idêntico`, async ({
      launch,
    }) => {
      const run = await start(launch, { input: scenario.input });
      const original = parse(
        scenario.input.toString('utf8').trim() === '' ? text('{}') : scenario.input,
      );
      expect((await run.status()).state).toBe('not_installed');

      const installed = await run.install();
      expect(installed).toMatchObject({
        ok: true,
        data: { outcome: 'installed', backupCreated: true },
      });
      const afterInstall = run.read();
      if (afterInstall === null) throw new Error('settings.json disappeared');
      const settings = parse(afterInstall);
      // Tudo o que não é nosso é igual ao original (ordem dos hooks do usuário, chaves desconhecidas, permissions).
      expect(withoutOurs(settings)).toEqual(original);
      expectOurEntriesWellFormed(settings, run.hooksBinDir);
      expect((await run.status()).state).toBe('installed');
      // O backup guarda o arquivo ANTES da mudança.
      const backups = backupsOf(run.desktop.sandbox);
      expect(backups).toHaveLength(1);
      expect(
        sha(readFileSync(path.join(run.desktop.sandbox.dataDir, 'backups', backups[0] ?? ''))),
      ).toBe(sha(scenario.input));
      // Formato: BOM, fim de linha e indentação do arquivo original continuam.
      if (scenario.id === 'C09') {
        expect(afterInstall.subarray(0, 3).equals(BOM)).toBe(true);
        expect(afterInstall.toString('utf8')).toContain('\r\n\t"');
        expect(afterInstall.toString('utf8').replace(/\r\n/g, '')).not.toContain('\n');
      }

      // Instalar duas vezes equivale a instalar uma (SR-017).
      expect(await run.install()).toMatchObject({ ok: true });
      expect(sha(run.read() ?? Buffer.alloc(0))).toBe(sha(afterInstall));
      expect(ourEntries(parse(run.read() ?? Buffer.alloc(0)))).toHaveLength(
        ourEntries(settings).length,
      );

      // Desinstala só as nossas: o arquivo volta byte a byte ao que era.
      expect(await run.uninstall()).toMatchObject({ ok: true, data: { outcome: 'uninstalled' } });
      if (scenario.id === 'C02') {
        // Só espaços não tem estrutura a preservar: o app o trata como `{}` (SR-015) depois do backup, e a desinstalação
        // devolve esse `{}` (QA-208, BAIXA: a estratégia pedia byte a byte também aqui).
        expect(run.read()?.toString('utf8')).toBe('{}\n');
      } else {
        expect(run.read()?.equals(scenario.input)).toBe(true);
      }
      expect((await run.status()).state).toBe('not_installed');
    });
  }

  test('F7 - C01 (arquivo inexistente): cria o arquivo sem backup e a desinstalação não deixa entradas', async ({
    launch,
  }) => {
    const run = await start(launch, { input: null });
    expect(run.read()).toBeNull();
    expect(await run.install()).toMatchObject({
      ok: true,
      data: { outcome: 'installed', backupCreated: false },
    });
    const created = run.read();
    expect(created).not.toBeNull();
    expectOurEntriesWellFormed(parse(created ?? Buffer.alloc(0)), run.hooksBinDir);
    expect(backupsOf(run.desktop.sandbox)).toHaveLength(0);
    expect(await run.uninstall()).toMatchObject({ ok: true, data: { outcome: 'uninstalled' } });
    const left = run.read();
    // Sem arquivo ou um `{}` válido (a escolha é do backend): nunca uma entrada nossa.
    if (left !== null) expect(parse(left)).toEqual({});
  });

  for (const key of ['disableAllHooks', 'allowManagedHooksOnly'] as const) {
    test(`F7 - C07/C08 (${key}): o app nunca altera a chave e aponta o problema`, async ({
      launch,
    }) => {
      const input = text(JSON.stringify({ [key]: true, model: 'opus' }, null, 2) + '\n');
      const run = await start(launch, { input });
      const result = await run.install();
      const settings = parse(run.read() ?? Buffer.alloc(0));
      expect(settings[key]).toBe(true);
      expect(result).toMatchObject({ ok: true, data: { outcome: 'installed' } });
      // O estado segue "installed" e o problema vem em `issues` (a estratégia previa `broken`: QA-209, BAIXA); o texto
      // do problema chega ao usuário na seção Hooks.
      const status = await run.status();
      expect(status.issues).toEqual([
        key === 'disableAllHooks' ? 'disable_all_hooks' : 'allow_managed_hooks_only',
      ]);
      await run.desktop.page.keyboard.press('Control+,');
      await expect(
        run.desktop.page.getByRole('heading', { level: 1, name: 'Configurações' }),
      ).toBeVisible();
      await expect(
        run.desktop.page
          .getByText(
            key === 'disableAllHooks' ? 'nenhum hook roda' : 'só permite hooks gerenciados',
          )
          .first(),
      ).toBeVisible();
    });
  }

  test('F7 - C10 (perfil com espaços, acentos e &): caminho absoluto, args em array, sem shell', async ({
    launch,
  }) => {
    const parent = path.join(tmpdir(), 'escritorio e2e João & Maria');
    mkdirSync(parent, { recursive: true });
    const run = await start(launch, { input: text('{}'), userDataRoot: parent });
    expect(run.settingsPath).toContain('João & Maria');
    expect(await run.install()).toMatchObject({ ok: true, data: { outcome: 'installed' } });
    const settings = parse(run.read() ?? Buffer.alloc(0));
    expectOurEntriesWellFormed(settings, run.hooksBinDir);
    for (const { entry } of ourEntries(settings)) expect(entry.command).toContain('João & Maria');
    expect(await run.uninstall()).toMatchObject({ ok: true });
    expect(run.read()?.toString('utf8')).toBe('{}');
  });

  const INVALID: readonly { id: string; name: string; input: Buffer }[] = [
    {
      id: 'comentário //',
      name: 'comment',
      input: text('{\n  // um comentário\n  "model": "opus"\n}\n'),
    },
    { id: 'vírgula sobrando', name: 'trailing-comma', input: text('{"model": "opus",}') },
    { id: 'raiz que não é objeto', name: 'root-array', input: text('[1, 2, 3]') },
    { id: 'chave duplicada', name: 'duplicate-key', input: text('{"model": "a", "model": "b"}') },
    {
      id: 'UTF-8 inválido',
      name: 'bad-utf8',
      input: Buffer.from([0x7b, 0x22, 0x61, 0x22, 0x3a, 0x22, 0xff, 0xfe, 0x22, 0x7d]),
    },
  ];
  for (const invalid of INVALID) {
    test(`F7 - C12 (${invalid.id}): recusa e não escreve nada`, async ({ launch }) => {
      const run = await start(launch, { input: invalid.input });
      const result = await run.install();
      expect(result.ok, 'a instalação deve ser recusada').toBe(false);
      // Nada foi escrito: mesmo conteúdo, nenhum backup, nenhum temporário ao lado.
      expect(run.read()?.equals(invalid.input)).toBe(true);
      expect(backupsOf(run.desktop.sandbox)).toHaveLength(0);
      expect(readdirSync(path.dirname(run.settingsPath))).toEqual(['settings.json']);
      // O diálogo do Windows nem chega a aparecer, ou, se aparecer, o arquivo continua intacto.
      expect((await run.status()).state).not.toBe('installed');
    });
  }

  test('F7 - adulteração é detectada e instalar de novo repara só o que é nosso (C11)', async ({
    launch,
  }) => {
    const input = text(JSON.stringify(USER_HOOKS, null, 2) + '\n');
    const run = await start(launch, { input });
    expect(await run.install()).toMatchObject({ ok: true });
    const good = run.read() ?? Buffer.alloc(0);
    expect((await run.status()).state).toBe('installed');

    // Tira a nossa entrada de SessionStart (como se o usuário tivesse apagado à mão).
    const tampered = parse(good);
    delete tampered.hooks?.SessionStart;
    writeFileSync(run.settingsPath, JSON.stringify(tampered, null, 2) + '\n');
    const broken = await run.status();
    expect(broken.state).not.toBe('installed');
    expect(['broken', 'outdated']).toContain(broken.state);

    // "Reparar" é a mesma chamada de instalação: o resultado volta ao arquivo bom, com os hooks do usuário no lugar.
    expect(await run.install()).toMatchObject({ ok: true, data: { outcome: 'installed' } });
    const repaired = run.read() ?? Buffer.alloc(0);
    expect(withoutOurs(parse(repaired))).toEqual(parse(input));
    expect(ourEntries(parse(repaired))).toHaveLength(ourEntries(parse(good)).length);
    expect((await run.status()).state).toBe('installed');
  });

  test('F7 - pela tela de Configurações: C5 cancelar não muda, instalar, verificar, adulterar, reparar e remover (C6)', async ({
    launch,
  }) => {
    const input = Buffer.concat([
      BOM,
      text(
        JSON.stringify({ model: 'opus', ...USER_HOOKS }, null, 2).replace(/\n/g, '\r\n') + '\r\n',
      ),
    ]);
    const run = await start(launch, { input });
    const { page } = run.desktop;
    const before = sha(input);

    // Passo 1: a seção Hooks, o chip e a faixa global G4.
    await page.keyboard.press('Control+,');
    await expect(page.getByRole('heading', { level: 1, name: 'Configurações' })).toBeVisible();
    await expect(page.getByText('Não instalado', { exact: true })).toBeVisible();
    await expect(
      page.getByText(
        'Os hooks não estão instalados. Sem eles, as sessões externas não aparecem aqui.',
      ),
    ).toBeVisible();
    await expect(
      page.getByText(/transcripts do Claude Code guardam o conteúdo bruto/),
    ).toBeVisible();

    // Passos 2 e 3: o diálogo C5 mostra o caminho resolvido antes da confirmação; Cancelar não muda o arquivo.
    await run.dialogs.setMessageBox('hold');
    await page.getByRole('main').getByRole('button', { name: 'Instalar hooks' }).click();
    await expect(page.getByRole('button', { name: /Confirmando no Windows/ })).toBeDisabled();
    const [c5] = await run.dialogs.waitForCalls(1);
    expect(c5).toMatchObject({
      type: 'question',
      buttons: ['Instalar hooks', 'Cancelar'],
      defaultId: 1,
      cancelId: 1,
      checkboxLabel: null,
    });
    expect(c5?.message).toContain('Instalar os hooks do Abajur no Claude Code?');
    expect(c5?.detail).toContain('Arquivo: ');
    expect(c5?.detail).toContain('Um backup com a data é criado antes da mudança.');
    await run.dialogs.release('cancel');
    await expect(
      page
        .getByText('Nada mudou no `settings.json`.')
        .or(page.getByText('Nada mudou no settings.json.')),
    ).toBeVisible();
    expect(sha(run.read() ?? Buffer.alloc(0))).toBe(before);
    expect(backupsOf(run.desktop.sandbox)).toHaveLength(0);

    // Passo 4: instalar. Toast, chip e arquivo.
    await run.dialogs.setMessageBox('confirm');
    await page.getByRole('main').getByRole('button', { name: 'Instalar hooks' }).click();
    await expect(
      page.getByText(/Hooks instalados\. Backup do .*settings\.json.* criado\./),
    ).toBeVisible();
    await expect(page.getByText('Instalado e íntegro')).toBeVisible();
    const installed = run.read() ?? Buffer.alloc(0);
    expect(installed.subarray(0, 3).equals(BOM)).toBe(true);
    expect(withoutOurs(parse(installed))).toEqual(parse(input));
    expectOurEntriesWellFormed(parse(installed), run.hooksBinDir);
    const backups = backupsOf(run.desktop.sandbox);
    expect(backups).toHaveLength(1);
    expect(
      sha(readFileSync(path.join(run.desktop.sandbox.dataDir, 'backups', backups[0] ?? ''))),
    ).toBe(before);

    // Passo 5: "Verificar agora" refaz a verificação e o estado segue íntegro.
    await page.getByRole('button', { name: 'Verificar agora' }).click();
    await expect(page.getByText(/verificado/i).first()).toBeVisible();
    await expect(page.getByText('Instalado e íntegro')).toBeVisible();

    // Passo 7a: uma entrada nossa apagada à mão vira "Desatualizado" (versão incompleta) e "Atualizar hooks" a recoloca.
    const tampered = parse(installed);
    delete tampered.hooks?.SessionStart;
    writeFileSync(run.settingsPath, JSON.stringify(tampered, null, 2));
    await page.getByRole('button', { name: 'Verificar agora' }).click();
    await expect(page.getByText('Desatualizado', { exact: true })).toBeVisible();
    await page.getByRole('main').getByRole('button', { name: 'Atualizar hooks' }).click();
    await expect(page.getByText('Instalado e íntegro')).toBeVisible();
    expect(withoutOurs(parse(run.read() ?? Buffer.alloc(0)))).toEqual(parse(input));

    // Passos 8 e 9: remover. O diálogo C6 lista as linhas "−"; o resultado devolve o conteúdo original.
    await run.dialogs.setMessageBox('hold');
    await page.getByRole('button', { name: 'Desinstalar hooks' }).click();
    const calls = await run.dialogs.waitForCalls(2);
    const c6 = calls.at(-1);
    expect(c6).toMatchObject({
      type: 'warning',
      buttons: ['Remover hooks', 'Cancelar'],
      defaultId: 1,
      cancelId: 1,
    });
    expect(c6?.message).toContain('Remover os hooks do Abajur do Claude Code?');
    expect(c6?.detail).toContain(
      'Os seus outros hooks continuam. Um backup com a data é criado antes.',
    );
    expect(c6?.detail).toMatch(/^- /m);
    await run.dialogs.release('confirm');
    await expect(page.getByText(/Hooks removidos\./)).toBeVisible();
    await expect(page.getByText('Não instalado', { exact: true })).toBeVisible();
    // Deep-equal ao original (o reparo reescreveu o arquivo sem BOM/CRLF? o conteúdo lógico é o mesmo).
    expect(parse(run.read() ?? Buffer.alloc(0))).toEqual(parse(input));
  });

  // Passo 7b: um byte a mais no executável (não confere com o manifesto) vira "Adulterado ou quebrado", com a faixa de perigo
  // G2 na região de avisos.
  test('F7 - executável adulterado: chip "Adulterado ou quebrado" e faixa G2', async ({
    launch,
  }) => {
    const run = await start(launch, { input: text('{}') });
    expect(await run.install()).toMatchObject({ ok: true });
    appendFileSync(path.join(run.hooksBinDir, OBSERVE_EXE), Buffer.from([0]));
    const { page } = run.desktop;
    await page.keyboard.press('Control+,');
    await page.getByRole('button', { name: 'Verificar agora' }).click();
    await expect(page.getByText('Adulterado ou quebrado')).toBeVisible();
    await expect(
      page
        .getByRole('region', { name: 'Avisos' })
        .getByText(/Os hooks do Abajur foram alterados ou estão incompletos/),
    ).toBeVisible();
    expect((await run.status()).issues).toContain('executable_hash_mismatch');
  });

  // QA-210: "Reparar hooks" é a ação primária num executável adulterado, mas a instalação recusa um hash errado com `CONFLICT`
  // e a tela mostra "Algo mudou enquanto você agia", sem dizer que o programa foi alterado nem como restaurá-lo.
  test('F7 - "Reparar hooks" num executável adulterado repara ou explica (QA-210)', async ({
    launch,
  }) => {
    test.fail(
      true,
      'QA-210: o reparo de executável adulterado devolve CONFLICT com mensagem enganosa.',
    );
    const run = await start(launch, { input: text('{}') });
    expect(await run.install()).toMatchObject({ ok: true });
    appendFileSync(path.join(run.hooksBinDir, OBSERVE_EXE), Buffer.from([0]));
    const { page } = run.desktop;
    await page.keyboard.press('Control+,');
    await page.getByRole('button', { name: 'Verificar agora' }).click();
    await expect(page.getByText('Adulterado ou quebrado')).toBeVisible();
    await page.getByRole('main').getByRole('button', { name: 'Reparar hooks' }).click();
    await expect(page.getByText('Instalado e íntegro')).toBeVisible();
  });

  // Passo 12 (SR-023): `--escritorio-uninstall-hooks` remove as entradas sem abrir janela e sai com código 0. O app é
  // iniciado direto (sem `launchApp`, que espera uma janela), com o mesmo isolamento e a janela oculta.
  test('F7 - modo --escritorio-uninstall-hooks: sem janela, código 0 e o arquivo volta ao original', async ({
    launch,
  }) => {
    const input = text(JSON.stringify(USER_HOOKS, null, 2) + '\n');
    const run = await start(launch, { input });
    expect(await run.install()).toMatchObject({ ok: true });
    expect(ourEntries(parse(run.read() ?? Buffer.alloc(0))).length).toBeGreaterThan(0);
    await run.desktop.closeKeepingData();

    const env: Record<string, string> = {};
    for (const [key, value] of Object.entries(process.env)) {
      if (value !== undefined && key !== 'ELECTRON_RUN_AS_NODE') env[key] = value;
    }
    Object.assign(env, sandboxEnv(run.desktop.sandbox), { ESCRITORIO_TEST_HIDE_WINDOW: '1' });
    assertSandboxEnv(env, run.desktop.sandbox.root);
    const child = spawn(
      electronExecutable(),
      [DESKTOP_DIR, '--escritorio-uninstall-hooks', '--argumento-desconhecido'],
      {
        cwd: DESKTOP_DIR,
        env,
        windowsHide: true,
      },
    );
    const code = await new Promise<number | null>((resolve) => {
      child.once('close', resolve);
    });
    expect(code).toBe(0);
    expect(ourEntries(parse(run.read() ?? Buffer.alloc(0)))).toEqual([]);
    expect(parse(run.read() ?? Buffer.alloc(0))).toEqual(parse(input));
  });
});
