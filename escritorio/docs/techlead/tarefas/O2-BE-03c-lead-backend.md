# Tarefa O2-BE-03c: Runtime do main: ingestor, IPC, transcripts, notificações e chave da API
Para: lead-backend (instância #6) | De: techlead | Onda: 2 | Tipo: IMPLEMENTACAO | Modelo: Opus, esforço alto

## Contexto
O Abajur (nome de código Escritório) é um app Electron. Raiz: `C:\Users\igord\Desktop\AGENTES\escritorio`. Esta tarefa liga as peças prontas ao app real.

| Peça | Onde está | Estado |
|---|---|---|
| Contratos | `packages/contracts` | pronto |
| Reducer e redact TS | `packages/core` | o redact TS está sendo fechado agora pelo lead-backend #2 |
| Banco | `packages/db` (O1-DA-01) | concluído: ingestão em lote, métricas, replay, reprocessamento, `deleteProject` |
| Hooks, binários e instalador | `packages/hooks` | o redact Rust está sendo fechado pelo lead #3 |
| Servidor de controle | `apps/desktop/src/main/control` (O2-BE-03b) | concluído |
| Host do SDK | `apps/desktop/src/session-host` (O2-BE-03a) | em andamento |

Leia antes:
- `docs/techlead/PLANO.md`: O2-BE-03 e RNF-01, RNF-02, RNF-03 e RNF-11;
- ADR-009 e ADR-010;
- os relatórios O1-DA-01, O2-BE-03b e O1-BE-02b;
- os pedidos em `docs/techlead/pedidos/`, em especial `O2-BE-03b.md` §2 e §4, `O1-DA-01.md` e os L-01 a L-20 do design (relatório O0-DS-01);
- o threat model (os SR do backend e do IPC);
- `docs/techlead/tarefas/_regras-paralelo.md`.

## Entregáveis
1. **Contratos** (`packages/contracts`, que é seu):
   - aplique os pedidos pendentes: `ControlNotice`, `redact_version`/`project_dir`, `queue_full`, `MetricsV1` (tirando o `TODO(contrato)` do db), as lacunas críticas do design (L-06, L-07, L-08 e L-19, e L-04 sons por barramento) e o `getSessionBoard`/`getAgentReport`, se faltar algo;
   - suba a versão e atualize `docs/contratos/*.md`, com changelog;
   - mantenha a compatibilidade com quem já consome.
2. **Ingestor** (`apps/desktop/src/main/ingest/**`, num worker ou `utilityProcess`):
   - **Spool:** o app cria `%LOCALAPPDATA%\Escritorio\spool` antes de tudo (por causa do MSIX). Faz tail com checkpoint persistido e lê os arquivos rotacionados `-r<N>`.
   - **Lotes:** valida com zod, aplica o `redact` do core (defesa em profundidade) e manda para `packages/db` (`ingestBatch`).
   - **Encerramento de agente:** chama `targetEnded` do controle quando um agente ou sessão termina.
   - **Agregados de métricas:** refresh em idle, com a leitura usando `refresh: 'none'`.
   - **Reprocessamento:** quando o `REDACT_VERSION` muda.
   - **Metas:** RNF-01 (latência ao vivo) e RNF-03 (sem perda com reinício).
3. **Leitor de transcripts:**
   - tokens por mensagem e `parent_agent_id`, conforme o spike §(h);
   - `status.md` e relatórios da pasta da sessão, só por caminho relativo e com teto de tamanho (`getSessionBoard`, `getAgentReport`).
4. **Handlers IPC e preload** (`apps/desktop/src/main/ipc/**` e `src/preload/**`):
   - implemente toda a API de `ipc.ts`, com validação zod na entrada, erros RFC 9457 e checagem do sender;
   - o preload é tipado e só expõe a API, nada de Node;
   - ligue o controle (O2-BE-03b) e o host do SDK (O2-BE-03a). Use a API pública do host em `src/main/session-host-bridge.ts`; se ela ainda não estiver estável, use a interface publicada e registre.
5. **Notificações do Windows:** os textos da UX (`docs/design/ux`). Com a janela em foco, o evento vai para a UI mostrar um toast. O clique na notificação abre a sessão.
6. **Chave da API:**
   - fica no `safeStorage`;
   - definir e remover pedem confirmação nativa (`dialog`), REC-13;
   - o valor nunca volta para o renderer.
7. **Configuração de hooks no main:**
   - status, instalar, desinstalar e verificar, usando `packages/hooks`;
   - inclua o exe do app em `allowed_server_images` (pedido O2-BE-03b §3);
   - o modo `--escritorio-uninstall-hooks`;
   - **nos testes, só contra pastas temporárias. Nunca** toque o `~/.claude` real.
8. **Fim do app:** `close()` do db fora do caminho crítico de fechar a janela.

## Critérios de aceite
- [ ] Teste de integração ponta a ponta sem Electron visível. Um `escritorio-hook observe` real grava no spool de uma pasta temporária, o ingestor leva ao db, e o IPC devolve a sessão e a linha do tempo.
- [ ] RNF-01 e RNF-03 medidos, este último com kill e reinício no meio.
- [ ] Todos os canais do `ipc.ts` têm handler e teste. O sender é rejeitado fora da janela do app.
- [ ] A chave da API não aparece em log, em IPC nem em erro (canário).
- [ ] `pnpm --filter @escritorio/desktop lint typecheck test` e `pnpm --filter @escritorio/contracts test` verdes.

## Escopo de arquivos
- **Pode:**
  - `packages/contracts/**`;
  - `docs/contratos/**`;
  - `apps/desktop/src/main/{ingest,ipc,transcripts,notifications,secrets,hooks-config}/**`;
  - `apps/desktop/src/preload/**`;
  - o registro dos novos módulos em `apps/desktop/src/main/index.ts`.
- **Não pode:**
  - `apps/desktop/src/main/control/**` (está pronto; se precisar mudar algo, faça um pedido);
  - `apps/desktop/src/session-host/**` (instância #5);
  - `window.ts`, `security.ts`, `csp*`, `protocol*` e `navigation*` (infra);
  - `packages/{core,db,hooks}/**` (pedidos);
  - `apps/web/**`;
  - `~/.claude/**`.

## Orientação
- Subagentes em primeiro plano, em paralelo, com o parâmetro `model`.
- Não devolva com subagente rodando.
- O §4.1 vale: sem janelas desnecessárias e com `windowsHide`.

## Entrega
`docs/techlead/relatorios/O2-BE-03c-lead-backend.md`, com resumo em até 40 linhas.
