# Tarefa O0-BE-01: Spike de viabilidade + contratos
Para: lead-backend | De: techlead | Onda: 0 | Tipo: IMPLEMENTACAO (spike + contrato)

## Contexto
O Escritório é um app desktop Electron + Next.js que observa e controla sessões do Claude Code e mostra o time de agentes num escritório em pixel art. O time tem 1 techlead, 8 leads e 24 subagentes, com os nomes em `C:/Users/igord/.claude/time-dev/PROTOCOLO.md` §1.

- Raiz: `C:\Users\igord\Desktop\AGENTES\escritorio`.
- Plano: `docs/techlead/PLANO.md`. Leia §5, §7, §10 e §17, e os ADRs 003, 004, 007 e 008 em `docs/techlead/adr/`.

A arquitetura depende de comportamentos do Claude Code e do Claude Agent SDK que **precisam ser provados com evidência real** antes da onda 1. Esta tarefa também publica os contratos que todos vão consumir.

## Objetivo
Provar ou refutar cada hipótese crítica com evidência real e publicar os contratos (eventos normalizados, IPC, catálogo dos 33 agentes), além de fixtures de eventos.

## Entregáveis

### A. Spike: `docs/techlead/spike-o0-be-01.md`
Scripts descartáveis em `tests/fixtures/spike/`.

Para cada item, registre o status (FUNCIONA / FUNCIONA COM LIMITE / NÃO FUNCIONA), a evidência (comando + saída real, payload JSON real) e o impacto no plano.

