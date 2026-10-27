# Relatório O0-BE-01 — Spike de viabilidade + contratos

STATUS: APROVADO_COM_RESSALVAS
Tarefa: O0-BE-01 | Lead: lead-backend | Data: 2026-10-27

Todos os entregáveis existem e foram verificados com evidência que o lead rodou de novo. Os itens críticos c, d, f e g passaram
(c com limite). As ressalvas são decisões que cabem ao techlead (RNF-01, política do login no SDK, REC-12) e pendências da O1/O2
listadas no fim.

## 1. Itens críticos

| Item | Status | Evidência (resumo) |
|---|---|---|
| Controle nativo / named pipe (b, REC-01) | **FUNCIONA** | `escritorio-hook-ctl` (Rust) autentica o servidor por SID do dono do pipe, imagem do processo servidor (allowlist), SID do token e HMAC mútuo (CNG), e só emite as 3 saídas do SR-035. 13/13 testes negativos/positivos (reproduzidos pelo lead). Build reprodutível (SHA-256 idêntico em diretório novo) |
| Latência do controle (RNF-01) | **NÃO ATENDE A META ESCRITA** | p95 56–65 ms; o piso do Windows para criar **qualquer** processo é p95 ≈ 57 ms (≈ 43 ms fora do pacote MSIX do Claude Desktop). O cliente custa 0–4 ms. Decisão do techlead |
| (c) Mensagem via `additionalContext` | **FUNCIONA COM LIMITE** | Entrega só ao `agent_id` alvo, provada no transcript e na requisição à API. O `haiku` só obedeceu com a regra REC-12 no prompt e texto natural |
| (d) Pausa | **FUNCIONA** | 30 s, 120 s e 660 s (`timeout: 900`, sem teto em 600 s). No estouro, o Claude Code mata o cliente e a ferramenta roda; nada órfão |
| (e) Parada | **FUNCIONA** | Um `deny` com o motivo fixo basta: o subagente encerra e devolve ao pai; o main para e devolve ao usuário |
| (f) SDK com login do Claude Code | **FUNCIONA** (+ risco de política) | `apiKeySource=none`, resposta real (reproduzido pelo lead). Também com o `claude.exe` instalado, no Electron 45 e em `utilityProcess`. O SDK não usa `ELECTRON_RUN_AS_NODE` |
| (g) `AskUserQuestion`/permissões no SDK | **FUNCIONA** | `canUseTool` recebe a pergunta com `toolUseID` e `requestId`; o host responde `updatedInput.answers` e o modelo usa a resposta (reproduzido pelo lead). Destino de sessão = `"session"`, sem mudar nenhum settings |

Detalhe completo: `docs/techlead/spike-o0-be-01.md` (consolidado pelo lead, com as decisões pendentes no topo).

## 2. Delegações

| Sub | Frente | Briefing | Relatório | Resultado |
|---|---|---|---|---|
| backend-async-integracoes | Rodada 1: spike dos hooks (a, b, c, d, e, h, i), protótipo Rust `ctl`/`observe`, servidor de teste Node em named pipe, bench, observe Rust × Node SEA, `controle-pipe.md` | `docs/techlead/tarefas/O0-BE-01.1-backend-async-integracoes.md` | `docs/techlead/relatorios/O0-BE-01.1-backend-async-integracoes.md` | CONCLUIDO_COM_RESSALVAS. Aprovado sem retrabalho; 1 pendência de contrato resolvida pelo lead |
| backend-api | Rodada 1 (paralela): spike do SDK (f, g1–g9) e `packages/contracts` (ids, json, events, normalize, agents, ipc) + `eventos.md`, `ipc.md` | `docs/techlead/tarefas/O0-BE-01.2-backend-api.md` | `docs/techlead/relatorios/O0-BE-01.2-backend-api.md` | CONCLUIDO_COM_RESSALVAS. Aprovado com 2 correções de contrato do lead |
| backend-dados-cache | Rodada 2 (depois do schema): gerador determinístico, 3 fixtures + `.expected.json`, validação, proposta do arquivo de regras do `redact` + prova JS × Rust | `docs/techlead/tarefas/O0-BE-01.3-backend-dados-cache.md` | `docs/techlead/relatorios/O0-BE-01.3-backend-dados-cache.md` | CONCLUIDO_COM_RESSALVAS. Aprovado sem retrabalho |

