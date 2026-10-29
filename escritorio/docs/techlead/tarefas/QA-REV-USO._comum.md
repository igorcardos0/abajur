# QA-REV-USO: regras comuns aos dois briefings (lead-qa -> subagentes)

Tarefa do techlead: reverificar, no build atual, as correções dos bugs de uso de 2026-10-28.
- A lista está em `docs/qa/bugs-uso-2026-10-28.md`: USO-01 a USO-13 e C-11 a C-18.
- As correções vieram nos commits `f11088e`, `f112703`, `4aa9f85` e `e09c29a`. O HEAD é `c4746af`, que só mexe em docs.
- Cada item recebe um veredito: `CORRIGIDO`, `NAO_CORRIGIDO`, `PARCIAL` ou `NAO_VERIFICAVEL_AQUI`, sempre com a evidência (teste, screenshot ou saída).
- **Prioridade: o que impede o uso.** Isso é o USO-01, as permissões das sessões hospedadas, os avisos "precisa de você" e o cartão travado.

## Leia antes, nesta ordem
1. `C:/Users/igord/.claude/time-dev/PROTOCOLO.md` e `docs/techlead/tarefas/_regras-paralelo.md` (§1, §2, §4.1, §4.2 e §5).
2. `docs/techlead/tarefas/O3-QA-01._comum.md`, que tem as regras absolutas do QA neste repositório. Elas continuam valendo, com as mudanças abaixo.
3. `docs/qa/bugs-uso-2026-10-28.md`, com o esperado e o obtido de cada item.
4. Os relatórios de quem corrigiu, que dizem o que mudou e onde:
   - `docs/techlead/relatorios/USO-01-lead-backend.md`;
   - `docs/techlead/relatorios/USO-03-06-lead-backend.md`;
   - `docs/techlead/relatorios/USO-05-CORR-lead-backend.md` e `USO-05-CORR-2-lead-backend.md`;
   - `docs/techlead/relatorios/SEC-REV-USO05-lead-seguranca.md`;
   - `docs/techlead/relatorios/USO-02-lead-frontend.md` e `USO-07-08-lead-frontend.md`.
5. `tests/e2e/README.md` e os helpers de `tests/e2e/helpers/`, que você vai reusar.

## Fatos do ambiente (medidos pelo lead-qa em 2026-10-29, 00:08)
- **Este ambiente roda DENTRO do pacote MSIX do Claude Desktop.**
  - Todo processo aberto pela ferramenta **Bash** vê o AppData virtualizado. Um `mkdir "%LOCALAPPDATA%\x"` feito pelo Bash caiu em `%LOCALAPPDATA%\Packages\Claude_pzs8sxrjxfjjc\LocalCache\Local\x`; a pasta real continuou sem ele.
  - A ferramenta **PowerShell** está FORA do pacote: ela vê a pasta real, igual ao Abajur instalado. O WMI (`Invoke-CimMethod Win32_Process Create`) também roda fora.
  - `%TEMP%` (`C:\Users\igord\AppData\Local\Temp`) e as pastas do perfil fora do AppData (ex.: `C:\Users\igord\<pasta>`) **não** são virtualizados: o que o Bash grava ali, o PowerShell vê no mesmo caminho.
  - Consequência: um hook de produção rodado a partir do Bash está no mesmo contexto do hook que o Claude Code roda dentro do Claude Desktop. É a reprodução mais fiel possível aqui do USO-01.
