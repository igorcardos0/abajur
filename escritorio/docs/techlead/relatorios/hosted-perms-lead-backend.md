STATUS: APROVADO_COM_RESSALVAS
Tarefa: hosted-perms (correção rápida achada pelo usuário no app instalado) | Lead: lead-backend | Tipo: CORRECAO (feita pelo lead, sem delegação)

## Delegações

| Sub | Frente | Resultado |
|---|---|---|
| — | nenhuma (o briefing permitia "você mesmo ou 1 subagente"; escopo pequeno e acoplado) | — |

## 1. Leitura das pastas do time sem cartão (`~/.claude/time-dev` e `~/.claude/skills`)

**Causa.** As leituras do /techlead (82 referências a `C:/Users/igord/.claude/time-dev/...` e 3 a `.../skills/...` nos
prompts instalados) ficam fora da pasta do projeto. O CLI chamava o `canUseTool` para cada uma, o host montava um cartão sem
regra de sessão e o usuário aprovava uma por uma.

**Correção.** `buildQueryOptions` (`apps/desktop/src/session-host/options.ts`) passa ao SDK `allowedTools` com **só duas
regras de leitura**, montadas por `buildTeamReadRules` (`read-rules.ts`, novo):

```
Read(//c/Users/igord/.claude/time-dev/**)
Read(//c/Users/igord/.claude/skills/**)
```

- Pasta = `CLAUDE_CONFIG_DIR` quando definido (a mesma que o CLI usa), senão `%USERPROFILE%\.claude` (o home real, que é o
  `USERPROFILE` da allowlist do host). Os dois chegam ao host pela allowlist do SR-099; nada novo no ambiente.
- **`agents` fica de fora**: o time não lê `~/.claude/agents` (0 referências nos prompts; o CLI carrega as definições
  sozinho). Mínimo privilégio.
- **Nunca escrita**: só `Read(...)`. Edit/Write nessas pastas continuam pedindo (teste com o SDK de roteiro).
- **Nunca `settings.json`**: as regras cobrem só as duas subpastas; a raiz da configuração (`settings.json`,
  `.credentials.json`, `projects/`) e `~/.claude.json` ficam fora (teste: nenhuma regra cobre esses caminhos, nem
  `time-dev\..\settings.json`).
- **Por que não `additionalDirectories`**: uma pasta adicional vira pasta de trabalho, e em `acceptEdits`/`auto` o CLI edita
  pasta de trabalho sem perguntar. Isso liberaria escrita.
- **Nunca nome de ferramenta solto** em `allowedTools` (o SDK avisa: pularia o `canUseTool` da ferramenta inteira).
- Caminho que a regra não consegue nomear literalmente (perfil com parênteses ou vírgula, UNC, 8.3, glob) → **nenhuma regra**
  (volta o cartão de antes; falha segura). Espaços e acentos funcionam (`C:\Users\João Silva`).
- `describeQueryOptions` registra só a contagem (`allowedTools: 2`), nunca os caminhos (têm o nome do usuário).

