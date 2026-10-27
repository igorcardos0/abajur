# ADR-001: Monorepo pnpm + Turborepo

- Status: Proposto · Data: 2026-10-27 · Decisor: techlead

## Contexto
O app tem várias partes com donos diferentes: Electron, renderer, contratos, domínio, hooks, banco, motor gráfico e design.
Essas partes compartilham tipos (eventos, IPC) e precisam de builds independentes.

## Decisão
Monorepo pnpm workspaces + Turborepo: `packages/*` internos e apps `apps/desktop` e `apps/web`. TypeScript strict em tudo.

## Alternativas
- **App único.** Misturaria Node e browser, quebraria o ownership e complicaria o empacotamento.
- **Nx.** Mais pesado; o padrão do time é Turborepo.

## Consequências
- Contratos tipados compartilhados.
- Cache de build.
- Ownership por pasta claro.
- Exige cuidado com a resolução de dependências nativas (better-sqlite3) dentro do Electron. Esse cuidado fica com infra.
