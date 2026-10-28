# Tarefa O2-BE-03b: Servidor de controle do Electron (named pipe)
Para: lead-backend (instância #4) | De: techlead | Onda: 2 (adiantada) | Tipo: IMPLEMENTACAO | Modelo: Opus, esforço alto

## Contexto
O Abajur (nome de código Escritório) é um app Electron que observa e controla o time de agentes do Claude Code. Raiz: `C:\Users\igord\Desktop\AGENTES\escritorio`. O usuário pediu para acelerar, então a O2-BE-03 foi dividida e começa antes de a onda 1 fechar.

Leia antes:
- `docs/techlead/PLANO.md` (§7, §12, O2-BE-03) e os ADRs 008 e **009** (o 009 prevalece);
- `docs/seguranca/threat-model.md`: REC-01 a REC-04, REC-11 e os SR do controle (SR-035 em diante);
- `docs/contratos/controle-pipe.md`, que é o protocolo, e o pedido `docs/techlead/pedidos/O1-BE-02b.md` (dois exes, `escritorio-hook.json`, pipe `escritorio-ctl-<SID>`, `max_wait` de 570 000 ms, UTF-16);
- o cliente pronto em `packages/hooks/native/crates/escritorio-hook-ctl/` e o servidor de teste `packages/hooks/test-server/ctl-test-server.mjs`. Este último é a referência de comportamento, não é código de produção;
- `docs/techlead/tarefas/_regras-paralelo.md` (**obrigatório**).

## Objetivo
Construir o servidor real do lado do app, que atende o `escritorio-hook-ctl` dos agentes.

## Entregáveis em `apps/desktop/src/main/control/**`
- **Servidor de named pipe num `utilityProcess` dedicado** (REC-02).
  - ACL só para o SID do usuário.
  - `FILE_FLAG_FIRST_PIPE_INSTANCE`, para detectar sequestro do nome.
  - Autenticação mútua por HMAC com a chave `ctl.key`: gerada no primeiro uso e guardada com DPAPI ou `safeStorage`, sem nunca aparecer em log.
  - Validação estrita das requisições, em zod.
- **Caixa de mensagens por agente** (`session_id` + `agent_id`):
  - a mensagem é entregue no próximo `PreToolUse` do agente alvo, como `additionalContext`;
  - estados "na fila" e "entregue";
  - a fila sobrevive a um reinício do app, com persistência simples em arquivo JSON em `%LOCALAPPDATA%\Escritorio\control\`. A O2-BE-03c troca isso pelo banco.
- **Pausa:**
  - segura todas as conexões do agente alvo, até `max_wait` − margem;
  - libera automaticamente avisando a UI (evento "liberado automaticamente");
  - retomada manual.
- **Parada:** responde `deny` com motivo. O estado de parada é persistido (REC-11) e sobrevive a um reinício do app, de modo que um agente parado continua recebendo `deny`.
- **Nunca** responder allow, `updatedInput` ou `updatedPermissions`. Faça um teste que prove isso.
- **API interna**, um módulo para o main consumir via `MessagePort`:
  - comandos `enqueueMessage`, `pause`, `resume` e `stop`;
  - leitura do estado;
  - stream de eventos `user_action`, no formato de `packages/contracts`.
  
  Os handlers IPC do renderer ficam fora: são da O2-BE-03c.
- **Testes de integração** com o binário real `escritorio-hook-ctl.exe`, compilado de `packages/hooks/native` (só leitura), cobrindo:
  - mensagem entregue;
  - pausa com liberação automática;
  - parada persistida;
  - servidor falso (outro processo segurando o nome);
  - HMAC errado;
  - reinício do app.

## Critérios de aceite
- [ ] Todos os testes de integração acima passam com o exe real.
- [ ] O p95 do acréscimo do servidor (sem contar o piso do processo) fica ≤ 10 ms em 300 chamadas.
- [ ] Nenhum segredo (chave, HMAC) aparece em log ou em mensagem de erro.
- [ ] `pnpm --filter @escritorio/desktop lint typecheck test` passam nos seus arquivos. Se falhar por arquivos de outra frente, registre isso no relatório.

## Escopo de arquivos
- **Pode:**
  - `apps/desktop/src/main/control/**`;
  - um único ponto de registro em `apps/desktop/src/main/index.ts`, com um import e a inicialização atrás de uma função;
  - `apps/desktop/package.json`, só para dependências.
- **Não pode:** `window.ts`, `security.ts`, `csp*`, `protocol*` e `navigation*`, que são da infra; `packages/**`; `apps/web/**`; `apps/desktop/src/session-host/**` (O2-BE-03a); `~/.claude/**`.

## Orientação de execução
Chame seus subagentes **em primeiro plano** e em paralelo na mesma mensagem, **sem** `run_in_background`, para receber os resultados antes de devolver a tarefa. Não devolva enquanto houver subagente rodando.

## Entrega
Relatório em `docs/techlead/relatorios/O2-BE-03b-lead-backend.md`. Resumo em até 40 linhas.
