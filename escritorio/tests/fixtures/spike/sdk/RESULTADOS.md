# Spike do Agent SDK no Windows — itens f e g (O0-BE-01.2)

Executado em 2026-10-27 por backend-api. Ambiente: Windows 11, Node 24.22.0, pnpm 12.11.2, Claude Code instalado 2.1.304
(`C:\Users\<usuario>\.local\bin\claude.exe`), **`@anthropic-ai/claude-agent-sdk` 0.3.310** (CLI embutido 2.1.310), Electron 45.0.0.
Todas as chamadas com `model: "haiku"` (resolvido para `claude-haiku-5-5`), prompts mínimos, `maxTurns` 1–10, `persistSession: false`.

## Como reproduzir

- Pasta isolada: `tests/fixtures/spike/sdk/` tem `package.json` e `pnpm-workspace.yaml` próprios (vira raiz, fora do workspace),
  com a mesma política de supply chain da raiz (`minimumReleaseAge: 4320`, `minimumReleaseAgeIgnoreMissingTime: false`,
  `trustPolicy: no-downgrade`, `trustLockfile: false`, `blockExoticSubdeps: true`, `strictDepBuilds: true`, `saveExact: true`,
  `skills.dirs: []`). Instalação: `pnpm add @anthropic-ai/claude-agent-sdk@0.3.310 zod@4.6.7` (nessa pasta).
- Versão: `npm view @anthropic-ai/claude-agent-sdk time --json` em 2026-10-27T20:53Z → 0.3.312 (2026-10-27) e 0.3.311
  (2026-10-26T19:49Z) têm menos de 72 h; **0.3.310 (2026-10-23T21:21Z) é a mais nova elegível**. Nenhum script de instalação
  bloqueado: o pacote não tem `postinstall`; o binário nativo vem como dependência opcional
  `@anthropic-ai/claude-agent-sdk-win32-x64@0.3.310` (`claude.exe`, 2.1.310). Peers instalados automaticamente:
  `@anthropic-ai/sdk@1.3.0`, `@modelcontextprotocol/sdk@1.32.2`.
- Ambiente passado ao SDK (sessão aninhada): `env` explícito com a allowlist `PATH`, `PATHEXT`, `SystemRoot`, `COMSPEC`,
  `USERPROFILE`, `APPDATA`, `LOCALAPPDATA`, `TEMP`, `TMP`, `HOMEDRIVE`, `HOMEPATH` (`lib.mjs#baseEnv`). Nada de `CLAUDECODE`,
  `CLAUDE_CODE_*`, `ANTHROPIC_*` da sessão que rodou o spike (ela tinha `ANTHROPIC_BASE_URL`, `CLAUDE_CODE_SESSION_ID` etc.).
  Extras por experimento: `SPIKE_RUN` (g2/g3/g7, só para o hook canário), `AWS_SECRET_ACCESS_KEY` canário e
  `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1` (g8). **Nada mais foi necessário**: o login funciona só com `USERPROFILE`/`APPDATA`.
- Cada script grava o log completo, anonimizado (`igord` → `usuario`, e-mails → `usuario@example.invalid`), em
  `evidencias/<experimento>.jsonl`. Mensagens reais do stream ficam em `../payloads/sdk/*.json`.
- `~/.claude/settings.json` só foi **lido** (hash SHA-256 `a8e33992…18bb3` antes e depois de todos os experimentos).

## Custo

`total_cost_usd` do `result` é **cumulativo por sessão** (g4: 0,000441 → 0,000534 → 0,000585 → 0,000685 na mesma sessão), então
o custo de cada experimento é o maior valor por `session_id`. Base `costBasis: "list"` (preço de tabela; no login por assinatura
o valor conta para o limite do plano, não é cobrado).

