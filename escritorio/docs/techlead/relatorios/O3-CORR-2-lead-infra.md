STATUS: APROVADO_COM_RESSALVAS
Tarefa: O3-CORR-2 (ciclo 2, CORRECAO) | Lead: lead-infra

## Delegações
Nenhuma. Correção feita pelo lead, sem subagentes. Nenhum build de `out/` ou `dist/` foi rodado.

## QA-302: o build não bate com a fonte
- Novo `scripts/build-stamp.mjs`. `pnpm build` virou `build-stamp begin` + `turbo run build` + `build-stamp end` e grava `.build-stamp.json` na raiz (no `.gitignore`).
- `pnpm verify:build` (`check`) não rebuilda. Compara o hash do conteúdo das entradas do build (git rastreado + não rastreado não ignorado; sem testes, `*.md`, saídas) com o carimbo, e o SHA-256 de 4 saídas-chave (`dist/main/index.mjs`, `dist/preload/index.cjs`, `dist/renderer-csp.json`, `web/out/index.html`).
- Veredito: OK, STALE (fonte mudou depois), DIFFERENT_BUILD (outra pessoa rebuildou por cima), MISSING_OUTPUT, NO_STAMP (saída 2). `--json` dá HEAD, hash e mtime para o relatório de medição. `--allow-unstamped` usa mtime enquanto não há carimbo.
- Evidência agora: sem carimbo, a checagem já devolve STALE (fonte `default-policy-source.ts` de 15:45 mais nova que a saída de 15:35).

## QA-306: Electron de outro lead disputa o pipe
- Novo `scripts/electron-lock.mjs`, `pnpm electron:lock run [--wait s] [--owner x] -- <comando>`: trava por usuário em `%LOCALAPPDATA%\Temp\escritorio-electron.lock`, pid morto é tomado, espera com limite (saída 75). `status` mostra o dono e a contagem de `electron.exe`.
- Limite: só serializa quem usa o wrapper. O pipe por usuário está no código do desktop (dono: backend), não alterei.

## Arquivos
- criado: `scripts/build-stamp.mjs`, `scripts/build-stamp.test.mjs`, `scripts/electron-lock.mjs`, `scripts/electron-lock.test.mjs`
- alterado: `package.json` (scripts `build`, `verify:build`, `electron:lock`), `.gitignore`, `docs/infra/runbook.md` (§13), `docs/qa/relatorio-2026-10-28.md` (seção de correções da infra)

## Evidências
- `node --test scripts/*.test.mjs` → 152 passam, 0 falham (12 novos; um erro real, lock não liberado ao fim do comando, foi achado pelo teste e corrigido).
- `prettier --check scripts docs/infra/runbook.md docs/qa/relatorio-2026-10-28.md package.json` → limpo.
- `electron-lock run -- node -e ...` e `status` rodados de verdade → ok / livre.

## Pendências e ressalvas
- O carimbo só nasce no próximo `pnpm build` da raiz (feito uma vez, no fim, quando frontend e backend terminarem; avisar o techlead). Um `pnpm --filter ... build` solto não carimba.
- Pedido ao lead-qa: rodar `pnpm verify:build` antes de cada medição/E2E e gravar `check --json` no relatório; usar `electron:lock` nos comandos que abrem o app.
- Pedido ao techlead: citar `electron:lock` e `verify:build` em `_regras-paralelo.md` (é do techlead, não mexi).