- O build do HEAD está carimbado: `pnpm verify:build` deu OK (HEAD `c4746afce8`, fontes `e38500721713`).
- `apps/desktop/dist` e `apps/web/out` são idênticos ao `app.asar` do instalador de teste `Abajur-Teste-Setup-0.1.0.exe` (sha `906abc77…`): 152 arquivos iguais. Só diferem `dist/main/index.mjs` e `build-info.json`, pela marca do sabor de teste. **O E2E sobre o `dist` testa o mesmo código do instalador.**
- Os hooks de produção staged estão em `apps/desktop/release/resources/hooks`:
  - `escritorio-hook.exe` `b12b550c…`;
  - `escritorio-hook-ctl.exe` `c83af716…`;
  - `manifest.json`.
  - Eles **nunca** têm `escritorio-hook.json` ao lado. Rodar esses exes direto, sem config, grava diagnóstico em `%USERPROFILE%\.abajur\diag`. **Nunca rode o exe da pasta staged: rode sempre uma CÓPIA no sandbox, com `USERPROFILE` do sandbox** (veja `tests/e2e/helpers/hooks-bin.ts`, `installHooksBinCopy`).
- **O Abajur de produção do usuário foi ATUALIZADO e está ABERTO.**
  - O release do `e09c29a` foi instalado por cima às 00:10:26 de 2026-10-29, em `%LOCALAPPDATA%\Programs\Abajur`, e roda desde 00:10:40. Há uma sessão hospedada dele (`claude.exe`) desde 00:16:15.
  - Não abra, não feche, não mexa nele, nem em nada dele.
- **O `%USERPROFILE%\.abajur` REAL está VIVO.**
  - A pasta foi criada às 23:57:50 por um teste da infra (`asar-tamper.ts`, que não isolava o `USERPROFILE`). O app atualizado regenerou o `escritorio-hook.json` às 00:10:41.
  - Desde então, os hooks reais desta sessão do Claude Desktop gravam em `C:\Users\igord\.abajur\spool\2026-10-29\<sessão>.jsonl`. Cada chamada de ferramenta sua acrescenta linhas lá: isso é do usuário, é esperado e não é seu.
  - Não leia o conteúdo, não grave e não apague nada lá.
  - Ele **vai** mudar durante a tarefa, então não serve um carimbo do tipo "não pode mudar". A regra é outra: nenhum processo seu grava lá. Isso significa sempre `USERPROFILE` do sandbox e nunca um exe dos hooks sem config do sandbox. No fim, liste só os NOMES dos arquivos novos lá (pelo PowerShell). Nenhum pode ter o id de uma sessão dos seus testes.
- **O pipe de controle é por usuário e está com o app de produção.** O nome é `\\.\pipe\escritorio-ctl-<SID>`, sem override por ambiente.
  - Medido pelo lead às 00:20: um app de teste aberto agora registra `pipe-in-use` (`EADDRINUSE`) no `logs\control.jsonl` do sandbox, `getConnectionState().controlServer = 'down'` e a faixa global "O controle das sessões externas está fora do ar…".
  - Consequências, enquanto `Get-Process | ? Path -like '*\Programs\Abajur\*'` achar processo:
    - **não rode nada que abra o `escritorio-hook-ctl.exe`** (F2, F2b, F3 e os casos de controle dos seus specs). O cliente do sandbox iria se conectar ao pipe REAL do usuário. Registre esses casos como `NAO_VERIFICAVEL_AQUI (pipe do app de produção aberto)`;
    - falhas causadas só pela faixa de controle (layout, regressão visual, contagem de faixas) são do ambiente, não do produto. Classifique assim, mostre a evidência e não atualize baseline.
  - Confira o processo **antes de cada rodada** de Electron. Se o app de produção tiver sido fechado, rode os casos de controle.

## Regras desta tarefa (somam às do O3-QA-01._comum.md)
- **Isolamento total.**
  - Todo app, hook ou cliente de controle roda com `ESCRITORIO_USER_DATA_DIR`, `LOCALAPPDATA`, `APPDATA`, `USERPROFILE`, `CLAUDE_CONFIG_DIR`, `ESCRITORIO_CLAUDE_SETTINGS_PATH` e `ESCRITORIO_HOOKS_BIN_DIR` no sandbox. Use `createSandbox`/`sandboxEnv` de `tests/e2e/helpers/sandbox.ts`.
  - O `.abajur` do teste é `<sandbox>\home\.abajur`.
  - Nunca toque: `~/.claude` real, `%USERPROFILE%\.abajur` real, `%LOCALAPPDATA%\Escritorio` real, `%LOCALAPPDATA%\Packages\Claude_*\LocalCache\Local\Escritorio` real e `%LOCALAPPDATA%\Programs\Abajur`.
  - Atenção ao driver antigo do QA (`scratchpad/qa-uso/driver.mts`): sem `--script`, ele abre a janela VISÍVEL. Para o seu trabalho, use os specs e helpers do repositório, com a janela oculta.