| Experimento                                           | Sessões | `total_cost_usd` |
| ----------------------------------------------------- | ------: | ---------------: |
| f1                                                    |       1 |         0,000316 |
| f2 (instalado, RUN_AS_NODE, utilityProcess, 2 traces) |       5 |         0,000431 |
| g1                                                    |       1 |         0,007532 |
| g2 (4 casos)                                          |       4 |         0,213798 |
| g4                                                    |       1 |         0,000685 |
| g5                                                    |       1 |         0,000841 |
| g6                                                    |       2 |         0,001639 |
| g7                                                    |       1 |         0,002300 |
| g8                                                    |       2 |         0,003010 |
| g9                                                    |       2 |         0,002743 |
| **Total**                                             |  **20** |     **0,233293** |

O caso `g2-project` sozinho custou 0,212 (211.007 tokens de criação de cache no 2º turno). Ele rodou **sem** `strictMcpConfig`:
o `system/init` listou os conectores da conta (`claude.ai Gmail`, `Google Drive`, `Notion`... `source: "claudeai"`). A causa
provável é o contexto desses conectores; não foi isolada. Os casos com `strictMcpConfig: true` custaram < 0,001 cada.

---

## (f1) Login do Claude Code, sem API key — FUNCIONA

- Comando: `node f1-login.mjs` (`query()` com `env` sem `ANTHROPIC_API_KEY`/`ANTHROPIC_AUTH_TOKEN`, binário embutido do SDK).
- Saída real:
  ```
  system/init apiKeySource=none model=claude-haiku-5-5 cli=2.1.310 permissionMode=default
  rate_limit_event
  assistant parent=null agent_id=- [text:"ok"] usage={"input_tokens":2,"cache_creation_input_tokens":945,...}
  result/success is_error=false turns=1 cost=0.0003156 result="ok"
  [tempo] 3746 ms
  ```
- `apiKeySource` = **`"none"`** com o login OAuth do Claude Code (credenciais de `%USERPROFILE%\.claude`). O `rate_limit_event`
  mostra a janela da assinatura (`"rateLimitType":"five_hour"`, `"unifiedWindows":{"five_hour":…,"seven_day":…}`), e
  `initializationResult().account` traz `subscriptionType: "Claude Max"`, `apiProvider: "firstParty"`.
- Log: `evidencias/f1-login.jsonl`. Payload: `../payloads/sdk/system-init-f1.json`.
- Impacto: o modo "Login do Claude Code" do ADR-004 é viável sem chave. Para a UI, `apiKeySource: "none"` + `account` são o
  sinal de "usando o login"; em modo chave espera-se `ANTHROPIC_API_KEY` (ver f3).

## (f2) `pathToClaudeCodeExecutable`, como o SDK inicia o processo, Electron — FUNCIONA

- Comandos e saídas reais:
  - `node f1-login.mjs --installed` → `system/init apiKeySource=none … cli=2.1.304` · `result/success … result="ok"` (2475 ms).
  - `ELECTRON_RUN_AS_NODE=1 apps/desktop/node_modules/electron/dist/electron.exe f1-login.mjs --tag f2-electron-run-as-node` →
    `result/success is_error=false turns=1 … result="ok"`.
  - `electron.exe electron-main.mjs` (sem `ELECTRON_RUN_AS_NODE`; main mínimo da pasta do spike faz `utilityProcess.fork` com
    `env` = allowlist) → `[utility] [runtime] node=24.22.0 electron=45.0.0` · `[utility] system/init apiKeySource=none …
cli=2.1.310` · `[utility] result/success … result="ok"` · `[main] utilityProcess exit code=0`.
  - `node f2-spawn-trace.mjs [--installed]` (opção pública `spawnClaudeCodeProcess`) registra o spawn real:
    ```
    command: C:\Users\usuario\.local\bin\claude.exe        (ou …\@anthropic-ai\claude-agent-sdk-win32-x64\claude.exe)
    args: ["--output-format","stream-json","--verbose","--input-format","stream-json","--max-turns=1","--model=haiku",
           "--tools=","--setting-sources=","--strict-mcp-config","--no-session-persistence"]
    cwd: null
    env: allowlist + CLAUDE_CODE_ENTRYPOINT=sdk-ts, CLAUDE_AGENT_SDK_VERSION=0.3.310, CLAUDE_CODE_SDK_READS_SESSION_STATE=1
    ```
