# Tarefa O2-BE-03a: Host de sessões do Agent SDK (`session-host`)
Para: lead-backend (instância #5) | De: techlead | Onda: 2 (adiantada) | Tipo: IMPLEMENTACAO | Modelo: Sonnet, esforço alto

## Contexto
O Abajur (nome de código Escritório) é um app Electron que, além de observar sessões externas, **hospeda sessões próprias** do Claude Code pelo `@anthropic-ai/claude-agent-sdk`: o usuário escolhe a pasta do projeto, o modo de acesso e o modo de permissão, conversa com o TechLead, responde às perguntas dele e aprova permissões dentro do app.

Raiz: `C:\Users\igord\Desktop\AGENTES\escritorio`.

Leia antes:
- `docs/techlead/PLANO.md` (RF de sessão hospedada, §7, O2-BE-03);
- ADR-004, **ADR-009** e **ADR-010** (login do SDK, decidido agora);
- o spike `docs/techlead/spike-o0-be-01.md` §(f) e §(g), com os scripts em `tests/fixtures/spike/sdk/` e as respectivas evidências: login, `utilityProcess`, `settingSources`, streaming + `interrupt`, `AskUserQuestion` via `canUseTool`, permissões com destino `"session"`, env scrub;
- `packages/contracts/src/ipc.ts` e `events.ts`;
- o threat model (os SR do SDK, SD-01, REC-08, REC-09 e REC-10);
- `docs/techlead/tarefas/_regras-paralelo.md` (**obrigatório**).

## Entregáveis em `apps/desktop/src/session-host/**`
- **Host num `utilityProcess`**, com um processo por sessão hospedada ou um gerenciador. Escolha, justifique e meça a memória.
  - O SDK roda com:
    - `settingSources: ["user"]` e `strictMcpConfig: true`;
    - env com allowlist e `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1`;
    - sem `bypassPermissions` (rejeitado já na validação).
  - A tela de pré-voo que pede confirmação para usar settings e MCP do projeto é um parâmetro explícito: o padrão é não usar.
- **Acesso** (ADR-010):
  - `api-key`: a chave chega do main já descriptografada, por `MessagePort`, e nunca é gravada no host nem em log.
  - `claude-login`: CLI embutido ou `pathToClaudeCodeExecutable`.
- **Streaming input:**
  - enviar mensagem do usuário;
  - `interrupt()`;
  - encerrar.
- **`canUseTool`:**
  - pedidos de permissão e `AskUserQuestion` viram eventos para a UI, com id de correlação;
  - a resposta volta pelo port;
  - timeout com resposta segura (negar);
  - o destino `"session"` só com a confirmação nativa que o main exibe (REC-13). O host só aceita uma flag vinda do main.
- **Eventos do SDK → eventos normalizados** de `packages/contracts`, com `source: "sdk"`, `event_id` UUIDv7 e uso de tokens. Use `parent_tool_use_id`/`parent_agent_id` para a hierarquia. Os eventos vão pelo port para o main, que os manda para o pipeline. A ingestão no banco é da O2-BE-03c.
- **API do host** para o main: `start`, `send`, `interrupt`, `answerQuestion`, `answerPermission` e `stop`, com schemas zod e erros no formato RFC 9457 do contrato.
- **Testes:**
  - unitários com o SDK mockado;
  - **um teste de integração real** com `claude-login` e o modelo `haiku`: prompt mínimo, uma pergunta `AskUserQuestion` respondida pelo teste e uma permissão negada. Custo esperado: centavos.
  - Use uma pasta sandbox temporária e **nunca** altere `~/.claude`.

## Critérios de aceite
- [ ] A integração real passa: sessão hospedada com pergunta e permissão respondidas via API do host.
- [ ] `bypassPermissions` é recusado por teste.
- [ ] A chave de API não aparece em log, em evento nem em erro (teste com canário).
- [ ] Os eventos emitidos validam no schema de `packages/contracts`.
- [ ] `pnpm --filter @escritorio/desktop lint typecheck test` passam nos seus arquivos.

## Escopo de arquivos
- **Pode:**
  - `apps/desktop/src/session-host/**`;
  - o ponto de inicialização em `apps/desktop/src/main/session-host-bridge.ts`, um arquivo novo só seu;
  - `apps/desktop/package.json`, só para a dependência do SDK, com a trava.
- **Não pode:**
  - `apps/desktop/src/main/control/**` (O2-BE-03b);
  - os demais arquivos de `src/main`;
  - `packages/**`;
  - `apps/web/**`;
  - `~/.claude/**`.

## Orientação de execução
Chame seus subagentes **em primeiro plano**, em paralelo, sem `run_in_background`. Não devolva com subagente rodando.

## Entrega
Relatório em `docs/techlead/relatorios/O2-BE-03a-lead-backend.md`. Resumo em até 40 linhas.
