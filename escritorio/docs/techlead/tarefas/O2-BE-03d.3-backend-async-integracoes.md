# Tarefa O2-BE-03d.3 — Watchdog do lote em 8 s (SR-047) e allowlist do `openExternal` (SR-081)
Para: backend-async-integracoes | De: lead-backend #7 | Onda: 2 | Tipo: IMPLEMENTACAO | Modelo: sonnet

## Contexto
Leia primeiro `docs/techlead/tarefas/O2-BE-03d._comum.md`. O ingestor roda num `worker_thread`
(`apps/desktop/src/main/ingest/service.ts`, `worker/entry.ts`) com watchdog por tipo de job
(`ingest/constants.ts` `JOB_LIMIT_MS`). O SR-047 pede 2 s; o lote usa **8 s** porque o SQLite espera até 5 s pelo lock
(`busy_timeout`). **Decisão do techlead: 8 s fica.** O `openExternal` (`ipc/handlers-settings.ts`) valida a URL com
`normalizeExternalUrl` do contrato e confere `hostAllowed(host, deps.externalHostAllowlist ?? [])` — com a lista
vazia **tudo passa** (falha aberta), e o runtime não passa lista nenhuma.

## Objetivo
Provar por teste o watchdog de 8 s do lote (com falha fechada e continuidade) e fechar o SR-081 com allowlist que
falha fechada.

## Entregáveis
1. **SR-047 (8 s).** Em `ingest/constants.ts`, deixe explícito o vínculo `JOB_LIMIT_MS.batch` > `busy_timeout` do
   banco (importe a constante de `@escritorio/db` se ela for exportada; senão declare a dependência num teste que lê o
   valor efetivo do PRAGMA de uma conexão aberta pelo `@escritorio/db`). Testes (arquivo novo
   `ingest/watchdog.test.ts`, fora de `worker.test.ts` para não colidir):
   - invariante: `JOB_LIMIT_MS.batch === 8_000` e `> busy_timeout`;
   - o serviço usa `JOB_LIMIT_MS.batch` quando não há override (sem override de teste, um lote que passa do limite é
     encerrado; use relógio falso ou um lote que bloqueia de propósito por um gancho **só de teste** já existente —
     procure em `service.ts`/`engine.ts` "Overrides of the watchdog"; se faltar um gancho, descreva no relatório o que
     precisa e o lead põe);
   - um lote encerrado pelo watchdog vai para falha fechada (quarentena só com metadados, SR-061) e a ingestão seguinte
     continua (o worker é recriado e o próximo evento entra).
   Não altere `service.ts`/`engine.ts` (são da frente .2 nesta tarefa).
2. **SR-081 (allowlist).** Módulo novo `apps/desktop/src/main/ipc/external-allowlist.ts`:
   - `DEFAULT_EXTERNAL_HOSTS`: os hosts para onde a UI de fato manda links. Levante-os lendo (só leitura) os usos de
     `openExternal` em `apps/web/src/**` e os textos/links do produto; mantenha a lista mínima (ex.: domínios de
     documentação do Claude Code/Anthropic). Justifique cada host no relatório;
   - `isExternalHostAllowed(host, allowlist)`: comparação ASCII minúscula, host exato ou subdomínio de entrada da lista;
     **lista vazia = nega tudo**; host com `xn--` só casa entrada `xn--` idêntica (homógrafo); IP literal nunca casa.
   - `ipc/handlers-settings.ts` passa a usar o módulo e `deps.externalHostAllowlist ?? DEFAULT_EXTERNAL_HOSTS`. Fora da
     allowlist a resposta continua `HOST_NOT_ALLOWED` ("copie o link"), sem diálogo e sem `shell.openExternal`.
   - Teste (arquivo novo `ipc/external-allowlist.test.ts`): corpus de **≥ 30** URLs do EL-05 (`file:`, `ms-msdt:`,
     `search-ms:`, `ms-officecmd:`, `\\host\share`, `javascript:`, `data:`, `http:`, `https://user:pw@`, homógrafo
     `https://аpple.com`, 2 100 caracteres, IP literal, porta estranha, host fora da lista, subdomínio de imitação
     `docs.anthropic.com.evil.com`…) → 100 % negadas e `shell.openExternal` (spy) = 0 chamadas; só `https` na
     allowlist chega ao diálogo; com o diálogo cancelado, 0 chamadas.
   - Se um teste existente de `openExternal` em `ipc/handlers.test.ts` quebrar por causa da falha fechada, **não
     edite** esse arquivo (é de outra frente): diga no relatório a alteração exata e o lead aplica.

## Critérios de aceite (verificáveis)
- [ ] `vitest run src/main/ingest/watchdog.test.ts src/main/ipc/external-allowlist.test.ts --maxWorkers=4` verde; cada
  teste falha sem a mudança (relate como verificou: ex. lista vazia volta a passar tudo).
- [ ] `vitest run src/main/ingest src/main/ipc --maxWorkers=4` verde (exceto o que você relatou para o lead aplicar).
- [ ] `tsc`, `eslint`, `prettier --check` verdes nos seus arquivos.
- [ ] Relatório com: a decisão de 8 s registrada (texto pronto para o lead-seguranca atualizar o SR-047) e a lista
  de hosts com justificativa.

## Escopo de arquivos
- Pode criar/alterar: `apps/desktop/src/main/ingest/constants.ts`, `ingest/watchdog.test.ts` (novo),
  `apps/desktop/src/main/ipc/external-allowlist.ts` (+ teste, novos), `ipc/handlers-settings.ts`.
- Não pode alterar: `ingest/service.ts`, `ingest/engine.ts`, `ingest/worker*`, `ipc/handlers.test.ts`,
  `ipc/test-support.ts`, `ipc/handlers-control.ts`, `ipc/folders.ts`, `control/**`, `secrets/**` e o que o anexo proíbe.

## Entradas
- `docs/seguranca/threat-model.md`: SR-047, SR-061, SR-081, EL-05, EL-06, CS-12, IG-05.
- `packages/contracts/src/ipc.ts` `normalizeExternalUrl` (só leitura).
- `docs/techlead/relatorios/O2-BE-03c.2-backend-dados-cache.md` (desenho do ingestor e do watchdog).

## Fora de escopo
- `showItemInFolder`/`openPath` (não existem no app hoje; se achar algum uso, só relate).
- Domínio do controle, ACLs, rótulo da chave.