- **(a) Payloads reais dos hooks.**
  - Capture `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `PostToolUseFailure`, `SubagentStart`, `SubagentStop`, `Notification`, `Stop`, `PermissionRequest`, `PreCompact`/`PostCompact` e `SessionEnd`.
  - Inclua payloads de dentro de **subagentes aninhados** (main → agente A → agente B): `agent_id`, `agent_type`, e se é possível relacionar B ao seu pai A pelos hooks ou só pelo transcript (`parent_agent_id`).
- **(b) Transporte dos hooks no Windows.**
  - Hook `type: command` com `async: true` gravando num spool: confirme que não bloqueia e meça o tempo do script.
  - Hook `type: http` síncrono: meça a latência com o servidor de pé e o comportamento com o servidor fora do ar. Confirme que a sessão segue e meça quanto tempo leva para falhar.
- **(c) Mensagem via `additionalContext`.** Em `PreToolUse`/`PostToolUse`, o `additionalContext` chega ao agente alvo, inclusive a um subagente específico (filtrando por `agent_id`)? Prove com o modelo reagindo à mensagem.
- **(d) Pausa.** Segurar a resposta de um hook `http`/`command` síncrono funciona? Qual o timeout máximo prático? O que acontece quando estoura?
- **(e) Parada.** `permissionDecision: "deny"` com motivo faz o agente parar ou mudar de rumo? Em subagente, ele encerra?
- **(f) Agent SDK no Windows.** Rode `@anthropic-ai/claude-agent-sdk` (versão estável atual) com o **login do Claude Code** já instalado na máquina, **sem API key**: funciona? Se não, funciona apontando `pathToClaudeCodeExecutable` para o `claude` instalado? Com API key não é preciso testar de verdade se não houver chave: documente a configuração pela doc oficial.
- **(g) Sessão do SDK.**
  - `settingSources: ["user","project"]` carrega os agentes globais e o skill `techlead`?
  - Streaming input + `interrupt()` funcionam?
  - Como `AskUserQuestion` e os pedidos de permissão chegam ao host (`canUseTool`, ou outro mecanismo) e como devolver a resposta? Prove com uma pergunta real respondida pelo script.
  - Tokens/uso por mensagem no stream e `parent_tool_use_id`/`parent_agent_id` dos subagentes.
- **(h) Transcripts.** Onde ficam (`~/.claude/projects/...`), formato das linhas, campos de uso de tokens por mensagem e como achar os transcripts de subagentes.
- **(i) `PermissionRequest` em sessão externa.** O payload, e se a resposta do hook consegue aprovar ou negar com segurança.

**Regras do spike:**
- **Nunca** altere `~/.claude/settings.json` nem os agentes globais.
- Use um projeto sandbox temporário em `tests/fixtures/spike/sandbox/`, com `.claude/settings.json` e `.claude/agents/` próprios (agentes de teste baratos), e/ou a flag `--settings <arquivo>` do `claude`.
- Use `claude -p` com o modelo `haiku` e prompts mínimos para gastar pouco.
- Os hooks globais do usuário podem disparar também. Não tem problema, só não os altere.
- Documentação oficial:
  - https://code.claude.com/docs/en/hooks
  - https://code.claude.com/docs/en/agent-sdk/typescript
  - páginas relacionadas de permissões e user input.
- Se precisar de mais detalhe da doc, leia com WebFetch usando `offset`.

### B. Contratos: `packages/contracts` (crie o pacote)
- `src/events.ts`: schema zod dos **eventos normalizados**.
  - Campos: `event_id` estável; `source` (`hook` | `sdk` | `transcript`); `session_id`; `project_dir`; `agent_id?`; `agent_type?`; `parent_agent_id?`; `kind` (`session_start`, `prompt`, `tool_start`, `tool_end`, `tool_error`, `agent_start`, `agent_end`, `notification`, `permission_request`, `question`, `stop`, `compact`, `session_end`, `user_action`); `tool?`; `target?`; `ts`; `duration_ms?`; `usage?`; `payload` bruto.
  - Funções puras de normalização dos payloads reais do item (a).
- `src/ipc.ts`: schema zod da API do preload. Canais e métodos para:
  - listar sessões e projetos;
  - assinar eventos ao vivo;
  - buscar a linha do tempo e os snapshots para o replay;
  - métricas;
  - enviar mensagem, pausar, retomar e parar;
  - criar sessão hospedada (pasta, acesso `claude-login` | `api-key`, modo de permissão);
  - responder pergunta e permissão;
  - configurações (hooks: instalar, desinstalar, status; chave da API: definir e remover, sem nunca devolver o valor; sons);
  - notificações.
  
  Erros no formato RFC 9457.
- `src/agents.ts`: catálogo dos 33 agentes com `name`, `area`, `role` (`techlead` | `lead` | `sub`), `lead` (pai na hierarquia) e um rótulo PT-BR curto. Inclua uma função `resolveAgent(agent_type)` que devolve "visitante" para tipos fora do time.
- Testes Vitest de todos os schemas e normalizadores, usando os payloads reais capturados.
- `docs/contratos/eventos.md` e `docs/contratos/ipc.md`: documentação dos contratos, com Changelog no topo.

### C. Fixtures: `tests/fixtures/`
- Gerador de eventos sintéticos (`tests/fixtures/generator/`, TypeScript) que simula execuções do time com tempos realistas.
- 3 fixtures em JSONL de eventos normalizados:
  - `landing-pequena`: ~10 agentes;
  - `produto-medio`: ~25 agentes, com 4 ondas;
  - `com-erro-e-correcao`: uma tarefa falha, o lead corrige e há reverificação.
- Todas validadas pelo schema.

## Critérios de aceite (verificáveis)
- [ ] Os 9 itens do spike têm status + evidência real + impacto. Nada de "deve funcionar" sem prova.
- [ ] `pnpm --filter @escritorio/contracts test` (ou o nome que você der) passa; os normalizadores são testados com os payloads reais.
- [ ] As 3 fixtures validam no schema (comando de validação passando).
- [ ] Os contratos estão documentados.
- [ ] Nenhuma alteração em `~/.claude/**`.

## Escopo de arquivos
- **Pode criar/alterar:** `packages/contracts/**`, `tests/fixtures/**`, `docs/contratos/**`, `docs/techlead/spike-o0-be-01.md`.
- **Não pode alterar:** `~/.claude/**` (global), `apps/**`, `packages/{core,hooks,db,office-engine,design-tokens,brand-assets}/**`, arquivos da raiz.
  - Para dependências, declare-as no `package.json` do seu pacote ou da pasta do spike e rode `pnpm install` na raiz.
  - O spike pode ter `package.json` próprio dentro de `tests/fixtures/spike/` se precisar ficar isolado do workspace.

## Entradas
- `docs/techlead/PLANO.md`, ADRs, `docs/techlead/questionario.md` (premissas P5–P8).
- O monorepo da O0-IN-01: `docs/infra/runbook.md` e `docs/techlead/relatorios/O0-IN-01-lead-infra.md`.
- Threat model, se já existir: `docs/seguranca/threat-model.md`, para os requisitos que afetam os contratos.

## Restrições
- TypeScript strict; zod para validação; código em inglês; docs em PT-BR.
- Versões verificadas no npm no momento da instalação.

## Fora de escopo
- Implementar o ingestor, o servidor de controle, o host do SDK e o instalador de hooks: isso fica para as ondas 1 e 2.

## Adendo v1.1: decisões do ADR-009 (prevalecem sobre o texto acima)
Leia `docs/techlead/adr/ADR-009-ajustes-de-seguranca-o0.md` e `docs/seguranca/threat-model.md` (REC-01 a REC-24, os SR do backend e a §1.6 com os fatos verificados). Mudanças no spike e nos contratos:
- **Controle externo:** não há mais hook `http`. Transforme o spike (b) e os itens c, d e e em: hook `type: command` síncrono chamando um **cliente nativo Rust** mínimo (protótipo em `tests/fixtures/spike/native-ctl/`). Esse cliente fala com um servidor de teste por **named pipe**, autentica o servidor (SID, `GetNamedPipeServerProcessId`, HMAC) e só repassa `additionalContext` ou `deny`.
  - Meça o p95 com o servidor de pé e fora do ar (meta ≤ 20 ms e ≤ 10 ms).
  - Confirme o toolchain: Rust 1.99 está instalado e não há `cl` no PATH. Descubra se o target MSVC tem linker (VS Build Tools) ou se é preciso usar o target GNU, e registre como fazer o build reprodutível.
  - Também prove:
    - o `cwd` e a ordem de busca de executável do hook `command` no Windows;
    - se os hooks são recarregados sem reiniciar a sessão;
    - o comportamento de `PreToolUse` segurado (pausa) e o limite do timeout.
- **Observação:** o hook async também deve rodar por caminho absoluto, sem `node` do PATH. Compare o subcomando Rust `observe` com o Node SEA e recomende um.
- **`redact`:** o `redact` roda no hook antes de gravar o spool. Proponha em `docs/contratos/redact-regras.md` o formato do **arquivo de regras compartilhado** entre Rust e TS. A implementação completa fica na O1.
- **Eventos:** `event_id` = UUIDv7 gerado na origem. Deduplicação por `(session_id, tool_use_id, hook_event_name)`. Confirme no spike (a) que o `tool_use_id` existe e é igual nos hooks e no SDK.
- **SDK** (itens f e g):
  - teste `settingSources: ["user"]` + `strictMcpConfig: true` e confirme que os agentes e skills de `~/.claude` carregam;
  - confirme que hooks e MCP de projeto rodam no SDK sem diálogo, para a ameaça SD-01;
  - confirme que `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1` vale para o PowerShell tool no Windows;
  - descubra o literal do destino de sessão no `PermissionUpdate`;
  - descubra se o SDK usa `ELECTRON_RUN_AS_NODE`.
- **IPC:** remova do contrato `ipc.ts` tudo que dependa de `bypassPermissions`, porque ele não é oferecido.

## Entrega
Escreva o relatório completo em `docs/techlead/relatorios/O0-BE-01-lead-backend.md` e retorne o resumo no formato do protocolo (seção 6, Lead → techlead, até 40 linhas), destacando quais itens críticos (c, d, f, g) passaram ou falharam.
