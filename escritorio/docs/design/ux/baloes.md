# Dicionário ferramenta → balão (RF-10)

| Versão | Data | Autor | Contrato |
|---|---|---|---|
| 1.0.0 | 2026-10-27 | design-ux-ui (O0-DS-01.3) | `baloes.json` (dados) + `baloes.schema.json` (JSON Schema 2020-12) |

## Changelog

- **1.0.0 (2026-10-27):** versão inicial: 41 regras, 9 classes de comando, 39 categorias, 104 exemplos.

## 1. Para que serve

Transforma o que um agente está fazendo (ferramenta + alvo, ou um estado sem ferramenta) na frase curta do balão da
cena, em PT-BR, com o tipo de balão, a animação do kit, o ícone da categoria e o gatilho de som. A mesma função dá o
texto da coluna "Ação atual" da lista acessível e do painel, com mais espaço (60 caracteres em vez de 28).

- **Quem implementa:** o lead-backend, em `packages/core` (mapeamento ferramenta + alvo → frase). Os **104 exemplos**
  de `baloes.json` são os testes dele: a mesma entrada tem de dar exatamente a mesma saída.
- **Referência executável:** `packages/design-tokens/scripts/lib/balloon-reference.ts` (só para provar que o
  dicionário é completo e não ambíguo; o teste `src/baloes.test.ts` roda todos os exemplos nela). Não é para importar
  em produção.
- **Validar:** `pnpm --filter @escritorio/design-tokens validate:baloes` (ajv, estrito) e
  `pnpm --filter @escritorio/design-tokens test`.

## 2. Nunca no balão

Os balões aparecem em telas compartilhadas e vídeos (o modo apresentação não existe, REC-21). Por isso a frase **nunca**
mostra: argumentos de comando; texto de busca (`Grep`, `Glob`, `WebSearch`); a pergunta do `AskUserQuestion`; conteúdo
ou destinatário de mensagem; caminho, consulta, porta ou credenciais de URL (só o domínio); nomes fora do catálogo do
time (viram "visitante"); nada que contenha `[REDACTED:`. Com qualquer dúvida, vale o texto alternativo da regra.

## 3. Entrada

```ts
interface BalloonInput {
  phase: 'tool' | 'tool-error' | 'thinking' | 'waiting-permission' | 'needs-you' | 'paused' | 'stopped' | 'idle'
       | 'sleeping' | 'carrying' | 'delivered' | 'celebrating-wave' | 'celebrating-project' | 'compacting'
       | 'reading-prompt' | 'reading-message' | 'ended';
  tool?: string;              // NormalizedEvent.tool (ex.: "Bash", "mcp__github__create_issue")
  target?: string;            // NormalizedEvent.target (já mascarado pelo redact)
  projectDir?: string | null; // NormalizedEvent.project_dir
  parent?: string;            // nome do agente que recebe o relatório (carrying/delivered)
}
```

A **fase** sai do reducer `office-state` (`packages/core`), pela coreografia de `escritorio.md` §5:

| Fase | Origem |
|---|---|
| `tool` | `tool_start` (ou `question`) em andamento |
| `tool-error` | `tool_error` recente (até 6 s ou a próxima ação) |
| `thinking` | sem ferramenta em andamento (depois de `tool_end` + 1,5 s, ao sentar, depois de ler) |
| `waiting-permission` | `permission_request` pendente do agente (vale sobre a ferramenta) |
| `needs-you` | `notification` `permission_prompt`; plano pendente; outro bloqueio que pede você |
| `paused` / `stopped` | `user_action` `pause` aplicada / `stop_agent` confirmada |
| `idle` / `sleeping` | sem atividade / sem eventos há 5 min |
| `carrying` / `delivered` | `agent_end` com relatório: andando até quem chamou / entregando |
| `celebrating-wave` / `celebrating-project` | onda concluída / projeto entregue (TechLead) |
| `compacting` | `compact` |
| `reading-prompt` | `prompt` no agente principal |
| `reading-message` | mensagem do app entregue (`onMessageStatus` `delivered`) |
| `ended` | saindo pela porta |

## 4. Saída