Sequência: a rodada 1 rodou em paralelo com escopos disjuntos (o backend-async gravou os payloads reais primeiro e criou o
marcador `READY`; o backend-api os usou nos testes). A rodada 2 começou depois do `events.ts` publicado. Nenhuma re-delegação.

## 3. Revisão

### Checklist universal (PROTOCOLO §7): 9/9
1. **Aderência**: todos os entregáveis do briefing e do Adendo v1.1 existem; cada critério tem evidência (§5).
2. **Escopo**: conferido com `git status`. Alterações só em `packages/contracts/**`, `tests/fixtures/**`, `docs/contratos/**`,
   `docs/techlead/spike-o0-be-01.md`, briefings/relatórios da tarefa e `pnpm-lock.yaml` (só a entrada do pacote novo, pelo
   `pnpm install`). Nada em `apps/**`, outros `packages/**`, `docs/seguranca/**`, `docs/design/**` ou arquivos da raiz.
   `~/.claude/settings.json` com o mesmo SHA-256 do início (`a8e33992…18bb3`, mtime 2026-10-26). Nenhum `settings.json`,
   `settings.local.json` ou `.mcp.json` ativo no repositório (só templates `*.spike.json`/`*.template.json`).
3. **Build/qualidade** (rodado pelo lead): lint, typecheck (com o gerador), 450 testes, validação das fixtures, regeneração
   byte a byte, `cargo build --release --locked` + `clippy` + `fmt`, `prettier --check .` na raiz, `pnpm install --frozen-lockfile`
   e `turbo run lint typecheck test` no workspace inteiro (28/28).
4. **Padrões**: TS strict, zod 4 (`catalog:`), código em inglês, docs em PT-BR, versões verificadas no registro com a janela de
   72 h (SDK 0.3.310; crates com data registrada), ADR-007/ADR-009 seguidos.
5. **Escalabilidade**: paginação por cursor com teto de 200 no IPC; dedup por `event_id` + `dedupKey`; fixtures de até 21,6 mil
   eventos (`--scale 5`) para o RNF-05; `observe` em Rust com 6,4 MB de pico por processo (rajadas).
6. **Segurança básica**: schemas estritos em toda fronteira (spool, hook, SDK, transcript, IPC), descarte de `__proto__`, erros
   RFC 9457 sem caminho/stack, nenhum método devolve a chave, sem `bypassPermissions`, payloads anonimizados, nenhum valor do
   corpus copiado.
7. **Contratos**: `eventos.md`, `ipc.md`, `controle-pipe.md`, `redact-regras.md` publicados com Changelog; `SpoolLineSchema`
   igual ao que o protótipo Rust grava (as 18 linhas reais do spool normalizam no teste).
8. **Integração entre frentes**: normalizadores testados com os 37 payloads de hook do backend-async e os 26 do SDK; gerador usa
   os normalizadores reais; o protótipo Rust e o contrato de spool batem.
9. **Qualidade de código**: legível, sem código morto nem TODO sem dono. Os scripts do spike são descartáveis e estão marcados.

### Checklist da área (lead-backend §7), adaptado (não há NestJS/HTTP, ADR-007): 9 itens aplicáveis, 9 ok
- ok: lint/typecheck/test passam (o pacote não tem `build`: pacote "just-in-time", runbook §7).
- ok: contrato documentado e sincronizado com o código (tabelas do `ipc.md` = `IPC_CONTRACT`; teste exige amostra por método).
- ok: validação estrita em toda fronteira; campos desconhecidos rejeitados.
- ok: "autorização" do app monousuário = vínculo `requestId` + `toolUseId` + hash da entrada (SR-077) e confirmação nativa por método.
- ok: idempotência: `event_id` UUIDv7 na origem e `dedupKey` entre origens.
- ok: listas paginadas por cursor com limite máximo.
- ok: prazos em todas as esperas do cliente nativo (conexão 20 ms, handshake 100 ms, pausa máxima), e o timeout do hook/SDK medido.
- ok: nenhuma variável de ambiente nova.
- ok: nenhum arquivo fora do escopo alterado pelos subs.
- Não se aplicam nesta tarefa: health/graceful shutdown, OTel, N+1/índices, rate limit distribuído (vão para O1/O2).

