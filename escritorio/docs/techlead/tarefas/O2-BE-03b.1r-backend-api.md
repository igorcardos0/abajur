# Tarefa O2-BE-03b.1r — Fechamento da frente .1 (protocolo e servidor de pipe) após reinício
Para: backend-api | De: lead-backend #4 | Onda: 2 | Tipo: IMPLEMENTACAO (re-delegação) | Modelo: sonnet

## Contexto
A sessão anterior (sua e do lead) caiu num reinício do Claude Code **depois** de o código da frente .1 estar escrito, mas **antes** do relatório. O código está commitado como "wip". Leia `docs/techlead/tarefas/O2-BE-03b._comum.md` (regras obrigatórias: sem janelas, `windowsHide`, `cargo -j 4`, Vitest `--maxWorkers=4`, sem install, sem commit) e o briefing original `docs/techlead/tarefas/O2-BE-03b.1-backend-api.md`.

Estado verificado pelo lead agora (2026-10-28): `tsc --noEmit` limpo; `eslint src/main/control src/main/index.ts --max-warnings 0` limpo; `vitest run src/main/control` → 351 de 352 testes passam (a única falha é o benchmark da frente .3 rodando em paralelo com os outros arquivos, não é sua). Os testes da sua frente estão em `protocol/*.test.ts`, `server/*.test.ts` (incluindo `pipe-server.exe.test.ts` com o exe real) e passam.

## Objetivo
**Não reescrever nada que já funciona.** Auditar a frente .1 contra o briefing original, fechar lacunas reais se houver, e entregar o relatório que faltou.

## Entregáveis
1. Auditoria item a item do briefing .1 (cada entregável e cada teste exigido em "Testes" e "Critérios de aceite") → aponte o arquivo/teste que cobre cada um. Se algum item não estiver coberto, implemente-o (só nas suas pastas) com teste.
2. Confirme com uma execução real (cole a saída resumida) que: o teste de propriedade "nunca allow/updatedInput/updatedPermissions" roda com ≥ 10 000 casos; o teste de ACL dá `O:<sid>D:P(A;;…;;;<sid>)` com uma ACE; o teste "nenhum segredo" captura logs e erros.
3. Robustez do teste de latência `server/pipe-server.exe.test.ts` ("real exe: latency"): ele mede só o tempo interno do servidor (handlers e request→write), então deve resistir a carga. Rode o arquivo **3 vezes** junto com o resto da pasta (`vitest run src/main/control/protocol src/main/control/server --maxWorkers=4`) e diga se é estável. Só mexa nele se falhar.
4. Relatório completo em `docs/techlead/relatorios/O2-BE-03b.1-backend-api.md` (formato do PROTOCOLO §6, subagente → lead), com: o que foi feito (descreva o código existente: frames, schemas, pipe-name, user-sid, pipe-acl, pipe-server, testing/hook-ctl, testing/raw-client, testing/log-capture), arquivos, verificação com comandos e números, desvios do briefing (leia o código para descobrir o que diverge da assinatura do briefing, ex.: opções extras como `msFrom`/`onTiming`, `shortPipeName`, despejo de conexões não autenticadas no teto), pendências e riscos.

## Critérios de aceite (verificáveis)
- [ ] Tabela "item do briefing → arquivo/teste" no relatório, sem item descoberto (ou coberto agora, com teste).
- [ ] `pnpm --filter @escritorio/desktop exec vitest run src/main/control/protocol src/main/control/server --maxWorkers=4` passa 3 vezes seguidas.
- [ ] `pnpm --filter @escritorio/desktop exec tsc --noEmit` e `pnpm --filter @escritorio/desktop exec eslint src/main/control/protocol src/main/control/server src/main/control/testing --max-warnings 0` limpos.

## Escopo de arquivos
- Pode criar/alterar: `apps/desktop/src/main/control/{protocol,server,testing}/**`, `docs/techlead/relatorios/O2-BE-03b.1-backend-api.md`.
- Não pode alterar: todo o resto (inclusive `control/shared/ports.ts`, `control/{domain,store,key,service,host,api,integration}/**`, `package.json`, `packages/**`, `apps/desktop/src/session-host/**`, `apps/web/**`).
- Outra instância (backend-async-integracoes) trabalha **ao mesmo tempo** em `control/{service,host,api,integration}` e pode rodar o exe real em paralelo: use nomes de pipe únicos (já é o padrão dos helpers).

## Entradas
- `docs/contratos/controle-pipe.md` §3–§8; `docs/techlead/pedidos/O1-BE-02b.md` §1; `packages/hooks/native/crates/escritorio-hook-ctl/` (só leitura).

## Restrições
Regras do arquivo comum. Nenhuma janela visível. Nada de `pnpm install`. Sem commit.

## Fora de escopo
Serviço, pausa, mailbox, persistência, API do main, benchmark de 300 chamadas (frente .3).

## Entrega
Relatório em `docs/techlead/relatorios/O2-BE-03b.1-backend-api.md` e resumo no formato do PROTOCOLO §6 como resposta final.
