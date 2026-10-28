# Pedidos da O2-BE-03d (lead-backend #7) — contratos e arquivos de outras áreas

Conforme `docs/techlead/tarefas/_regras-paralelo.md` §3: nada abaixo foi alterado por esta tarefa; o techlead roteia.

## 1. Contratos (`packages/contracts`, lead-backend dono do contrato)

| # | O quê | Por quê | Proposta |
|---|---|---|---|
| 1.1 | `ProjectFolderInspectionSchema`: campo `complete: boolean` | Hoje o "incompleto" (chave desconhecida, linha executável cortada) fica só no main (`WeakSet` em `ipc/folders.ts`); o `createHostedSession` recusa, mas a UI ainda oferece "usar settings do projeto" | `complete` = `inspectionIsComplete`; a UI só oferece carregar com `complete: true` |
| 1.2 | Lista própria `executables: [{ file, key, command }]` e, em `mcpServers`, `command`/`args`/`url` mascarados | Hoje as configurações executáveis (`apiKeyHelper`, `statusLine`…) e a linha de cada MCP vão na lista `hooks` com `event` = chave (`statusLine`, `mcp:<nome>`), por falta de campo | Mover para os campos novos (v1.3, compatível) e tirar do `hooks` |
| 1.3 | SR-012 "oferecer corrigir" | O main já detecta pasta de dados com ACE ampla (`secrets/data-acl.ts`, `getDataAclFindings()`), mas não há canal para a UI | `getDataAclStatus()`, `fixDataAcl()` com confirmação nativa (REC-13), push `onDataAclChanged`. Proposta detalhada em `relatorios/O2-BE-03d.2-backend-api.md` |
| 1.4 | Docs: `docs/contratos/ipc.md` L-20 e `controle-pipe.md` §4/§5 | Parada de sessão agora é uma operação única (`stopSession`, persistida, nega agentes novos); truncada fica segura enquanto houver pausa na sessão; requisitos (a) e (b) do servidor real implementados | Atualizar o texto e o changelog (v0.4) |

## 2. lead-infra

| # | O quê | Proposta |
|---|---|---|
| 2.1 | `perfHook` (pedido O2-FE-02 P-1): o preload já lê `--escritorio-perf=1` de `process.argv` (`src/preload/shell-info.ts`); falta o main passar o argumento | Em `src/main/window.ts`, `webPreferences.additionalArguments: perfAdditionalArguments(process.env)` (importar de `../preload/shell-info.ts`, puro, sem Electron) |
| 2.2 | Preload no bundle | `shell-info.ts` não importa nada; o `index.cjs` continua só com `require("electron")` |

## 3. lead-seguranca (`docs/seguranca/threat-model.md`)
- **SR-047**: trocar "2 s" por "8 s para o lote (acima do `busy_timeout` de 5 s do SQLite; invariante travado em
  `ingest/watchdog.test.ts`)". Decisão do techlead.
- **SR-081**: allowlist padrão `code.claude.com` (único destino real nos textos do produto), lista vazia nega tudo,
  só porta padrão; fora dela, "copiar link".
- **SR-012**: implementado (proteção na criação, verificação na abertura); falta só a UI de "corrigir" (1.3).
- **SEC-008 (metade do app)**: `ctl.key` com dono = usuário, DACL protegida e rótulo `S:(ML;;NWNR;;;ME)`; o
  `utilityProcess` não escuta com token < Medium ou em AppContainer (`EXIT_TOKEN_REFUSED`).
- **SEC-007 (servidor)**: `truncated: true` → estado mais restritivo da sessão (provado com o exe real, 1,2 MB).
- **L-07** e **SR-103**: decisões no relatório (opção recomendada pelo threat model; sem mudança de código).

## 4. lead-frontend
- Só oferecer "usar settings do projeto" com `complete: true` (depois de 1.1); até lá, tratar `FOLDER_NOT_ALLOWED` do
  `createHostedSession`.
- `openExternal` → `HOST_NOT_ALLOWED` vai ficar comum (links de agente para fora de `code.claude.com`): oferecer
  "Copiar link".
- `server_down` com `code` `token_refused`, `key_label_failed`, `key_owner_mismatch`, `key_acl_weak`: texto próprio
  (com o lead-design).
- `QUEUE_FULL` (429) no `sendMessage`: "A fila deste agente está cheia".