- **Nada instalado no PC real.** Não rode nenhum instalador (`.exe` do `release/`), nem o `smoke-installed.ts`. Não grave em HKCU.
- **Electron:**
  - Só via `node scripts/electron-lock.mjs run --wait 3600 --owner <seu-id> -- <comando>`, a partir de `C:\Users\igord\Desktop\AGENTES\escritorio`. O outro sub também usa a trava: espere a vez, não force.
  - Janela oculta, que é o padrão do E2E (`ESCRITORIO_TEST_HIDE_WINDOW=1`).
  - Folga de CPU: Vitest com `--maxWorkers=4`, `cargo test -j 4` e um Electron por vez.
- **SDK.** Use só o SDK de roteiro (`ESCRITORIO_TEST_SDK_SCRIPT`, helpers em `tests/e2e/helpers/hosted-script.ts`). A única exceção é o CLI real embutido **sem credencial** (o `CLAUDE_CONFIG_DIR` vazio do sandbox), que o F4 já usa e que não faz chamada paga. Nunca use o login real nem uma chave de API.
- **Não rode** `pnpm build`, `pnpm verify`, `pnpm install` nem o `window:all` com build. Se o `launchApp()` acusar build incoerente, pare e avise.
- **Código de produto é só leitura:** `apps/**`, `packages/**` e `scripts/**`.
  - Defeito de produto vira achado no formato abaixo.
  - Bug novo que impede ou atrapalha o uso ganha o próximo número livre, a partir de `USO-14`. Combine o número no relatório: o lead-qa renumera na consolidação.
- **Determinismo.** Retries 0, sem `waitForTimeout`/sleep fixo, sem `force: true` e sem dependência de ordem.
  - Toda suíte nova ou alterada passa **duas vezes seguidas** sem alteração.
  - `fixme` só com prova de bloqueio e achado registrado.
- Sem `git add`, `git commit` e `git push`.
- Todo `spawn`/`execFile` com `windowsHide: true`.

## Formato de cada achado
```markdown
### USO-<nn> (ou QA-REV-<nn>) — <título curto>
- Severidade: BLOQUEIA | ATRAPALHA alta | ATRAPALHA média | ATRAPALHA | cosmético  (equivalência PROTOCOLO: CRITICA | ALTA | MEDIA | MEDIA | BAIXA)
- Área responsável: lead-<area>
- Local: <arquivo>:<linha> (ou tela/fluxo)
- Reprodução: <passos numerados ou comando exato>
- Esperado × obtido: <...> × <...>
- Evidência: <saída de teste, screenshot, trace>
- Correção sugerida: <direção objetiva, sem reescrever o código do dono>
```

## Tabela de vereditos (obrigatória no seu relatório)
| Item | Veredito | Evidência (teste/arquivo/comando) | Observação |
|---|---|---|---|

Preencha só os itens do seu briefing. Use `PARCIAL` quando parte do esperado ficou de fora, e diga qual parte.

## Entrega
- Relatório completo em `docs/techlead/relatorios/QA-REV-USO.<n>-<agente>.md`, no formato do PROTOCOLO §6 (subagente → lead).
- Retorne um resumo de até 40 linhas.
- Registre o modelo usado, os comandos exatos com o resultado resumido das 2 rodadas e os carimbos do `.abajur` real (antes e depois).
