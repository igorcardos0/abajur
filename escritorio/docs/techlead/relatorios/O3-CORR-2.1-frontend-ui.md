STATUS: CONCLUIDO
Tarefa: O3-CORR-2.1 | Agente: frontend-ui

## O que foi feito
- `deterministicMode()` em `engine-loader.ts`: le `window.escritorioShell.deterministic = { seed, minuteOfDay }` no mesmo padrao defensivo de `perfHookEnabled()` (try/catch, checagem de tipo). `seed` inteiro seguro, `minuteOfDay` inteiro 0-1439; qualquer outra coisa = desligado. Alternativa de build `NEXT_PUBLIC_ESCRITORIO_DETERMINISTIC=1` (semente 1, minuto 600). Um valor valido do preload vale mais que os padroes do build; um invalido cai nos padroes do build (se a flag estiver ligada) ou desliga. `// TODO(contrato): P-312` no tipo local.
- `loadOffice`: ligado, passa `deterministic: { seed, minuteOfDay, manualTicker: true }` e `clock: { now: () => <constante> }` (2026-10-28 12:00 UTC) ao `createOffice`, mantendo as opcoes recebidas; desligado, as opcoes sao exatamente as de antes.
- Gancho `window.__escritorioTest = { advance(ms), settled() }`: so no modo deterministico; `Object.freeze`, `defineProperty` com `configurable: true, writable: false, enumerable: false`. `advance` valida (numero finito, 0 < ms <= 600000, senao `RangeError`), chama `office.advance(ms)` e `office.renderNow()`. `settled()` chama `renderNow()` e resolve no proximo `requestAnimationFrame` (fallback `setTimeout 0`), isto e, depois do quadro pintado.
- `release()` agora remove o gancho de teste e o de perf; so apaga o de teste se ainda for o nosso objeto.
- Com os dois ganchos ligados: `exposePerfHook(office, { clock: { mode: 'manual-ticker', seed } })`; so perf: `exposePerfHook(office)` como antes.
- Documentado em `apps/web/SEAMS.md` (paragrafo antes de `MetricsView`) com as duas formas e o gancho.

## Arquivos
- alterado: `apps/web/src/lib/engine/engine-loader.ts` — modo, opcoes do motor, gancho, release
- alterado: `apps/web/src/lib/engine/engine-loader.test.ts` — +12 casos (describe "deterministic mode")
- alterado: `apps/web/SEAMS.md` — descricao do modo e do gancho
- `office-canvas.tsx` / `office-canvas.test.tsx` e `src/types/**` NAO foram tocados (nao precisou: o gancho e instalado no loader).

## Verificacao (evidencia)
- `pnpm --filter @escritorio/web typecheck` → passou (next typegen + tsc --noEmit, sem erros, nenhum erro fora do escopo)
- `pnpm --filter @escritorio/web lint` → passou (eslint . --max-warnings 0, sem saida)
- `pnpm exec vitest run src/lib/engine --maxWorkers=2` (em apps/web) → 2 arquivos, 27 testes passando
- Casos cobertos: desligado por padrao (opcoes `{ zoom: 2 }` chegam inalteradas e `__escritorioTest` nao existe); flag de build diferente de `1` = desligado; ligado so com objeto valido; invalidos (`NaN`, `Infinity`, fracao, `minuteOfDay` 2000/1440/-1/10.5, strings, campos ausentes, `true`/numero/string/null, shell nao-objeto, getter que lanca no campo e no shell) = desligado; opcoes corretas no `createOffice`; gancho congelado/nao enumeravel/somente leitura; `advance` recusa 0, negativo, > 600000, NaN, Infinity, string, null, undefined sem tocar o motor; `settled()`; `release` remove o gancho e nao apaga gancho alheio; perf+deterministico passa o clock manual.
- Nao rodei `next build`, build do desktop nem E2E (conforme restricao). Sem commit, sem install.

## Desvios do briefing
- `seed` aceita qualquer inteiro seguro (inclusive negativo/zero); o briefing dizia "inteiro finito".
- `settled()` desenha por conta propria (`renderNow()`) antes de esperar o quadro: com ticker manual nenhum outro codigo chama `renderNow`, entao "o proximo renderNow concluido" seria sempre o proprio.

## Pendencias e riscos
- Depende do backend publicar `escritorioShell.deterministic` no preload (P-312, `ESCRITORIO_TEST_DETERMINISTIC=1`); ate la so o build com `NEXT_PUBLIC_ESCRITORIO_DETERMINISTIC=1` liga o modo.
- Nao verificado visualmente no app real (build proibido nesta tarefa): o lead faz o build no fim. Em `git status` aparecem alteracoes do lead em `src/lib/trusted-types/**`, fora do meu escopo e nao tocadas por mim.
