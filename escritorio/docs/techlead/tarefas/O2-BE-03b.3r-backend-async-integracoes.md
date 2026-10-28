# Tarefa O2-BE-03b.3r — Fechamento da frente .3 (serviço, host, API, integração) após reinício
Para: backend-async-integracoes | De: lead-backend #4 | Onda: 2 | Tipo: IMPLEMENTACAO (re-delegação) | Modelo: sonnet

## Contexto
A sessão anterior (sua e do lead) caiu num reinício do Claude Code **depois** de o código da frente .3 estar escrito, mas **antes** do pedido e do relatório. O código está commitado como "wip". Leia `docs/techlead/tarefas/O2-BE-03b._comum.md` (regras obrigatórias: sem janelas, `windowsHide`, `cargo -j 4`, Vitest `--maxWorkers=4`, **não abrir o Electron**, sem install, sem commit), o briefing original `docs/techlead/tarefas/O2-BE-03b.3-backend-async-integracoes.md` e o relatório da frente .2 `docs/techlead/relatorios/O2-BE-03b.2-backend-dados-cache.md` (seção "Desvios" e "Pendências": `sessionEnded`, `releaseDelivered`, fila sem limite).

Estado verificado pelo lead agora (2026-10-28): `tsc --noEmit` limpo; `eslint src/main/control src/main/index.ts --max-warnings 0` limpo; `vitest run src/main/control --maxWorkers=4` → 351 de 352 passam. Os 8 cenários de `integration/control.integration.test.ts` passam com o exe real. A única falha é `integration/latency.test.ts` quando roda junto com os outros arquivos (acréscimo p95 21,5 ms, piso p95 172 ms: contaminação por CPU). Rodado **sozinho** passa: acréscimo p95 2,09 ms, servidor p95 2,64 ms.

## Objetivo
**Não reescrever nada que já funciona.** Fechar três lacunas concretas, escrever o pedido e o relatório que faltaram.

## Entregáveis
1. **Benchmark estável na suíte.** Em `integration/latency.test.ts`, o teste de 300 + 300 chamadas só roda quando `process.env.ESCRITORIO_CTL_BENCH === '1'` (`it.runIf`/`describe.runIf`, com comentário dizendo o comando exato). Na suíte padrão ele aparece como pulado e nada falha. Comando oficial: `ESCRITORIO_CTL_BENCH=1 pnpm --filter @escritorio/desktop exec vitest run src/main/control/integration/latency.test.ts --maxWorkers=1`. Rode esse comando e cole a tabela no relatório.
2. **Fim de sessão limpa os subagentes.** Hoje `ControlService.targetEnded(target)` chama só `state.targetEnded(target)`, que age no alvo exato; `ControlState.sessionEnded(sessionId)` existe (frente .2) e não é chamado por ninguém. Regra nova: quando `target.agentId === null` (o agente principal terminou = a sessão terminou), o serviço chama `state.sessionEnded(target.sessionId)`, liberando com `none` as chamadas retidas de todos os alvos da sessão, cancelando timers de pausa deles, persistindo e devolvendo em `failedMessageIds` todas as mensagens falhadas da sessão. `targetEnded` de subagente continua no alvo exato. Confira a assinatura/retorno de `sessionEnded` em `domain/control-state.ts` (não edite `domain/`). Testes unitários em `service/control-service.test.ts`: parada e fila de dois subagentes + pausa com retida de um terceiro → `targetEnded({sessionId, agentId:null})` → nenhum `deny`, retida liberada com `none`, mensagens em `failedMessageIds`, outra sessão intocada.
3. **Pedido** `docs/techlead/pedidos/O2-BE-03b.md` (não existe ainda), com o quê/por quê/proposta de cada item:
   - lead-infra: entrada `control-server` no `apps/desktop/tsdown.config.ts` (`src/main/control/host/utility-entry.ts` → `dist/main/control-server.mjs`, ESM, `electron` fora do bundle). Leia o `tsdown.config.ts` atual (só leitura) e escreva o **trecho exato** que encaixa nele. Diga o que acontece hoje sem a entrada (`registerControl` fica `down` com o código que o código realmente emite — confira em `api/electron-transport.ts`).
   - contratos (`packages/contracts`): `ControlNotice` (os tipos locais marcados `// TODO(contrato)` — liste-os com `grep`), os campos do `UserActionEvent` preenchidos com constante (quais e com que valor), e a proposta da frente .2 de um erro `queue_full` em `enqueueMessage` (ex.: 100 por alvo e 1 000 no total) antes da O2-BE-03c.
   - instalador (O1/O4): `allowed_server_images` em `escritorio-hook.json` precisa conter a imagem do `utilityProcess` (o exe do app empacotado).
   - O2-BE-03c: quem chama `targetEnded` (ingestor no `SessionEnd`/`SubagentStop`) e a regra do item 2.