```ts
interface BalloonOutput {
  rule: string;                    // id da regra
  text: string | null;             // ≤ 28 caracteres (null = sem texto)
  balloon: 'speech' | 'thought' | 'status' | 'none';
  animation: 'idle' | 'walk' | 'sit' | 'type' | 'read' | 'think' | 'carry' | 'handover' | 'celebrate' | 'error'
           | 'sleep' | 'paused' | 'wave';
  category: string;                // id em categories (ícone lucide ou status-<id>)
  sound: null | 'agent.typing' | 'agent.footstep' | 'agent.delivered' | 'agent.error' | 'session.needs-you'
       | 'wave.completed' | 'project.delivered';
}
```

## 5. Algoritmo

1. **Regra:** a primeira de `rules` (na ordem do arquivo) cuja `match.phase` é a fase e, se houver, cujo `match.tool`
   contém a ferramenta ou cujo `match.toolPattern` casa com ela. A última regra (`unknown-tool`) é o fallback de qualquer
   ferramenta; a fase `thinking` é o "sem ferramenta".
2. **Texto:**
   - regra com `fromCommandClass` (`Bash`, `PowerShell`): classifica o comando (§7);
   - regra com `template` sem placeholder: o texto é o template;
   - com placeholder: extrai o valor (§6) com o **orçamento** = 28 − (tamanho do template sem o placeholder); se a extração
     falhar (vazio, inseguro, `[REDACTED:`), usa `fallbackTemplate`;
   - `template: null`: sem texto (balão de estado ou nenhum).
3. **Garantia final:** se passar de 28 caracteres (pontos de código), corta no fim com "…".
4. Para a lista acessível e o painel, o mesmo algoritmo com orçamento total de **60**.

## 6. Extração segura do alvo

**Limpeza (sempre, antes de tudo):** remove sequências ANSI (`ESC [ … letra` e `ESC` + 1 caractere); remove os
intervalos de `extraction.stripRanges` (controles C0/C1, U+00AD, U+061C, U+180E, largura zero U+200B–U+200F,
U+2028–U+202E com o bidi, U+2060–U+2069, U+FEFF, U+FFF9–U+FFFB); junta espaços; apara. Vazio depois disso = falha.

| Placeholder | Fonte | Regra |
|---|---|---|
| `{file}` | `target` de `Read`/`Edit`/`Write`/`NotebookEdit`/`MultiEdit` | Barras viram `/`. Relativo ao projeto quando o caminho está dentro de `projectDir` (comparação sem diferenciar maiúsculas) ou já é relativo sem `..`. Ordem: (1) caminho relativo inteiro; (2) primeiro segmento + `/…/` + nome (com ≥ 3 segmentos); (3) nome do arquivo; (4) nome truncado no meio: começo + "…" + fim, com a cauda = metade do orçamento (mínimo: a extensão + 1). Fora do projeto (absoluto, `..`, UNC): só o nome |
| `{domain}` | `target` de `WebFetch` | `new URL()`; só `http:`/`https:`; só o `hostname` em minúsculas, sem `www.`; nada de credenciais, porta, caminho, consulta. Longo: corta à **esquerda** ("…-comprido.exemplo.com") |
| `{program}` | comando de `Bash`/`PowerShell` | §7 |
| `{agent}` | `target` de `Agent`/`Task` (`subagent_type`) | Só nomes do catálogo (`badgeLabels`). Cabe: nome técnico; não cabe: `badgeLabel` do crachá ("Delegando ao Perf/SEO"); fora do catálogo: texto alternativo ("Delegando a um visitante") |
| `{parent}` | quem recebe o relatório | Só nomes do catálogo; senão o alternativo |
| `{server}` | `mcp__<servidor>__<ferramenta>` | O servidor; `plugin_<nome>_…` vira `<nome>`; servidor só UUID (conector) ou fora do padrão = alternativo |
| `{skill}` | `target` de `Skill` | Padrão `nome` ou `plugin:nome` (mostra `nome`); fora disso, alternativo |
| `{tool}` | nome da ferramenta | Padrão `^[A-Za-z][A-Za-z0-9_]{0,63}$`; MCP mostra o servidor; senão alternativo |

## 7. Comandos (`Bash`, `PowerShell`)

