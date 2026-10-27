# Tarefa O1-DA-01: Banco, ingestão e métricas (`packages/db`)
Para: lead-dados | De: techlead | Onda: 1 | Tipo: IMPLEMENTACAO | Modelo: Sonnet, esforço alto

## Contexto
O Escritório é um app desktop Electron + Next que guarda **todo o histórico** das sessões do Claude Code:
- eventos com segredos mascarados;
- várias sessões ao mesmo tempo;
- replay e métricas.

Raiz: `C:\Users\igord\Desktop\AGENTES\escritorio`.

Leia antes:
- `docs/techlead/PLANO.md`: §5 (RF de replay e métricas), §6 (RNF-05, RNF-07), §10, O1-DA-01;
- `docs/techlead/adr/ADR-005-sqlite-drizzle.md` e `ADR-009-ajustes-de-seguranca-o0.md` (banco em `%LOCALAPPDATA%`, REC-15, REC-23);
- os contratos em `packages/contracts/src/events.ts` e `ipc.ts`, com a doc em `docs/contratos/`;
- as fixtures em `tests/fixtures/events/*.jsonl` e o gerador em `tests/fixtures/generator/`;
- `docs/techlead/tarefas/_regras-paralelo.md` (**obrigatório**).

## Objetivo
Persistência confiável e consultas rápidas para a linha do tempo, o replay e as métricas.

## Entregáveis
1. **Definição das métricas, primeiro:** `docs/dados/metricas.md`.
   - Escreva este documento **logo no começo**: a instância #2 do lead-backend implementa as funções puras de métricas em `packages/core` seguindo ele.
   - Cada métrica tem:
     - definição única;
     - fórmula sobre os eventos normalizados;
     - unidade;
     - tratamento de dado ausente (tokens "indisponível").
   - Métricas: durações por agente, tarefa e onda; tokens; ações; erros; gargalos; correções por tarefa.
2. **Modelo de dados:** `docs/dados/modelo.md`, com ERD Mermaid. Entidades:
   - projeto, sessão, agente da sessão;
   - evento, payload;
   - tarefa/onda;
   - mensagem/ação do usuário;
   - snapshot do estado para o replay;
   - agregados.
3. **`packages/db`:** better-sqlite3 + Drizzle.
   - WAL.
   - O caminho do banco é recebido por parâmetro; quem resolve `%LOCALAPPDATA%` é o app.
   - Migrations reversíveis.
   - Repositórios tipados:
     - ingestão em lote idempotente por `event_id`, com dedup também por `(session_id, tool_use_id, hook_event_name)` (ADR-009);
     - sessões e agentes;
     - linha do tempo paginada;
     - snapshots para o replay;
     - consultas de métricas;
     - apagar projeto (o app pede confirmação nativa antes).
   - Suporte ao reprocessamento quando o `REDACT_VERSION` mudar (REC-23).
4. **Bench reprodutível:**
   - ingestão sustentada;
   - métricas com 1 milhão de eventos: gere a carga com o gerador das fixtures, por exemplo `produto-medio` multiplicado;
   - abertura de 20 mil eventos para o replay.

## Critérios de aceite
- [ ] RNF-07: ingestão ≥ 500 eventos/s e consulta de métricas ≤ 300 ms com 1 milhão de eventos, medidos (comando + saída).
- [ ] RNF-05: carregar 20 mil eventos para o replay em ≤ 2 s, medido na parte que cabe ao banco.
- [ ] Idempotência testada: o mesmo lote 2× gera o mesmo estado, e duplicatas por `tool_use_id` são descartadas.
- [ ] Migrations sobem e descem nos testes.
- [ ] As métricas das 3 fixtures batem com valores esperados calculados à mão e registrados nos testes.
- [ ] `pnpm --filter @escritorio/db lint typecheck test` verdes.

## Escopo de arquivos
- **Pode:** `packages/db/**` e `docs/dados/**`.
- **Não pode:** o resto, em especial `packages/contracts/**` (pedido conforme as regras §3) e `packages/core/**`.

## Entrega
Relatório em `docs/techlead/relatorios/O1-DA-01-lead-dados.md`. Resumo até 40 linhas.