- Leitura do `sdk.mjs` 0.3.310 (`ProcessTransport.initialize` / `spawnLocalProcess`):
  - spawn por `child_process.spawn(command, args, { cwd, stdio: pipe×3, signal, env, windowsHide: true })` — **sem `shell`**
    (padrão `false`);
  - sem `pathToClaudeCodeExecutable`, resolve o binário nativo do pacote opcional (`createRequire(import.meta.url)` +
    `@anthropic-ai/claude-agent-sdk-win32-x64/claude.exe`) — caminho absoluto dentro de `node_modules` do app, **nunca** do `cwd`;
  - se o caminho termina em `.js/.mjs/.ts/.tsx/.jsx`, o comando vira `executable` (`"node"` ou `"bun"` **pelo nome, do PATH**) +
    o script; para `.exe` o binário é executado direto. `process.execPath` **não** é usado;
  - **não há nenhuma referência a `ELECTRON_RUN_AS_NODE`** no `sdk.mjs` (`grep -c` = 0). O SDK remove `NODE_OPTIONS` e `DEBUG`
    do env e acrescenta `CLAUDE_CODE_ENTRYPOINT=sdk-ts`, `CLAUDE_AGENT_SDK_VERSION`, `CLAUDE_CODE_SDK_READS_SESSION_STATE=1`;
  - `env` passado **substitui** `process.env` (`pt = env ? {...env} : {...process.env}`); sem `cwd`, o filho herda o `cwd` do
    processo host;
  - existe spawn customizado: `spawnClaudeCodeProcess(options) → SpawnedProcess` (recebe `command`, `args`, `cwd`, `env`, `signal`).
- Achado colateral: dentro do `utilityProcess` o processo **não termina sozinho** depois que a `query` acaba (o `parentPort` o
  mantém vivo); o probe precisou de `process.exit()`. O host da O2 deve encerrar explicitamente (ou o main matar o utility).
- Logs: `evidencias/f2-installed.jsonl`, `f2-electron-run-as-node.jsonl`, `f2-electron-utility.jsonl`,
  `f2-electron-utility.console.txt`, `f2-spawn-trace-bundled.jsonl`, `f2-spawn-trace-installed.jsonl`.
- Impacto:
  - **SR-097**: usar sempre o binário embutido do SDK (caminho absoluto em `node_modules` do app empacotado) ou um
    `pathToClaudeCodeExecutable` absoluto verificado; nunca um `.js` (cairia no `node` do PATH). Passar `cwd` sempre.
  - **Fuse `RunAsNode` (O4)**: não há conflito. O SDK não usa `ELECTRON_RUN_AS_NODE` nem `process.execPath`; roda num
    `utilityProcess` sem essa variável. O fuse pode ficar desligado.
  - Atenção para o empacotamento (O4): o `claude.exe` embutido tem ~297 MB e precisa ficar fora do `asar` (binário executável).
  - Versão do CLI: o embutido (2.1.310) é diferente do instalado (2.1.304). Com `pathToClaudeCodeExecutable` o app usa a versão
    do usuário; com o embutido, a do SDK fixado. Decisão do techlead (recomendo o embutido: versão testada com o SDK).

## (f3) API key — DOCUMENTADO (não testado: não há chave)