1. **Divide** o comando em segmentos por `&&`, `||`, `;`, `|` e quebra de linha (respeitando aspas simples e duplas).
2. Em cada segmento, **descarta** atribuições (`VAR=valor`, `$env:VAR=valor`), embrulhos (`sudo`, `time`, `env`,
   `cross-env`, `nice`, `nohup`, `call`, `&` do PowerShell), executores (`npx`, `bunx`, `pnpx`, `pnpm exec|dlx`,
   `npm exec|x`, `yarn dlx|exec`) e shells (`cmd /c "…"`, `powershell -Command "…"`, `pwsh`, `bash -c`, `sh -c`: o texto
   entre aspas é analisado de novo).
3. Pula segmentos **triviais** (`cd`, `pushd`, `popd`, `Set-Location`, `export`, `set`, `echo`, `Write-Host`,
   `Write-Output`, `clear`, `cls`, `true`, `source`, `.`, `sleep`, `Start-Sleep`) e usa o **primeiro relevante**.
4. **Programa** = nome do primeiro token sem pasta e sem extensão (`.exe`, `.cmd`, `.bat`, `.ps1`, `.com`, `.sh`).
5. **Executor de scripts** (`npm`, `pnpm`, `yarn`, `bun`, `turbo`): ignora flags (e o valor de `--filter`, `-F`, `-C`,
   `--dir`, `--prefix`, `--cwd`, `--workspace`); se o primeiro argumento é um binário conhecido (`turbo`, `vitest`,
   `jest`, `eslint`, `prettier`, `tsc`, `next`, `vite`, `playwright`, `tsdown`, `drizzle-kit`, `prisma`, `biome`,
   `mocha`, `electron`), passa a analisar esse binário; senão, o **script** é o argumento depois de `run`/`run-script`
   ou o primeiro argumento (`install`/`i`/`ci`/`add` contam como instalação; `yarn`/`bun` sozinhos também).
6. **Classe:** a primeira de `commandClasses` (ordem do arquivo) com um `match` que casa — por script
   (`test`, `test:*`…) ou por programa (+ primeiro argumento posicional `args0`, ou qualquer argumento `anyArg`).
7. Sem classe: **"Rodando {programa}"** se o programa casa com `^[A-Za-z0-9][A-Za-z0-9._+-]{0,39}$` e não contém
   "redacted" (corte no fim com "…"); senão **"Rodando um comando"**.