### Falhas encontradas na revisão
1. **Contrato de spool sem forma para stdin inválido, grande demais ou falha do `redact` no hook.** O protótipo gravava
   `payload: null` + `payload_error` (o sub sinalizou), que o schema rejeitava como `INVALID_ENVELOPE`, e o SR-005 exige linha só
   com metadados quando o `redact` falha.
2. **IPC sem como ler o quadro (`status.md`, RF-11) nem o relatório do agente (RF-12).** O frontend da O1 constrói essas telas
   sobre o `EscritorioApi` e ficaria sem método.
3. **Cache do Turborepo não enxergava as entradas externas dos testes do pacote** (fixtures, gerador, payloads, corpus): mudar
   uma fixture não invalidaria o `test` em cache (o sub sinalizou).
4. **`tests/fixtures/spike/sdk/lib.mjs` com o caminho do usuário Windows fixo** (`C:\Users\<usuário real>\...`): o repositório
   vai para o GitHub no fim do projeto.
5. A minha reexecução do f1 regravou `payloads/sdk/system-init-f1.json` sem formatação (quebrava o `prettier --check .`).

## 4. Correções feitas pelo lead

| Arquivo | Correção | Motivo |
|---|---|---|
| `packages/contracts/src/events.ts` | `SPOOL_PAYLOAD_ERRORS`, `SpoolSalvagedMetaSchema`, `SpoolErrorLineSchema` (`payload: null`, `payload_error`, `stdin_bytes`, `meta?`) e `AnySpoolLineSchema` | Falha 1 (SR-005/SR-061): nunca gravar conteúdo; o protótipo já grava essa forma |
| `packages/contracts/src/normalize.ts` | `normalizeSpoolLine` aceita as duas formas; com `meta` suficiente gera evento com `payload: { payload_omitted, payload_error, stdin_bytes }`; senão o erro novo `SPOOL_PAYLOAD_ERROR` (quarentena) | Falha 1 |
| `packages/contracts/src/normalize.test.ts` | +5 testes: as 18 linhas reais do spool do protótipo, linha sem `meta`, com `meta`, com conteúdo/código/campo extra (rejeitadas), `meta` sem evento | Falha 1 |
| `packages/contracts/src/ipc.ts` | `getSessionBoard` e `getAgentReport` (`SessionDocument`: caminho só relativo, Markdown ≤ 64 KiB já mascarado, `truncated`; ou `unavailable` com motivo) + `isRelativeDisplayPath` | Falha 2 (RF-11, RF-12, SR-045, SR-075) |
| `packages/contracts/src/ipc.test.ts` | Amostras dos 2 métodos + teste de caminhos absolutos/UNC/`..`, tamanho, campos extras e `source` inválido | Falha 2 |
| `packages/contracts/turbo.json` (novo) | `extends: ["//"]`; `test.inputs` e `typecheck.inputs` com `$TURBO_ROOT$/tests/fixtures/{events,generator,spike/payloads}/**` e o corpus. Conferido com `--dry=json`: 301 entradas, incluindo as externas | Falha 3 |
| `docs/contratos/eventos.md`, `docs/contratos/ipc.md` | v1.1 com Changelog, seção da linha só com metadados, código de erro novo, linhas dos 2 métodos | Falhas 1 e 2 |
| `tests/fixtures/spike/sdk/lib.mjs` | `INSTALLED_CLAUDE` = `USERPROFILE\.local\bin\claude.exe` | Falha 4 |
| `tests/fixtures/spike/payloads/sdk/system-init-f1.json` | Formatado pelo Prettier | Falha 5 |
| `docs/techlead/spike-o0-be-01.md` | Seções (f) e (g) consolidadas a partir de `tests/fixtures/spike/sdk/RESULTADOS.md`, linhas do resumo, "Decisões pendentes para o techlead" e evidências da reprodução do lead | Entregável único do spike |

As mudanças de contrato são só acréscimos (compatíveis); `schema_version` continua 1.

## 5. Evidências finais (rodadas pelo lead)
- `pnpm install --frozen-lockfile` → `Lockfile passes supply-chain policies`, `Lockfile is up to date`.
- `pnpm --filter @escritorio/contracts lint` → 0 problemas; `typecheck` (`tsc --noEmit && tsc --noEmit -p ../../tests/fixtures/generator`) → limpo.
- `pnpm --filter @escritorio/contracts test` → **7 arquivos, 450 testes passaram** (eram 436 antes das correções).
- `pnpm --filter @escritorio/contracts fixtures:validate` → `landing-pequena` 1.182, `produto-medio` 4.445,
  `com-erro-e-correcao` 1.623 eventos válidos, "agregados iguais ao esperado".