4. **Relatório** `docs/techlead/relatorios/O2-BE-03b.3-backend-async-integracoes.md` (PROTOCOLO §6, subagente → lead): o que existe (service, jsonl-log, host/port-protocol, host/control-host, utility-entry, api/control-api, transport, electron-transport, safe-storage-sealer, rate-limit, restart-policy, control/index.ts, registro no main, integration/*), tabela "cenário 1–9 do briefing → teste", a tabela de latência do item 1, garantia de entrega "pelo menos uma vez" documentada, desvios (leia o código: ex.: `pipeServerOptions`, `persist_failed`, códigos de saída `NO_RESTART_EXIT_CODES`), pendências e riscos.

## Critérios de aceite (verificáveis)
- [ ] `pnpm --filter @escritorio/desktop exec vitest run src/main/control --maxWorkers=4` passa **2 vezes seguidas** (benchmark pulado).
- [ ] O comando do benchmark (item 1) passa sozinho; tabela no relatório com acréscimo p95 ≤ 10 ms.
- [ ] Teste novo do item 2 passa e falharia sem a mudança (confirme revertendo localmente e diga no relatório).
- [ ] `pnpm --filter @escritorio/desktop exec tsc --noEmit` e `pnpm --filter @escritorio/desktop exec eslint src/main/control/service src/main/control/host src/main/control/api src/main/control/integration src/main/control/index.ts src/main/index.ts --max-warnings 0` limpos.
- [ ] `docs/techlead/pedidos/O2-BE-03b.md` existe com os 4 blocos.

## Escopo de arquivos
- Pode criar/alterar: `apps/desktop/src/main/control/{service,host,api,integration}/**`, `apps/desktop/src/main/control/index.ts`, `docs/techlead/pedidos/O2-BE-03b.md`, `docs/techlead/relatorios/O2-BE-03b.3-backend-async-integracoes.md`.
- Não pode alterar: `control/{shared,protocol,server,testing,domain,store,key}/**`, `apps/desktop/src/main/index.ts` (o registro já está certo), `package.json`, `tsdown.config.ts`, `vitest.config.ts`, `packages/**`, `apps/desktop/src/session-host/**`, `apps/web/**`.
- Outra instância (backend-api) trabalha **ao mesmo tempo** em `control/{protocol,server,testing}` e roda o exe real em paralelo. Rode o benchmark do item 1 por último e, se a máquina estiver claramente ocupada (piso p95 > 60 ms), espere um pouco e repita; registre os números das tentativas.

## Restrições
Regras do arquivo comum. Nada de Electron aberto, nenhuma janela visível. Nada de `pnpm install`. Sem commit.

## Fora de escopo
Handlers IPC do renderer/preload, ingestor, banco (O2-BE-03c). Mudanças em `domain/` (se `sessionEnded` não servir como está, pare e diga no relatório).

## Entrega
Pedido em `docs/techlead/pedidos/O2-BE-03b.md`, relatório em `docs/techlead/relatorios/O2-BE-03b.3-backend-async-integracoes.md` e resumo no formato do PROTOCOLO §6 como resposta final.