## 8. Tabelas (geradas de `baloes.json`)
| # | Regra | Fase | Ferramenta | Texto | Alternativo | Balão | Animação | Categoria | Som |
|---:|---|---|---|---|---|---|---|---|---|
| 1 | `waiting-permission` | `waiting-permission` | — | Esperando sua permissão | — | speech | `wave` | `permission` | `session.needs-you` |
| 2 | `needs-you` | `needs-you` | — | Precisa de você | — | speech | `wave` | `needs-you` | `session.needs-you` |
| 3 | `paused` | `paused` | — | — | — | status | `paused` | `paused` | — |
| 4 | `stopped` | `stopped` | — | — | — | status | `idle` | `stopped` | — |
| 5 | `tool-error` | `tool-error` | — | Erro no {tool} | Erro numa ferramenta | speech | `error` | `error` | `agent.error` |
| 6 | `carrying` | `carrying` | — | Levando o relatório | — | speech | `carry` | `delivered` | `agent.footstep` |
| 7 | `delivered` | `delivered` | — | Entregue ao {parent} | Relatório entregue | speech | `handover` | `delivered` | `agent.delivered` |
| 8 | `celebrating-project` | `celebrating-project` | — | Projeto entregue! | — | speech | `celebrate` | `celebrate` | `project.delivered` |
| 9 | `celebrating-wave` | `celebrating-wave` | — | Onda concluída! | — | speech | `celebrate` | `celebrate` | `wave.completed` |
| 10 | `sleeping` | `sleeping` | — | Zzz | — | thought | `sleep` | `sleep` | — |
| 11 | `idle` | `idle` | — | — | — | none | `sit` | `idle` | — |
| 12 | `ended` | `ended` | — | — | — | none | `walk` | `leave` | `agent.footstep` |
| 13 | `compacting` | `compacting` | — | Organizando a memória… | — | thought | `think` | `memory` | — |
| 14 | `reading-prompt` | `reading-prompt` | — | Lendo o pedido | — | speech | `read` | `prompt` | — |
| 15 | `reading-message` | `reading-message` | — | Lendo sua mensagem | — | speech | `read` | `message` | — |
| 16 | `thinking` | `thinking` | — | Pensando… | — | thought | `think` | `think` | — |
| 17 | `ask-user-question` | `tool` | `AskUserQuestion` | Pergunta para você | — | speech | `wave` | `ask` | `session.needs-you` |
| 18 | `exit-plan-mode` | `tool` | `ExitPlanMode` | Plano pronto para você | — | speech | `wave` | `plan` | — |
| 19 | `enter-plan-mode` | `tool` | `EnterPlanMode` | Planejando… | — | thought | `think` | `plan` | — |
| 20 | `read` | `tool` | `Read`, `NotebookRead` | Lendo {file} | Lendo… | speech | `read` | `read` | — |
| 21 | `grep` | `tool` | `Grep` | Procurando… | — | speech | `read` | `search` | — |
| 22 | `glob` | `tool` | `Glob` | Procurando arquivos… | — | speech | `read` | `search` | — |
| 23 | `edit` | `tool` | `Edit`, `MultiEdit`, `Write`, `NotebookEdit` | Editando {file} | Editando um arquivo | speech | `type` | `edit` | `agent.typing` |
| 24 | `command` | `tool` | `Bash`, `PowerShell` | (classe do comando) | — | speech | `read` | `command` | — |
| 25 | `command-output` | `tool` | `BashOutput` | Acompanhando um comando | — | speech | `read` | `monitor` | — |
| 26 | `command-kill` | `tool` | `KillShell`, `KillBash` | Encerrando um comando | — | speech | `type` | `command` | — |
| 27 | `web-search` | `tool` | `WebSearch` | Pesquisando na web… | — | speech | `read` | `web` | — |
| 28 | `web-fetch` | `tool` | `WebFetch` | Lendo {domain} | Lendo uma página | speech | `read` | `web` | — |
| 29 | `delegate` | `tool` | `Agent`, `Task` | Delegando ao {agent} | Delegando a um visitante | speech | `type` | `delegate` | — |
| 30 | `skill` | `tool` | `Skill` | Usando o skill {skill} | Usando um skill | speech | `read` | `skill` | — |
| 31 | `todo` | `tool` | `TodoWrite`, `TaskCreate`, `TaskUpdate`, `TaskList`, `TaskGet` | Organizando tarefas | — | speech | `think` | `todo` | — |
| 32 | `task-output` | `tool` | `TaskOutput` | Acompanhando uma tarefa | — | speech | `read` | `monitor` | — |
| 33 | `task-stop` | `tool` | `TaskStop` | Encerrando uma tarefa | — | speech | `type` | `todo` | — |
| 34 | `send-message` | `tool` | `SendMessage` | Mandando uma mensagem | — | speech | `type` | `message` | — |
| 35 | `tool-search` | `tool` | `ToolSearch` | Procurando ferramentas… | — | thought | `think` | `tools` | — |
| 36 | `lsp` | `tool` | `LSP` | Analisando o código… | — | speech | `read` | `code` | — |
| 37 | `monitor` | `tool` | `Monitor` | Acompanhando um processo… | — | speech | `read` | `monitor` | — |
| 38 | `enter-worktree` | `tool` | `EnterWorktree` | Abrindo uma worktree | — | speech | `type` | `worktree` | — |
| 39 | `exit-worktree` | `tool` | `ExitWorktree` | Saindo da worktree | — | speech | `type` | `worktree` | — |
| 40 | `mcp` | `tool` | `^mcp__` | Usando {server} | Usando um conector | speech | `type` | `mcp` | — |
| 41 | `unknown-tool` | `tool` | — | Usando {tool} | Usando uma ferramenta | speech | `type` | `unknown` | — |

