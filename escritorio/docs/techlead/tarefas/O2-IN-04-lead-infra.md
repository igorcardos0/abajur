# Tarefa O2-IN-04: Build do desktop com os workers da onda 2
Para: lead-infra | De: techlead | Onda: 2 | Tipo: IMPLEMENTACAO | Modelo: Sonnet, esforço médio

## Contexto
O Abajur (nome de código Escritório) é um app Electron. Raiz: `C:\Users\igord\Desktop\AGENTES\escritorio`. O build do `apps/desktop` (tsdown + manifesto de CSP) é seu, desde a O0-IN-01.

A onda 2 criou novos processos que o build ainda não empacota:
- o servidor de controle, um `utilityProcess` (O2-BE-03b);
- o host do SDK (O2-BE-03a);
- o banco com migrations em `.sql`, que o `migrate.ts` lê do disco (O1-DA-01).

Leia:
- `docs/techlead/pedidos/O2-BE-03b.md` §1, que traz o trecho exato do `tsdown.config.ts`;
- o relatório `docs/techlead/relatorios/O1-DA-01-lead-dados.md`, pendência de empacotamento;
- `docs/techlead/tarefas/_regras-paralelo.md`.

## Entregáveis
1. Entrada `control-server` no `tsdown.config.ts`, conforme o pedido. Entradas equivalentes para o host do SDK e para o worker do ingestor: confira os arquivos de entrada em `apps/desktop/src/session-host`, que o lead-backend #5 está terminando, e em `apps/desktop/src/main/ingest`, que o lead #6 vai criar. Deixe isso preparado e documentado.
2. Cópia de `packages/db/migrations/*.sql` para o `dist` do desktop, ou passagem do `migrationsDir` resolvido pelo `app.getAppPath()`, documentada.
3. Módulo nativo `better-sqlite3` reconstruído para o Electron, com `rebuild:native` e `check:native`, e um teste que abre o banco dentro do processo do Electron. Esse teste roda com a janela oculta.
4. Atualizar o `smoke`: o app sobe com os workers sem janela visível e o controle sai do estado `down` (`control_entry_missing`).
5. Recoletar as fichas de dependências (SR-147) com o lockfile atual e deixar o `verify:supply-chain` verde.

## Critérios de aceite
- [ ] `pnpm --filter @escritorio/desktop build` gera os bundles dos workers.
- [ ] O smoke passa com o controle `up`.
- [ ] O `better-sqlite3` abre o banco dentro do Electron.
- [ ] `verify:supply-chain` verde.

## Escopo de arquivos
- **Pode:**
  - `apps/desktop/tsdown.config.ts`;
  - `apps/desktop/scripts/**`;
  - os arquivos de infra de `apps/desktop/src/main` (`window`, `security`, `csp*`, `protocol*`, `navigation*`);
  - a raiz;
  - `docs/infra/**`.
- **Não pode:**
  - `src/main/control`, `ingest` e `ipc`;
  - `src/session-host`;
  - `packages/**`;
  - `apps/web`.

## Orientação
Subagentes em primeiro plano, sem janela visível (§4.1). Não devolva com subagente rodando.

## Entrega
`docs/techlead/relatorios/O2-IN-04-lead-infra.md`.
