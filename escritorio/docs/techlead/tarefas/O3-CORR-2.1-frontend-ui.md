# Tarefa O3-CORR-2.1 — Modo determinístico da cena no app (QA-220)
Para: frontend-ui | De: lead-frontend | Onda: 3 (ciclo 2 do gate) | Tipo: IMPLEMENTACAO

## Contexto
Abajur (pasta `C:\Users\igord\Desktop\AGENTES\escritorio`): app Electron + Next 16 (export estático, `apps/web`) que mostra o time
de agentes do Claude Code num escritório isométrico (PixiJS, `packages/office-engine`). O gate de QA (O3-QA-01) não consegue
gerar baseline visual da cena porque o app nunca liga o modo determinístico que o motor já oferece: ticker por rAF, luz pelo
relógio de parede e sorteios sem semente. Achado QA-220 e pedido P-312 em `docs/techlead/pedidos/O3-QA-01.md` (linhas 38-41).
Plano: `docs/techlead/PLANO.md`. Regras do trabalho em paralelo: `docs/techlead/tarefas/_regras-paralelo.md` (leia).

## Objetivo
Quando o preload disser que o app roda em modo de teste determinístico, o `<OfficeCanvas/>` cria o motor congelado
(semente fixa, minuto do dia fixo, ticker manual) e expõe `window.__escritorioTest = { advance(ms), settled() }`; fora desse modo,
nada muda e nada é exposto.

## Entregáveis
- `apps/web/src/lib/engine/engine-loader.ts`: `deterministicMode()` que lê `window.escritorioShell.deterministic`, no mesmo padrão
  defensivo de `perfHookEnabled()` (objeto vindo de fora da página: try/catch, checagem de tipo, nunca confiar).
  Formato a aceitar (local, `// TODO(contrato): P-312`, o backend ainda vai publicar): `deterministic: { seed: number, minuteOfDay: number }`
  com `seed` inteiro finito e `minuteOfDay` inteiro 0-1439; qualquer outra coisa = desligado.
  Alternativa de build, igual ao perf: `NEXT_PUBLIC_ESCRITORIO_DETERMINISTIC=1` inlinado (semente 1, minuto 600) para o QA poder
  gerar o build do E2E sem depender do desktop. Documente as duas formas no comentário.
- `loadOffice` passa `deterministic: { seed, minuteOfDay, manualTicker: true }` e um `clock` fixo (`now()` constante, derivado de
  uma data fixa) ao `createOffice` quando o modo estiver ligado, e instala o gancho de teste; o `release` devolvido remove o gancho
  (como já faz com o perf hook).
- Gancho `window.__escritorioTest` (só no modo determinístico; não enumerável fora dele, e removido no `release`):
  - `advance(ms: number): void` — valida `ms` (finito, 0 < ms ≤ 600_000), chama `office.advance(ms)` e `office.renderNow()`;
  - `settled(): Promise<void>` — resolve depois do próximo `renderNow()` concluído (o teste chama antes do screenshot);
  - objeto congelado (`Object.freeze`), definido com `Object.defineProperty(..., { configurable: true, writable: false })`.
  Leia `packages/office-engine/API.md` §7 e §9 e `packages/office-engine/src/perf-hook.ts` (modelo do gancho de perf;
  `exposePerfHook` aceita `clock: { mode: 'manual-ticker', seed }`: passe isso quando os dois ganchos estiverem ligados).
- Testes unitários junto do código (`engine-loader.test.ts`, e `office-canvas.test.tsx` se mexer no componente): desligado por
  padrão; ligado só com o objeto válido; valores inválidos (`seed: NaN`, `minuteOfDay: 2000`, string, getter que lança) = desligado;
  as opções corretas chegam ao `createOffice` (mock do módulo do motor); `advance` recusa `ms` inválido; o gancho some no `release`.
- Uma linha em `apps/web/SEAMS.md` (ou no README do app, onde estiver documentado o perf hook) descrevendo o modo e o gancho.

## Critérios de aceite (verificáveis)
- [ ] `pnpm --filter @escritorio/web typecheck` passa.
- [ ] `pnpm --filter @escritorio/web lint` passa (0 warnings).
- [ ] `pnpm --filter @escritorio/web exec vitest run src/lib/engine --maxWorkers=2` passa, com os casos acima.
- [ ] Sem o flag, `window.__escritorioTest` não existe e as opções do `createOffice` são as de hoje (teste prova).
- [ ] Nenhum arquivo fora do escopo alterado.

## Escopo de arquivos
- Pode criar/alterar: `apps/web/src/lib/engine/**`, `apps/web/SEAMS.md`, `apps/web/README.md`, `apps/web/src/types/**` (só se
  precisar declarar o global).
- Não pode alterar: todo o resto. Em especial `apps/web/src/lib/trusted-types/**`, `apps/web/src/components/**`,
  `apps/web/src/app/**`, `packages/**`, `apps/desktop/**`, `tests/**`, `docs/**` (fora do seu relatório).

## Entradas (contratos e referências)
- `docs/techlead/pedidos/O3-QA-01.md` P-312 — o que o QA pediu.
- `tests/e2e/specs/visual/scene.visual.spec.ts` — o spec que hoje está `fixme` por QA-220 (não altere; é do QA).
- `packages/office-engine/API.md`, `packages/office-engine/src/api.ts` (`DeterministicOptions`, `Clock`, `advance`, `renderNow`).
- `apps/desktop/src/preload/shell-info.ts` — formato atual de `escritorioShell` (`preload`, `version`, `perfHook`). Não altere.

## Restrições
- Next 16, React 19, TypeScript estrito. Sem `"use client"` novo fora do que já é client. Sem `eval`/`new Function`.
- A CSP do app impõe Trusted Types: não use `innerHTML`, `script.src` nem nada parecido.
- **Não rode `next build`, nem o build do desktop, nem o E2E.** O lead faz o build uma vez, no fim. O usuário está usando o PC:
  vitest com `--maxWorkers=2`.
- Não faça commit. Não rode `pnpm install`.

## Fora de escopo
- A parte do main/preload (`ESCRITORIO_TEST_DETERMINISTIC=1` → `escritorioShell.deterministic`): o lead pede ao backend.
- As baselines visuais e o spec do QA.

## Entrega
Escreva o relatório completo em `docs/techlead/relatorios/O3-CORR-2.1-frontend-ui.md` e retorne o resumo no formato do
protocolo (`C:/Users/igord/.claude/time-dev/PROTOCOLO.md` §6).