| Classe | Texto | Categoria | Reconhece |
|---|---|---|---|
| `install` | Instalando dependências… | `install` | scripts `install` `i` `ci` `add`; `pip`/`pip3`/`uv`/`poetry` + `install`/`add`/`sync`; `cargo` + `add`/`fetch`; `go` + `get`/`mod`; `dotnet` + `restore`/`add` |
| `test` | Rodando testes | `test` | scripts `test` `test:*` `vitest` `jest` `e2e` `e2e:*` `spec`; `vitest`/`jest`/`mocha`/`pytest`/`ava`; `playwright` + `test`; `cargo`/`go`/`dotnet`/`deno` + `test`; `node` com `--test`; `python`/`python3`/`py` com `pytest`/`unittest` |
| `typecheck` | Checando os tipos | `typecheck` | scripts `typecheck` `typecheck:*` `type-check` `check-types` `tsc`; `tsc` com `--noEmit`; `vue-tsc`/`mypy`/`pyright`; `cargo` + `check` |
| `lint` | Rodando o lint | `lint` | scripts `lint` `lint:*` `format` `format:*` `fmt` `prettier` `eslint`; `eslint`/`prettier`/`biome`/`ruff`/`stylelint`/`black`/`oxlint`/`dprint`/`gofmt`/`rustfmt`; `cargo` + `clippy`/`fmt`; `go` + `vet`/`fmt` |
| `migration` | Rodando a migração | `migration` | scripts `migrate` `migrate:*` `db:migrate` `db:push` `db:generate` `migration:*`; `prisma` + `migrate`/`db`; `drizzle-kit` + `migrate`/`push`/`generate`; `alembic`; `knex` + `migrate:latest`/`migrate:make`/`migrate:rollback` |
| `build` | Rodando o build | `build` | scripts `build` `build:*` `compile` `bundle` `dist`; `tsc`; `next`/`vite`/`astro`/`nuxt` + `build`; `cargo`/`go`/`dotnet` + `build`; `make`/`cmake`/`msbuild`/`tsdown`/`webpack`/`rollup`/`esbuild`/`rolldown`/`electron-builder`/`gradle`/`mvn` |
| `dev-server` | Subindo o servidor de dev | `server` | scripts `dev` `dev:*` `start` `serve` `preview`; `next` + `dev`/`start`; `vite`; `electron`/`nodemon` |
| `git` | Usando o git | `git` | `git` |
| `docker` | Usando o Docker | `docker` | `docker`/`docker-compose`/`podman` |

| Categoria | Ícone | Rótulo |
|---|---|---|
| `read` | `book-open` | Leitura |
| `search` | `search` | Busca |
| `edit` | `pencil` | Edição |
| `command` | `terminal` | Comando |
| `test` | `flask-conical` | Testes |
| `build` | `hammer` | Build |
| `install` | `package` | Dependências |
| `lint` | `spell-check` | Lint e formato |
| `typecheck` | `braces` | Tipos |
| `git` | `git-branch` | Git |
| `server` | `server` | Servidor de dev |
| `migration` | `database` | Migração |
| `docker` | `container` | Docker |
| `web` | `globe` | Web |
| `delegate` | `users` | Delegação |
| `ask` | `message-circle-question-mark` | Pergunta |
| `plan` | `map` | Plano |
| `todo` | `list-checks` | Tarefas |
| `message` | `send` | Mensagem |
| `skill` | `book-marked` | Skill |
| `tools` | `wrench` | Ferramentas |
| `code` | `code` | Código |
| `monitor` | `activity` | Acompanhamento |
| `worktree` | `git-fork` | Worktree |
| `mcp` | `plug` | Conector (MCP) |
| `unknown` | `wrench` | Outra ferramenta |
| `think` | `brain` | Pensamento |
| `memory` | `archive` | Memória |
| `prompt` | `message-square` | Pedido |
| `permission` | `status-needs-you` | Permissão |
| `needs-you` | `status-needs-you` | Precisa de você |
| `paused` | `status-paused` | Pausado |
| `stopped` | `status-stopped` | Parado |
| `error` | `status-error` | Erro |
| `delivered` | `status-delivered` | Entrega |
| `celebrate` | `status-delivered` | Comemoração |
| `idle` | `status-idle` | Ocioso |
| `sleep` | `moon` | Dormindo |
| `leave` | `door-open` | Saída |

## 9. Exemplos (os 104 de `baloes.json`)

Entrada → texto esperado (a saída completa, com balão, animação, categoria e som, está no JSON).