**Semântica conferida no CLI embutido** (`claude.exe` 2.1.310 do `@anthropic-ai/claude-agent-sdk-win32-x64` 0.3.310, JS
embutido lido com `grep -a`; sem rodar o CLI, sem custo):
- no Windows, a regra `//c/a/b` tem raiz `C:\` e padrão gitignore `/a/b` (função de raiz das regras, ramo
  `s.match(/^\/[a-z]\//i)`); o caminho da chamada vira `/c/...` (só a letra da unidade em minúscula);
- regra de **allow** casa com a caixa exata do caminho (a comparação sem caixa só vale para deny/ask), e `<p>` e `<p>/**`
  cobrem `<p>` e o que está abaixo;
- o allow de leitura só vale se **todas** as grafias do caminho (links e junções resolvidos) estiverem cobertas: uma junção
  dentro de `skills` apontando para a raiz da configuração **não** libera `.credentials.json`;
- `--allowedTools` é separado por vírgula e espaço **fora** dos parênteses (por isso vírgula é recusada no caminho);
- regras de allow são checadas antes do modo, então valem em todos os modos (inclusive `auto` e `dontAsk`).

## 2. "Aprovar para esta sessão" quando o SDK não manda `permission_suggestions`

**Causa.** O host (`worker/interactions.ts`, `buildSessionRule`) só montava regra para Bash/PowerShell e WebFetch. Num `Read`
o cartão vinha sem `sessionRule`; o renderer mostrava o botão mesmo assim, o main respondia `CONFLICT` e o toast dizia
"Conflito com o estado atual. Este pedido não tem uma regra para a sessão. Aprove só desta vez ou negue."

**Correção (host).** O host monta a regra a partir do próprio pedido, venham ou não `suggestions` (que continuam nunca
usadas, SR-093):

| Ferramenta | Regra | `scope` |
|---|---|---|
| `Read` de arquivo comum | `Read(//c/.../arquivo)` — o arquivo exato | `read_file` |
| `Glob`/`Grep` com `path` de pasta | `Read(//c/.../pasta/**)` | `read_folder` |
| `Grep` com `path` de arquivo | `Read(//c/.../arquivo)` | `read_file` |
| Bash / PowerShell | o comando exato (como antes) | `command` |
| WebFetch | `domain:<host>` (como antes) | `domain` |
| Edit, Write, demais, `suppressAlwaysAllowRule` | nenhuma | — |

- Volta com `destination: 'session'`, só essa `PermissionUpdate`, e só com a confirmação que o main já exige: diálogo
  nativo C1 + `sessionRuleConfirmedByMain` (REC-13, SR-076, SR-077, SR-093); nenhum caminho de resposta mudou.
- **Sem regra** (só "aprovar uma vez"/"negar"): `Read` de **pasta** (uma regra "de arquivo" cobriria a pasta inteira);
  dentro de AppData (Roaming/Local, inclui a `ctl.key`); dentro da configuração do Claude fora das pastas do time (inclui
  `settings.json`, credenciais, transcripts) ou pasta que a contém; `~/.claude.json`; raiz de unidade; pasta que contém o
  perfil (`C:\Users`, `C:\Users\igord`); link ou junção no caminho (`lstat` + `realpath`: o CLI checaria a grafia resolvida,
  que a regra não nomeia); 8.3, ADS, UNC, caracteres de glob/regra; arquivo inexistente; sem `USERPROFILE`, nenhuma regra de
  leitura.
- O SDK de roteiro dos E2E (`worker/scripted-sdk.ts`) passou a reproduzir as regras de leitura (de sessão e de
  `allowedTools`), para o QA/frontend testarem o fluxo sem o SDK real.

**Contrato (v1.4, compatível).** `packages/contracts/src/ipc.ts`: `PendingInteraction.sessionRule` ganhou `scope?`
(`SESSION_RULE_SCOPES`: `command`, `domain`, `read_file`, `read_folder`) e `target?` (até 4.096: o comando, o domínio ou o
caminho Windows, mascarado). `IPC_CONTRACT_VERSION = '1.4'`. Semântica fixada: `sessionRule` presente = o cartão oferece o
botão; ausente = não oferece. `answerPermission` não mudou (o renderer continua sem poder mandar regra; travado em
`ipc-v1-4.test.ts`). Um cartão 1.3 continua válido. `apps/web` compila com o contrato novo (`tsc --noEmit`).

**Pedido ao frontend:** `docs/techlead/pedidos/hosted-session-approve.md` (formato exato, exemplos por `scope`, critérios).
O lead-frontend, rodando em paralelo, já consumiu exatamente esse formato a partir do working tree (relatório
`docs/techlead/relatorios/hosted-perms-lead-frontend.md`: botão só com `sessionRule`, textos por `scope`, fallback de
`CONFLICT` sem "Conflito com o estado atual").

## 3. `ctl.key` em texto puro ao lado do `ctl.key.sealed`

**Conferido: não é chave legada, e o app não deve apagá-la.** O arquivo em claro é o desenho (SR-167, `ctl-key.ts`):
- o cliente Rust `escritorio-hook-ctl.exe` lê a chave **em claro** do arquivo (`hook-common/src/config.rs`: `key_file` =
  `%LOCALAPPDATA%\Escritorio\ctl.key`; `escritorio-hook-ctl/src/main.rs:227` `read_key`, sem DPAPI);
- o `ctl.key.sealed` (DPAPI pelo `safeStorage`) é a fonte da verdade: a cada arranque o app compara e **regrava o arquivo em
  claro a partir da cópia selada** quando ele falta, está truncado ou difere (`restored_from_sealed`), sela uma chave em claro
  sem cópia selada (`resealed`) e reaplica DACL + rótulo quando uma versão antiga deixou sem (já coberto por
  `ctl-key.test.ts`: "loads the same key when raw and sealed agree", "restores…", "seals an existing raw key…", "a key
  written by an older version (no label) is relabeled on load").
- Apagar `ctl.key` quebraria o canal de controle dos hooks (`key-unreadable`): pausa, parada e mensagens às sessões
  externas.

**Estado real na máquina do usuário** (só metadados e ACL, conteúdo não lido):
- `C:\Users\igord\AppData\Local\Escritorio\ctl.key`: 32 bytes, criado 28/10/2026 16:23:51 (primeira abertura do app
  instalado: `backups`, `control`, `logs`, `spool` são do mesmo segundo); `ctl.key.sealed`: 100 bytes, 16:23:53. Não achei
  arquivo de 06:45.
- `icacls`: só `DESKTOP-ODVPI4P\igord:(F)`, sem herança, e `Rótulo Obrigatório\Nível Obrigatório Médio:(NW,NR)` — exatamente
  o SR-167.
- Nenhuma outra cópia em `%APPDATA%\Escritorio`, `%APPDATA%\Escritorio-dev` ou `%LOCALAPPDATA%\abajur-updater`.

**Sem mudança de código.** Tirar a chave em claro do disco exige redesenhar o cliente Rust (DPAPI no Rust ou outro canal de
entrega) — é `IMPLEMENTACAO` com revisão do lead-seguranca, não correção. Fica como decisão do techlead.

## Revisão (checklist da área, adaptado ao host do SDK)
- 11/11 itens aplicáveis ok: lint/typecheck/test; contrato válido e sincronizado (v1.4, doc + testes); validação de entrada
  em toda fronteira (caminho do pedido normalizado e validado antes de virar regra); autorização no servidor (o host monta a
  regra; o renderer não manda regra); nenhum estado em memória novo fora da sessão; logs sem caminho nem dado pessoal
  (`describeQueryOptions` só conta); testes unitários e de integração com o SDK de roteiro; nada fora do escopo alterado
  pelo backend.
- Não se aplicam: OpenAPI, Prisma, filas, health/shutdown (sem mudança nesses pontos).

## Correções feitas pelo lead (arquivos)
- `apps/desktop/src/session-host/read-rules.ts` (novo) — regras de leitura: pastas do time, regra de sessão de leitura,
  normalização literal de caminho, sonda de link/junção, política de lugares sem regra.
- `apps/desktop/src/session-host/read-rules.test.ts` (novo) — 81 casos (tabelas de recusa, `CLAUDE_CONFIG_DIR`, sonda numa
  pasta temporária com junção real).
- `apps/desktop/src/session-host/options.ts` (+ `options.test.ts`) — `allowedTools` com as regras do time; resumo conta as
  regras.
- `apps/desktop/src/session-host/worker/interactions.ts` (+ `interactions.test.ts`) — `buildSessionRule` devolve
  `{ rule, scope, target }`, leituras com `readRules`; cartão com `scope`/`target`.
- `apps/desktop/src/session-host/worker/host.ts` — `pathKind?` nas deps e `readRules` no broker.
- `apps/desktop/src/session-host/worker/scripted-sdk.ts` (+ `scripted-host.test.ts`) — regras de leitura no SDK de roteiro;
  fluxo completo: time sem cartão, aprovar leitura para a sessão, mesma leitura sem cartão, `settings.json` e `Write` com
  cartão sem regra.
- `packages/contracts/src/ipc.ts` (+ `ipc-v1-2.test.ts`, `ipc-v1-4.test.ts` novo) — contrato v1.4.
- Docs: `apps/desktop/src/session-host/README.md`, `docs/contratos/ipc.md` (1.4), `docs/seguranca/threat-model.md` (v1.3:
  SR-174 e SR-175, **a validar pelo lead-seguranca**), `docs/techlead/pedidos/hosted-session-approve.md`.

## Evidências finais (rodadas depois da última mudança de código)
- `pnpm --filter @escritorio/desktop lint` → limpo (0 avisos).
- `pnpm --filter @escritorio/desktop typecheck` → limpo (`tsc --noEmit` + `-p scripts`).
- `pnpm --filter @escritorio/desktop test --maxWorkers=4` → **126 arquivos ok, 2 pulados; 2.232 testes ok** (antes: 2.140).
- `pnpm --filter @escritorio/contracts test --maxWorkers=4` → **13 arquivos, 574 testes ok**; `lint` e `typecheck` do pacote
  limpos.
- `pnpm --filter @escritorio/web exec tsc --noEmit` → limpo (compatibilidade do contrato com o renderer).
- Observação: `pnpm --filter X lint typecheck test` numa linha passaria `typecheck test` como argumentos do `lint`; rodei os
  três scripts separados.
- Sem build (instrução). `~/.claude` real não foi alterado: os testes usam ambiente falso e pasta temporária; o real só foi
  listado (nomes e tipos de link).

## Contratos publicados/alterados
- `packages/contracts/src/ipc.ts` — IPC v1.4: `sessionRule.scope`/`target` opcionais, `SESSION_RULE_SCOPES`.
- `docs/contratos/ipc.md` — changelog 1.4 e `PendingInteraction`.
- `docs/seguranca/threat-model.md` — v1.3 com SR-174/SR-175 (acréscimo do backend; dono é o lead-seguranca).
- `docs/techlead/pedidos/hosted-session-approve.md` — pedido ao frontend.

## Pendências, riscos e dependências
1. **Verificação no app instalado** (não feita: exige build/instalador e uma sessão real com custo). Roteiro: "Novo projeto"
   → /techlead → as leituras de `time-dev`/`skills` não geram cartão; pedir a leitura de um arquivo fora do projeto → cartão
   com "Aprovar para esta sessão" → aprovar no C1 → a mesma leitura não pede de novo; `Write` em `time-dev` continua pedindo.
2. **Teste real do SDK não rodado** (`ABAJUR_SDK_REAL=1`): custa e escreve no `~/.claude` real. A semântica das regras foi
   lida no binário do CLI, não executada.
3. **lead-seguranca**: validar SR-174/SR-175 e a lista de lugares sem regra (AppData inteiro, configuração do Claude fora do
   time, `~/.claude.json`, pastas acima do perfil).
4. Limitações conhecidas (falha segura, volta o cartão): o modelo escrever o caminho com outra caixa (o allow do CLI casa
   com a caixa exata); `~/.claude` como junção; perfil com parênteses ou vírgula; leitura dentro de `%TEMP%` (fica em
   AppData\Local: só "aprovar uma vez").
5. **frontend**: concluir e revisar o pedido (já em andamento com o formato certo). **design**: `confirmacoes.md`/`console-sessao.md`
   ainda descrevem a regra como "montada pelo main" e só com exemplo de Bash; os textos de leitura podem entrar lá.
6. Item 3 (`ctl.key`): decisão do techlead se quiser tirar a chave em claro do disco (redesenho do cliente Rust, fora desta
   correção).