- `fixtures:generate` com a semente padrão → SHA-256 idênticos aos versionados (`1bd7e72c…`, `897a54a0…`, `6e0410ed…`); `git status`
  sem mudança nas fixtures. `event_id` UUIDv7 com o mesmo instante do `ts` em 100 % das linhas.
- `TURBO_TELEMETRY_DISABLED=1 pnpm turbo run lint typecheck test` (workspace) → 28/28 com sucesso.
- `pnpm exec prettier --check .` (raiz) → "All matched files use Prettier code style!".
- `cargo build --release --locked` em `CARGO_TARGET_DIR` novo → `escritorio-hook-ctl.exe` 1.167.360 bytes, SHA-256
  `dea0af90…ee3ee2a2f` **igual** ao do build do sub; `cargo clippy` sem avisos; `cargo fmt --check` ok.
- `node tests/fixtures/spike/hooks/ctl-tests.mjs` → **13/13 PASS** (chave errada, exe fora da allowlist, impostor com o pipe antes
  do servidor legítimo → `EADDRINUSE` no legítimo e silêncio no cliente, resposta `allow`+`updatedInput` descartada, impostor mudo
  → desistência em 173 ms, pausa com prazo, stdin de 2 MiB, pai morto → cliente some em 31 ms).
- Bench `bench-hook.mjs --n 80` com o servidor fora do ar → p50 40,7 / p95 62,9 / p99 86,8 ms, interno p95 1 ms, 0 bytes de stdout,
  0 saídas ≠ 0 (consistente com a série de 300 do sub e com o piso medido).
- SDK reexecutado: `node f1-login.mjs` → `apiKeySource=none … result="ok"` (US$ 0,0003); `node g5-ask-user-question.mjs` →
  `{"hostChoice":"B","modelFinal":"B","matches":true}` (US$ 0,0009).
- Custo total do spike (preço de tabela, conta para o limite da assinatura): hooks US$ 0,098 (26 sessões) + SDK US$ 0,233
  (20 sessões) + reprodução do lead US$ 0,0012.

## 6. Contratos publicados/alterados
- `packages/contracts` (`@escritorio/contracts`, novo): `ids.ts` (UUIDv7), `json.ts` (cópia segura), `events.ts` (v1.1),
  `normalize.ts`, `agents.ts` (33 agentes + `resolveAgent`), `ipc.ts` (v1.1: 29 métodos + 8 assinaturas, `EscritorioApi`),
  `redact-rules.ts` (schema e forma canônica do arquivo de regras), `redact/rules.v0.example.json`, `turbo.json`.
- `docs/contratos/eventos.md` (v1.1), `docs/contratos/ipc.md` (v1.1), `docs/contratos/controle-pipe.md` (v0.1, proposta para O1/O2),
  `docs/contratos/redact-regras.md` (proposta v0; implementação na O1).
- `tests/fixtures/events/*.jsonl` + `*.expected.json`, `tests/fixtures/generator/**`, `tests/fixtures/README.md` (definições de
  métrica para o lead-dados comparar).
- `docs/techlead/spike-o0-be-01.md` (resultado do spike).

## 7. Pendências, riscos e dependências de outras áreas

### Decisões para o techlead (também em `docs/techlead/spike-o0-be-01.md`)
1. **RNF-01**: a meta de p95 ≤ 20/10 ms é inatingível com qualquer hook `command` nesta máquina (piso do SO). Proposta: medir o
   acréscimo sobre o piso (interno p95 ≤ 5 ms; total − piso ≤ 10 ms p95) e mostrar o piso no diagnóstico do app.
2. **REC-12 é pré-requisito do item (c)**, não reforço: sem a regra de canal no PROTOCOLO o modelo trata a mensagem como injeção.
   A aplicação na fonte do time precisa acontecer antes da O2, e o teste (c) precisa ser repetido com o modelo padrão do time
   (o spike usou só `haiku`, por instrução). Visitantes tendem a ignorar a mensagem: a UI deve mostrar "entregue", não "atendida".
3. **Política do login claude.ai em produtos feitos com o SDK** (doc oficial): registrar em ADR (aceitar para uso pessoal ou
   oferecer só "api-key").