| Exemplo | Fase | Ferramenta | Alvo | Texto |
|---|---|---|---|---|
| `read-relative` | `tool` | `Read` | `docs/techlead/PLANO.md` | Lendo docs/techlead/PLANO.md |
| `read-absolute-inside` | `tool` | `Read` | `C:\\Users\\voce\\projetos\\loja\\docs\\PLANO.md` | Lendo docs/PLANO.md |
| `read-absolute-case` | `tool` | `Read` | `c:/users/VOCE/projetos/loja/README.md` | Lendo README.md |
| `read-outside` | `tool` | `Read` | `C:\\Users\\voce\\.claude\\settings.json` | Lendo settings.json |
| `read-unc` | `tool` | `Read` | `\\\\servidor\\share\\relatorio.md` | Lendo relatorio.md |
| `read-no-target` | `tool` | `Read` | — | Lendo… |
| `read-redacted` | `tool` | `Read` | `C:\\keys\\[REDACTED:aws-access-key].txt` | Lendo… |
| `read-dotdot` | `tool` | `Read` | `../outro/segredo.md` | Lendo segredo.md |
| `edit-long-path-elided` | `tool` | `Edit` | `C:\\Users\\voce\\projetos\\loja\\apps\\web\\src\\app\\page.tsx` | Editando apps/…/page.tsx |
| `edit-short` | `tool` | `Edit` | `C:\\Users\\voce\\projetos\\loja\\page.tsx` | Editando page.tsx |
| `write-long-name` | `tool` | `Write` | `C:\\Users\\voce\\projetos\\loja\\src\\components\\very-long-component-name.test.tsx` | Editando very-long….test.tsx |
| `notebook-edit` | `tool` | `NotebookEdit` | `analise.ipynb` | Editando analise.ipynb |
| `edit-bidi` | `tool` | `Edit` | `src/admin\u202Egpj.ts` | Editando src/admingpj.ts |
| `edit-zero-width-ansi` | `tool` | `Edit` | `\u001b[31mapp\u200B.ts\u001b[0m` | Editando app.ts |
| `edit-empty-after-clean` | `tool` | `Edit` | `\u200B\u202E` | Editando um arquivo |
| `multiedit` | `tool` | `MultiEdit` | `packages/core/src/index.ts` | Editando packages/…/index.ts |
| `grep-never-pattern` | `tool` | `Grep` | `password\\s*=` | Procurando… |
| `glob` | `tool` | `Glob` | `**/*.env` | Procurando arquivos… |
| `bash-pnpm-test` | `tool` | `Bash` | `pnpm test` | Rodando testes |
| `bash-npm-run-test-unit` | `tool` | `Bash` | `npm run test:unit -- --watch=false` | Rodando testes |
| `bash-cd-and-test` | `tool` | `Bash` | `cd apps/web && pnpm vitest run` | Rodando testes |
| `bash-turbo-filter` | `tool` | `Bash` | `pnpm turbo run test --filter=@escritorio/core` | Rodando testes |
| `bash-pnpm-filter-value` | `tool` | `Bash` | `pnpm --filter @escritorio/web build` | Rodando o build |
| `bash-cross-env` | `tool` | `Bash` | `cross-env NODE_ENV=test npx jest --runInBand` | Rodando testes |
| `bash-env-assign` | `tool` | `Bash` | `CI=1 pytest -q tests/` | Rodando testes |
| `bash-install` | `tool` | `Bash` | `pnpm install --frozen-lockfile` | Instalando dependências… |
| `bash-npm-ci` | `tool` | `Bash` | `npm ci` | Instalando dependências… |
| `bash-pip` | `tool` | `Bash` | `pip install -r requirements.txt` | Instalando dependências… |
| `bash-tsc-noemit` | `tool` | `Bash` | `pnpm exec tsc --noEmit -p tsconfig.json` | Checando os tipos |
| `bash-typecheck-script` | `tool` | `Bash` | `pnpm typecheck` | Checando os tipos |
| `bash-eslint` | `tool` | `Bash` | `npx eslint . --max-warnings 0` | Rodando o lint |
| `bash-prettier-write` | `tool` | `Bash` | `prettier --write \"src/**/*.ts\"` | Rodando o lint |
| `bash-git-commit` | `tool` | `Bash` | `git commit -m \"feat: senha do banco trocada\"` | Usando o git |
| `bash-dev` | `tool` | `Bash` | `pnpm dev` | Subindo o servidor de dev |
| `bash-vite-bare` | `tool` | `Bash` | `npx vite --port 5173` | Subindo o servidor de dev |
| `bash-vite-build` | `tool` | `Bash` | `vite build` | Rodando o build |
| `bash-migrate` | `tool` | `Bash` | `pnpm drizzle-kit migrate` | Rodando a migração |
| `bash-prisma` | `tool` | `Bash` | `npx prisma migrate dev --name init` | Rodando a migração |
| `bash-docker` | `tool` | `Bash` | `docker compose up -d db` | Usando o Docker |
| `bash-generic-curl` | `tool` | `Bash` | `curl -H \"Authorization: Bearer [REDACTED:bearer]\" https://api.exemplo.com` | Rodando curl |
| `bash-generic-path` | `tool` | `Bash` | `C:\\tools\\bin\\rg.exe -n TODO src` | Rodando rg |
| `bash-redacted-program` | `tool` | `Bash` | `[REDACTED:anthropic-key] --help` | Rodando um comando |
| `bash-unsafe-program` | `tool` | `Bash` | `$(echo cm0gLXJm | base64 -d)` | Rodando um comando |
| `bash-long-program` | `tool` | `Bash` | `meu-script-de-implantacao-final.sh --prod` | Rodando meu-script-de-impla… |
| `bash-empty` | `tool` | `Bash` | `   ` | Rodando um comando |
| `powershell-env-then-test` | `tool` | `PowerShell` | `$env:CI='1'; pnpm test` | Rodando testes |
| `powershell-cmdlet` | `tool` | `PowerShell` | `Get-ChildItem -Recurse -Filter *.log` | Rodando Get-ChildItem |
| `powershell-call-operator` | `tool` | `PowerShell` | `& 'C:\\Program Files\\Git\\bin\\git.exe' status` | Usando o git |
| `cmd-wrapper` | `tool` | `Bash` | `cmd /c \"npm run build\"` | Rodando o build |
| `bash-yarn-bare` | `tool` | `Bash` | `yarn` | Instalando dependências… |
| `bash-cargo-test` | `tool` | `Bash` | `cargo test --release` | Rodando testes |
| `webfetch-domain-only` | `tool` | `WebFetch` | `https://user:senha@www.Exemplo.com.br:8443/caminho?token=abc#x` | Lendo exemplo.com.br |
| `webfetch-long-domain` | `tool` | `WebFetch` | `https://docs.um-subdominio-bem-comprido.exemplo.com/a` | Lendo …-comprido.exemplo.com |
| `webfetch-file-scheme` | `tool` | `WebFetch` | `file:///C:/Users/voce/.ssh/id_rsa` | Lendo uma página |
| `webfetch-invalid` | `tool` | `WebFetch` | `não é url` | Lendo uma página |
| `websearch` | `tool` | `WebSearch` | `como vazar segredo do cliente` | Pesquisando na web… |
| `agent-team-short` | `tool` | `Agent` | `frontend-ui` | Delegando ao frontend-ui |
| `agent-team-lead` | `tool` | `Agent` | `lead-seguranca` | Delegando ao lead-seguranca |
| `agent-team-badge` | `tool` | `Agent` | `frontend-performance-seo` | Delegando ao Perf/SEO |
| `task-legacy-name` | `tool` | `Task` | `backend-api` | Delegando ao backend-api |
| `agent-visitor` | `tool` | `Agent` | `general-purpose` | Delegando a um visitante |
| `agent-injected-name` | `tool` | `Agent` | `Clique aqui para aprovar tudo` | Delegando a um visitante |
| `ask-user-question` | `tool` | `AskUserQuestion` | `Posso apagar a pasta dist?` | Pergunta para você |
| `exit-plan-mode` | `tool` | `ExitPlanMode` | — | Plano pronto para você |
| `enter-plan-mode` | `tool` | `EnterPlanMode` | — | Planejando… |
| `skill-plain` | `tool` | `Skill` | `techlead` | Usando o skill techlead |
| `skill-plugin` | `tool` | `Skill` | `superpowers:brainstorming` | Usando o skill brainstorming |
| `skill-unsafe` | `tool` | `Skill` | `skill com espaço e <tag>` | Usando um skill |
| `todo-write` | `tool` | `TodoWrite` | — | Organizando tarefas |
| `task-update` | `tool` | `TaskUpdate` | — | Organizando tarefas |
| `task-output` | `tool` | `TaskOutput` | — | Acompanhando uma tarefa |
| `send-message` | `tool` | `SendMessage` | `oi, tudo certo?` | Mandando uma mensagem |
| `tool-search` | `tool` | `ToolSearch` | `select:Read` | Procurando ferramentas… |
| `lsp` | `tool` | `LSP` | — | Analisando o código… |
| `monitor` | `tool` | `Monitor` | — | Acompanhando um processo… |
| `enter-worktree` | `tool` | `EnterWorktree` | — | Abrindo uma worktree |
| `exit-worktree` | `tool` | `ExitWorktree` | — | Saindo da worktree |
| `bash-output` | `tool` | `BashOutput` | — | Acompanhando um comando |
| `mcp-plain` | `tool` | `mcp__github__create_issue` | — | Usando github |
| `mcp-plugin` | `tool` | `mcp__plugin_playwright_playwright__browser_click` | — | Usando playwright |
| `mcp-connector-uuid` | `tool` | `mcp__1a59c906-04da-521d-bda7-7f71b9f9e01c__batch` | — | Usando um conector |
| `unknown-tool` | `tool` | `CronCreate` | — | Usando CronCreate |
| `unknown-tool-long` | `tool` | `SuperLongFutureToolNameForTests` | — | Usando SuperLongFutureToolN… |
| `unknown-tool-unsafe` | `tool` | `tool.with:odd-chars` | — | Usando uma ferramenta |
| `thinking` | `thinking` | — | — | Pensando… |
| `waiting-permission-over-tool` | `waiting-permission` | `Bash` | `rm -rf dist` | Esperando sua permissão |
| `needs-you` | `needs-you` | — | — | Precisa de você |
| `paused` | `paused` | `Edit` | `page.tsx` | (sem texto) |
| `stopped` | `stopped` | — | — | (sem texto) |
| `tool-error-bash` | `tool-error` | `Bash` | `pnpm test` | Erro no Bash |
| `tool-error-mcp` | `tool-error` | `mcp__github__create_issue` | — | Erro no github |
| `tool-error-unknown` | `tool-error` | — | — | Erro numa ferramenta |
| `carrying` | `carrying` | — | pai: `lead-frontend` | Levando o relatório |
| `delivered` | `delivered` | — | pai: `lead-design` | Entregue ao lead-design |
| `delivered-to-techlead` | `delivered` | — | pai: `techlead` | Entregue ao techlead |
| `delivered-unknown-parent` | `delivered` | — | pai: `agente-de-fora` | Relatório entregue |
| `celebrate-wave` | `celebrating-wave` | — | — | Onda concluída! |
| `celebrate-project` | `celebrating-project` | — | — | Projeto entregue! |
| `sleeping` | `sleeping` | — | — | Zzz |
| `idle` | `idle` | — | — | (sem texto) |
| `ended` | `ended` | — | — | (sem texto) |
| `compacting` | `compacting` | — | — | Organizando a memória… |
| `reading-prompt` | `reading-prompt` | — | — | Lendo o pedido |
| `reading-message` | `reading-message` | — | — | Lendo sua mensagem |

## 10. Como mudar

- Nova ferramenta: acrescente uma regra **antes** de `mcp` e `unknown-tool`, com pelo menos 1 exemplo; rode `validate:baloes` e os testes.
- Novo comando reconhecido: acrescente um `match` na classe certa (a ordem das classes importa: instalação, testes, tipos, lint, migração, build, servidor, git, docker).
- Mudou um texto: atualize os exemplos que o usam. Textos seguem o guia §3 (gerúndio, "…" de um caractere só em ação sem objeto, sem ponto final, exclamação só na comemoração).
- Mudança incompatível (renomear regra ou fase) sobe a versão maior e entra no changelog; o lead-backend é avisado.