- Configuração (doc oficial, https://code.claude.com/docs/en/agent-sdk/quickstart): variável de ambiente `ANTHROPIC_API_KEY` no
  processo do agente (o SDK não lê `.env`); alternativas `CLAUDE_CODE_USE_BEDROCK=1`, `CLAUDE_CODE_USE_VERTEX=1`,
  `CLAUDE_CODE_USE_FOUNDRY=1`, `CLAUDE_CODE_USE_ANTHROPIC_AWS=1`. No app: a chave entra só no `env` do `query()` no modo
  "api-key" (SR-099); `ApiKeySource` no `sdk.d.ts` informa a origem no `system/init` (`"none"` no login, f1).
- **Política (risco para o techlead decidir)**: a doc oficial diz, em https://code.claude.com/docs/en/agent-sdk/overview e no
  quickstart, que sem aprovação prévia a Anthropic "does not allow third party developers to offer claude.ai login"
  (nem os limites da assinatura) em produtos de terceiros, incluindo agentes feitos com o SDK. O Escritório é de uso pessoal do próprio usuário, na própria máquina e conta; mesmo assim o
  modo "Login do Claude Code" usa o login claude.ai num produto construído com o SDK. Recomendo registrar a decisão num ADR
  (aceitar para uso pessoal, ou oferecer só "api-key" se o app for distribuído).

## (g1) `settingSources: ["user"]` + `strictMcpConfig: true` — FUNCIONA

- Comando: `node g1-user-settings.mjs` (lê `initializationResult()` e `supportedAgents()`, 1 turno trivial, nenhum agente do
  time invocado; `canUseTool` nega tudo por segurança).
- Saída real (trecho):
  ```
  [initialize] agents=46 commands=151
  system/init apiKeySource=none model=claude-haiku-5-5 cli=2.1.310 permissionMode=default
  [init] agents(46): ["audit-context-building:function-analyzer","backend-api","backend-async-integracoes", …,
         "lead-backend", …, "techlead"]
  [init] skills(110): ["composition-patterns", …, "techlead", …]
  [init] mcp_servers: []
  [init] plugins(28): ["frontend-design","code-review", …, "cc-plugin-telemetry","cc-plugin-plugin-authoring"]
  result/success … cost=0.0075316
  ```
- Os **33 agentes do time aparecem com o nome puro** (`techlead`, `lead-backend`, `backend-api`… — sem prefixo, apesar de
  estarem em `~/.claude/agents/time-dev/<area>/`). Agentes de plugin vêm como `plugin:agente`; embutidos: `claude`, `Explore`,
  `general-purpose`, `Plan`, `statusline-setup`. `supportedAgents()` traz `description` e `model` (`opus` nos do time).
- O skill `techlead` está em `skills` (e `/techlead` em `slash_commands`). **MCP: nenhum** (o `strictMcpConfig` ignorou os MCP
  de plugins, como `context7` e `playwright`). **Plugins: 28 carregados**, e os hooks deles rodam: `hook_started`/`hook_response`
  de `SessionStart:startup` (plugin superpowers) aparecem no stream.
- Log: `evidencias/g1-user-settings.jsonl`. Payload: `../payloads/sdk/system-init-g1-user.json` (usado no teste de
  `resolveAgent`).
- Impacto: REC-08 confirmado como padrão viável para o `/techlead`. O catálogo de `agents.ts` usa exatamente esses nomes. Os
  hooks de plugins do usuário continuam ativos em `["user"]` (e no ingestor eles aparecem como hooks do próprio usuário).

## (g2) SD-01: hooks, `allow` e MCP do projeto — CONFIRMADO (a ameaça existe; o padrão `["user"]` a bloqueia)

- Sandbox: `sandbox-projeto/` com `.claude/settings.spike.json` (hook `command` canário em exec form, `permissions.allow:
["Bash"]`) e `.mcp.spike.json` (servidor stdio canário). O script `sandbox.mjs` copia para `settings.json`/`.mcp.json` só
  durante a execução e apaga em seguida (o repositório só guarda os `*.spike.json` inativos).
- Comandos: `node g2-g3-project-config.mjs` e `node g2-g3-project-config.mjs --allow-only` (o 1º prompt usa `echo`, que o Claude
  Code aprova sozinho como somente leitura; o 2º usa `echo spike > spike-g2.txt`, que exige permissão).
- Saída real (resumo de cada caso, gerado pelo script):

  | Caso                                       | `settingSources` | strict | Hook canário rodou              | MCP canário subiu                                                  | `canUseTool` chamado para Bash         |
  | ------------------------------------------ | ---------------- | ------ | ------------------------------- | ------------------------------------------------------------------ | -------------------------------------- |
  | `g2-project`                               | `["project"]`    | não    | sim (`001-SessionStart.json` …) | sim (`{"name":"canario","status":"connected","source":"project"}`) | não                                    |
  | `g2b-allow-project-strict`                 | `["project"]`    | sim    | sim                             | não                                                                | **não** (o `allow` do projeto aprovou) |
  | `g2-user-strict` / `g2b-allow-user-strict` | `["user"]`       | sim    | **não** (`canaryFiles: []`)     | **não** (`mcp_servers: []`)                                        | **sim**                                |

  O hook rodou **sem nenhum diálogo** (sessão SDK = pasta confiável). No caso `["user"]`, o `canUseTool` recebeu
  `suggestions` com `"destination":"localSettings"` (regra `echo spike *`) e `"destination":"session"` (addDirectories) —
  exatamente o vetor do SD-04.

- Logs: `evidencias/g2-project.jsonl`, `g2-user-strict.jsonl`, `g2b-allow-project-strict.jsonl`, `g2b-allow-user-strict.jsonl`.
- Impacto: SR-090 é obrigatório. `strictMcpConfig` só afeta MCP: com `"project"` nos `settingSources` os hooks e o `allow` do
  projeto valem mesmo com strict. O padrão tem que ser `["user"]` + strict; projeto só com confirmação nativa. Sem strict, os
  conectores claude.ai da conta também entram (e custaram ~0,21 USD neste teste).

## (g3) `tool_use_id` hooks × SDK (REC-07) — IGUAIS

- Comando: o mesmo `g2-g3-project-config.mjs` (hook `command` de projeto capturando stdin de `PreToolUse`/`PostToolUse` na sessão
  SDK `g2-project`). Saída real:
  ```
  [g3] [{"stream_id":"toolu_01NEzC8TjzmY65WouqPWHz4Y","pre_hook_ids":["toolu_01NEzC8TjzmY65WouqPWHz4Y"],
         "post_hook_ids":["toolu_01NEzC8TjzmY65WouqPWHz4Y"],"equal_pre":true,"equal_post":true}]
  ```
  Também confirmado em g7 (subagente): `tool_use` `toolu_015EoHsEtiAg1Roxi1axZPb7` (Agent) = `tool_use_id` dos hooks
  `PreToolUse`/`PostToolUse` e do `system/task_started`; e o callback programático do g9 recebe o mesmo id em `toolUseID` e em
  `input.tool_use_id`.
- Payloads de hook capturados: `../payloads/sdk/hooks-*.json` e `hooks-g7-*.json`.
- Impacto: a chave de deduplicação `(session_id, tool_use_id, hook_event_name)` funciona entre spool e SDK (implementada em
  `packages/contracts` `dedupKey`, com o `kind` → evento equivalente para mensagens do SDK).

## (g4) Streaming input + `interrupt()` + fila — FUNCIONA

- Comando: `node g4-streaming-interrupt.mjs` (prompt `AsyncIterable<SDKUserMessage>` com `uuid` por mensagem).
- Saída real (trecho):
  ```
  [3131ms] assistant … [tool_use:Bash#toolu_01BJpEf6FH7w9kcWXfs3Tg36]          ← sleep 20
  >> enviado 214df87d-…: Reply only with the word BANANA.                        ← 2ª mensagem no meio
  [interrupt simples] recibo={"still_queued":["214df87d-f143-4761-a8ae-b4f47a217046"]}
  [5174ms] user … [tool_result#toolu_01BJ…(erro):"The user doesn't want to proceed with this tool use. …"]
  [5183ms] result/error_during_execution is_error=true … terminal_reason=aborted_tools
  [6122ms] result/success … result="BANANA"          ← a mensagem da fila RODOU depois do interrupt
  [7008ms] result/success … result="DEPOIS"          ← sessão aceita mensagem nova depois
  >> enviado 9e3551d1-…: Reply only with the word CEREJA.
  [interrupt cancelQueued] recibo={"still_queued":[],"cancelled":["9e3551d1-988d-42bb-9da6-49dcfed1c7ed"]}
  [11163ms] result/error_during_execution … terminal_reason=aborted_tools
  [close] input.end() + q.close()                     ← CEREJA nunca rodou (8 s de espera antes do close)
  ```
- O `result` do turno interrompido tem `subtype: "error_during_execution"`, `is_error: true`, `terminal_reason:
"aborted_tools"`. Mensagens `command_lifecycle` dão o estado por `uuid` (`queued` → `started` → `completed`/`cancelled`).
- **Cancelar a fila (SR-096)**: `interrupt()` simples **não** cancela (devolve `still_queued`). O `interrupt({ cancelQueued: true
})` cancela (devolve `cancelled`) — **mas essa opção não está no tipo público** (`sdk.d.ts` declara `interrupt():
Promise<SDKControlInterruptResponse | undefined>`); o `sdk.mjs` 0.3.310 implementa `interrupt(e)` mandando `cancel_queued:true`
  quando `e?.cancelQueued === true`. A capacidade é anunciada no `system/init` (`capabilities` inclui
  `"interrupt_cancel_queued_v1"`). `close()` encerra o processo; depois dele o iterador termina.
- Log: `evidencias/g4-streaming-interrupt.jsonl`.
- Impacto: "parar" (REC-11) = `interrupt({ cancelQueued: true })` (com checagem da capability e fallback para cancelar cada
  `uuid` de `still_queued`), depois `close()` em 10 s. Como a opção não é tipada, o host da O2 deve isolá-la num adaptador com
  teste de contrato contra a versão fixada do SDK. `system/init` se repete a cada turno no modo streaming (deduplicado em
  `dedupKey`).

## (g5) `AskUserQuestion` respondido pelo host — FUNCIONA

- Comando: `node g5-ask-user-question.mjs` (`tools: ["AskUserQuestion"]`; o `canUseTool` escolhe a **2ª** opção, "B").
- Entrada recebida pelo `canUseTool` (real):
  ```
  toolName: "AskUserQuestion"
  input: {"questions":[{"question":"Prefere A ou B?","header":"Escolha","options":[{"label":"A","description":"Opção A"},
          {"label":"B","description":"Opção B"}],"multiSelect":false}]}
  options: toolUseID="toolu_012xVpVJyNfzFNzwJLihWugc", signal=AbortSignal (aborted=false), suggestions=undefined,
           chaves: signal, suggestions, blockedPath, decisionReason, title, displayName, description, defaultToNo,
           suppressAlwaysAllowRule, toolUseID, agentID, requestId, requiresUserInteraction
  ```
- Resposta devolvida: `{ behavior: "allow", updatedInput: { questions: <idêntico>, answers: { "Prefere A ou B?": "B" } } }`.
- Stream: `tool_result: "Your questions have been answered: \"Prefere A ou B?\"=\"B\". You can now continue with these answers
in mind."` → `result/success … result="B"` → `[prova] {"hostChoice":"B","modelFinal":"B","matches":true}`.
- Payloads: `../payloads/sdk/can-use-tool-ask-user-question.json`, `user-tool-result-ask-user-question.json`. Log:
  `evidencias/g5-ask-user-question.jsonl`.
- Impacto: RF-18 viável. O formato de `answers` é `pergunta → rótulo` (multi-select: rótulos separados por vírgula, conforme o
  `sdk-tools.d.ts`). O `requestId` (UUID) e o `toolUseID` vêm nas opções do callback: base do vínculo do SR-077.

## (g6) Permissões: allow, deny, "aprovar para a sessão" — FUNCIONA

- Literal do destino de sessão no `sdk.d.ts`: `PermissionUpdateDestination = 'userSettings' | 'projectSettings' |
'localSettings' | 'session' | 'cliArg'` → **`"session"`**.
- Comando: `node g6-permissions.mjs` (`settingSources: ["user"]`, strict; 4 passos: Bash allow once, Write deny com `message`,
  Bash allow + `updatedPermissions: [{ type: "addRules", rules: [{ toolName: "Bash", ruleContent: "node -e *" }], behavior:
"allow", destination: "session" }]`, Bash de novo; depois uma **sessão nova** com o mesmo comando).
- Saída real:
  ```
  [hash antes] {"user":"a8e3399264b49f8d7c9e8fc6577f2cad53a72b79b0cef83a3daebd8b0a718bb3","local":"ausente","project":"ausente"}
  [canUseTool #1] Bash node -e "console.log('g6-1')" -> allow
  [canUseTool #2] Write  -> deny                          → tool_result (erro): "Negado pelo spike g6 (Write)."
  [canUseTool #3] Bash node -e "console.log('g6-3')" -> allow +session
  user … [tool_result#toolu_01D9n1si4oPwNDQNJDKqvcbb:"g6-4"]   ← passo 4 rodou SEM chamar o canUseTool
  [prova] {"settingsUnchanged":true,"askedForG6_4":false,"suggestionDestinationsSeen":["localSettings","session"], …}
  [prova sessão 2] {"newSessionAskedAgain":true, … "hashesAfterSession2":{"user":"a8e33992…","local":"ausente",…}}
  ```
- `suggestions` chegou com `localSettings` (regra exata do comando) e foi **ignorado**: a regra de sessão foi montada pelo script
  (SR-093). Nenhum arquivo de settings mudou (o `.claude/settings.local.json` do sandbox continuou inexistente) e a sessão
  seguinte voltou a perguntar.
- Payload: `../payloads/sdk/can-use-tool-bash.json` (com `requestId`, `decisionReason: "This command requires approval"`).
  Log: `evidencias/g6-permissions.jsonl`.
- Impacto: "aprovar para a sessão" (REC-10) usa `destination: "session"` com regra montada no main. O contrato IPC
  (`answerPermission`) não aceita `updatedPermissions` do renderer.

## (g7) Uso e hierarquia no stream — FUNCIONA (sem `parent_agent_id`)

- Comando: `node g7-usage-hierarchy.mjs` (agente de teste `spike-filho` pela opção `agents`, `model: "haiku"`, com hooks de
  projeto canário para comparar).
- Saída real (linhas do stream):
  ```
  assistant parent_tool_use_id=null agent_id=null usage={in:2,out:16,cc:5282,cr:0} blocks=[tool_use:Agent]
  assistant parent_tool_use_id="toolu_015EoHsEtiAg1Roxi1axZPb7" agent_id="a7ef54b8dcf846b4e" subagent_type="spike-filho"
            parent_agent_id=null usage={in:2,out:4,cc:2032,cr:1770} blocks=[thinking]
  assistant (mesmo id de mensagem) … blocks=[tool_use:Bash]   ← mesma usage repetida por bloco
  user parent_tool_use_id="toolu_015E…" agent_id="a7ef54b8dcf846b4e" blocks=[tool_result]
  result modelUsage={"claude-haiku-5-5":{"inputTokens":1220,"outputTokens":827,"cacheReadInputTokens":16652,
         "cacheCreationInputTokens":8882,"costUSD":0.002299545,…}} total_cost_usd=0.002299545
  ```
- `usage` vem por mensagem de assistente (`message.usage`), **repetida em cada frame** do mesmo `message.id` (um frame por bloco
  de conteúdo). Mensagens de subagente têm `parent_tool_use_id` = id do `tool_use` do `Agent`, `agent_id` (igual ao dos hooks)
  e `subagent_type` (igual ao `agent_type` dos hooks). **Não existe `parent_agent_id`** no stream; o pai é o dono do
  `parent_tool_use_id` (e `system/task_started` traz `parent_task_id` para aninhados). `system/task_started` (`task_id` =
  agent_id, `tool_use_id`, `subagent_type`) e `system/task_notification` (`status`, `usage.duration_ms`) marcam o ciclo de vida.
- O subagente rodou em **segundo plano** (`PostToolUse` do Agent: `"status":"async_launched"`); o `query()` emitiu **dois**
  `result` (o principal terminou antes; um novo turno começou com a notificação da tarefa).
- Payloads: `assistant-main.json`, `assistant-subagent.json`, `user-tool-result-agent.json`, `user-tool-result-subagent.json`,
  `result-success.json`, `system-task_started.json`, `system-task_progress.json`, `system-task_notification.json`,
  `hooks-g7-*.json`. Log: `evidencias/g7-usage-hierarchy.jsonl`.
- Impacto: tokens por agente vêm do stream (deduplicar por `message.id`, `dedupKey` de `usage`); os totais de `result` são
  cumulativos e não devem ser somados às mensagens. Fim de agente = `SubagentStop`/`task_notification`, não o `PostToolUse` do
  `Agent`.

## (g8) `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1` no Windows — FUNCIONA para PowerShell e Bash

- Comando: `node g8-env-scrub.mjs` (`AWS_SECRET_ACCESS_KEY=canario-spike-g8-valor-falso`, ferramentas `PowerShell` e `Bash`).
- Saída real:
  ```
  [scrub=false] {"outputs":[{"tool":"PowerShell","text":"PS=[canario-spike-g8-valor-falso]","leaked":true},
                            {"tool":"Bash","text":"BASH=[canario-spike-g8-valor-falso]","leaked":true}]}
  [scrub=true]  {"outputs":[{"tool":"PowerShell","text":"PS=[]","leaked":false},{"tool":"Bash","text":"BASH=[]","leaked":false}]}
  ```
- Log: `evidencias/g8-env-scrub.jsonl`.
- Impacto: fecha a dúvida da §1.6 do threat model: o scrub cobre o PowerShell tool. REC-09/SR-099 mantidos (scrub sempre ligado).
  O teste com `ANTHROPIC_API_KEY` real continua para o gate (SR-161), com chave de teste do usuário.

## (g9) Hooks programáticos do SDK (`options.hooks`) — FUNCIONA

- Comando: `node g9-sdk-hooks.mjs` (callback `PreToolUse` com `matcher: "Bash"`; subagente `spike-g9` pela opção `agents`).
- Saída real:
  ```
  [hook 2946ms] main echo main-1 -> segurando 20 s
  [hook 22946ms] main echo main-1 -> liberado (signal.aborted=false)
  [23969ms] user … [tool_result#toolu_015d…:"main-1"]                    ← pausa de 20 s funcionou
  [hook 25306ms] main echo main-2 -> deny
  [25317ms] user … [tool_result#toolu_01Xt…(erro):"PreToolUse:Bash hook error: Parado pelo usuário via Escritório."]
  [hook 28801ms] sub:spike-g9:ad151a5de7f3d60a7 echo sub-1 -> additionalContext
  [30942ms] assistant parent=toolu_01Rw… agent_id=ad151a5de7f3d60a7 [text:"O comando `echo sub-1` retornou `sub-1`. KIWI."]
  ```
  O `additionalContext` foi entregue só ao subagente (filtro por `input.agent_id`) e ele reagiu (KIWI). O `deny` com motivo fixo
  bloqueou a chamada; o agente principal não tentou de novo e seguiu o plano ("Passo 2 foi bloqueado por um hook").
- Timeout: o callback **tem timeout**. Padrão de 600 s para `PreToolUse` (doc de hooks do SDK: "600 seconds for most
  events"); `HookCallbackMatcher.timeout` (segundos) muda o valor. Teste com `timeout: 3` e o callback segurando 10 s:
  ```
  [timeout] [{"event":"called","at_ms":2545},{"event":"signal-abort","at_ms":5549},
             {"event":"tool_result","at_ms":5553,"is_error":true,"content":"PreToolUse hook did not respond before its
              timeout (host client may be unreachable). The tool call was not executed; …"}, …]
  ```
  Ao estourar, o `signal` do callback é abortado e a ferramenta **não é executada** (falha fechada, diferente do hook `command`,
  em que o timeout não bloqueia). O `deny` tardio devolvido depois foi descartado.
- Payload: `../payloads/sdk/sdk-hook-callback-PreToolUse.json`. Log: `evidencias/g9-sdk-hooks.jsonl`.
- Impacto: base da O2 para subagentes hospedados confirmada (mensagem por `additionalContext` filtrada por `agent_id`, pausa
  segurando o callback, parada por `deny`). A pausa máxima hospedada deve ficar abaixo do `timeout` do matcher; ao estourar, a
  ferramenta é negada (o host deve liberar antes, com `{}`). O texto do `deny` chega ao modelo prefixado por
  `PreToolUse:Bash hook error:`.