4. **Timeout de produto do hook de controle (REC-04)**: sem teto em 600 s; proposta mantida de 600 s com pausa máxima de 570 s.
   O servidor precisa segurar **todas** as conexões do alvo (chamadas paralelas passam).
5. **CLI do SDK**: embutido (2.1.310) × instalado (2.1.304). Recomendação: embutido.

### Para a O1/O2 (lead-backend)
- **MSIX do Claude Desktop**: hooks de sessões do app Claude rodam dentro do pacote; pasta nova em `%LOCALAPPDATA%` vai para o
  `LocalCache` do pacote e o Escritório não vê. O instalador/app cria `%LOCALAPPDATA%\Escritorio\{spool,...}` antes; o ingestor
  procura spool em `Packages\*\LocalCache\Local\Escritorio\spool` e alerta.
- Hooks async ainda vivos no fim de uma sessão `-p` são encerrados: o `observe` tem de ser rápido (Rust: interno p95 7 ms).
- Pai do subagente: pelos hooks só via `spawned_agent_id` (`PostToolUse` do `Agent`) ou `.meta.json` do transcript
  (`parentAgentId`); `SubagentStart` não traz o pai. O reducer da O1 deriva daí.
- `interrupt({ cancelQueued: true })` não tipado no `sdk.d.ts`: adaptador com teste de contrato e checagem da capability.
- O `utilityProcess` do SDK não termina sozinho: o host sai explicitamente.
- DACL padrão do pipe do Node dá leitura a Everyone/Anonymous e o Node não permite restringir: com HMAC mútuo o risco é baixo,
  mas restringir exige código nativo no servidor (O2) ou aceite do residual (lead-seguranca).
- `redact` no hook: compilar o catálogo inteiro custa 31–46 ms p50 por processo; compilar sob demanda pelos literais
  (`redact-regras.md` §10). Pior caso de backtracking no JS das regras de palavra-chave e entropia ainda não medido (SR-071).
- **Não capturados em `-p`** (precisam de sessão interativa): `Notification`, `PreToolUse` de `AskUserQuestion` via hook e Bash com
  código ≠ 0 virando `PostToolUseFailure`. O mapeamento está testado com dado sintético; confirmar na O4-QA-02 ou num teste
  interativo antes.

### Outras áreas
- **lead-infra**: quando o Rust entrar em `packages/hooks/native` (O1), acrescentar `target/` ao `.gitignore` da raiz (o Prettier
  checaria os `.json` de `target/`); build com `cargo build --release --locked`, `rust-toolchain.toml` 1.99.1 e `/Brepro`
  (bit a bit reprodutível, base do hash do SR-008). O4: `claude.exe` do SDK (~297 MB) fora do `asar`. Informativo: criei
  `packages/contracts/turbo.json` (config de pacote, `extends: ["//"]`) com entradas externas.
- **lead-seguranca**: ler `source: "hook"` como o `spool` dos SR-006/SR-049 (`control-http` não existe mais); allowlist do gitleaks
  para `packages/contracts/redact/*.example.json`; transcripts têm linhas `api-request-blob` com prompts completos (memória e e-mail
  do usuário) → o leitor da O2 lê só a allowlist de campos; o scrub cobre o PowerShell tool (fecha a dúvida da §1.6).
- **lead-dados**: fixtures e `.expected.json` prontos; definições provisórias de métrica no `tests/fixtures/README.md`; tokens
  deduplicados por `message_id`; totais do `result` do SDK são cumulativos.
- **lead-frontend**: `EscritorioApi` v1.1 é a interface do adaptador de fixtures (inclui `getSessionBoard`/`getAgentReport`);
  visitantes aparecem nas fixtures.

### Restos fora do repositório
- `%LOCALAPPDATA%\Escritorio-spike\{bin,target,target-redact}` (~150 MB; dentro do `LocalCache` do pacote do Claude Desktop): cache de
  build e o exe da "instalação simulada". Pode ser apagado a qualquer momento.
- Transcripts das sessões de teste em `~/.claude/projects/` (gravados pelo próprio Claude Code, esperado; não foram apagados para não
  mexer em `~/.claude`). Toolchain `1.99.1` instalado pelo rustup por causa do `rust-toolchain.toml`.
- Nenhum commit feito (o commit da onda é do techlead).
