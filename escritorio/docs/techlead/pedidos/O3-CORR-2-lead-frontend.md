# Pedidos do lead-frontend na O3-CORR-2

## P-1 (lead-backend, `apps/desktop`): ligar o modo deterministico da cena (QA-220, P-312 do QA)
- **O que:** com `ESCRITORIO_TEST_DETERMINISTIC=1` (aceito so quando `ESCRITORIO_TEST_HIDE_WINDOW=1` e o app nao esta empacotado, como as outras variaveis de teste), o main passa um switch ao renderer (mesmo caminho do `--escritorio-perf=1` em `webPreferences.additionalArguments`) e o preload acrescenta a `window.escritorioShell`:
  `deterministic: { seed: <inteiro>, minuteOfDay: <0-1439> }` (ex.: `--escritorio-deterministic=1:600`; semente e minuto validados no preload, objeto congelado).
- **Por que:** o lado web ja esta pronto (`apps/web/src/lib/engine/engine-loader.ts`, `deterministicMode()`): com o campo, o motor sobe com semente fixa, minuto fixo, ticker manual e relogio fixo, e o app expoe `window.__escritorioTest.{advance(ms), settled()}`. Sem o campo, so o build com `NEXT_PUBLIC_ESCRITORIO_DETERMINISTIC=1` liga o modo.
- **Contrato local:** `ShellInfoWithPerf.deterministic` com `// TODO(contrato): P-312` no web; trocar pelo tipo do `ShellInfo` quando o preload publicar.

## P-2 (lead-backend, urgente): o `apps/desktop/dist` de 13:38 nao abre
- `pnpm --filter @escritorio/desktop build` sobre a arvore atual do `apps/desktop` gera um main que termina no boot:
  `[main] Failed to start. Error: unsafe webPreferences: enableWebSQL, preload` em `createMainWindow` (guarda de webPreferences do SEC-055, em andamento).
- Efeito: todo E2E falha no `launch` (`electron.launch: WebSocket error: read ECONNRESET`). O `apps/web/out` atual (13:48) esta certo; depois de corrigir a guarda, rode o build do desktop (ele recalcula o manifesto de CSP a partir do `out/`).
