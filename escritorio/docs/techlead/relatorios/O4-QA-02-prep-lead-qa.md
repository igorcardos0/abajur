# O4-QA-02 (preparação) - lead-qa

Feito pelo próprio lead-qa, sem subagentes. Nada executado contra o ~/.claude real, nenhum Electron aberto, nenhum build.

## Entregas
- `docs/qa/validacao-real.md`: roteiro PT-BR (passos 0 a 10, prints, metas M1-M6, plano de reversão pelo backup datado).
- `tests/e2e/real/`: `lib.ts`, `pre-check.ts`, `post-install.ts`, `metrics.ts` (resources/latency/hooks), `post-uninstall.ts`, `restore.ts` (só escreve com `--apply`), `window-all.ts`, `lib.test.ts` (6 testes node:test).
- Scripts no `tests/e2e/package.json`: `window:all`, `real:pre`, `real:post-install`, `real:metrics`, `real:post-uninstall`, `real:restore`, `test:real`.
- `tests/perf/scripts/reduce-scene.mjs`: já importava `assumeRedacted` de `@escritorio/core/trusted` (corrigido por outro lead antes). Verificado: `team-spool.test.ts` 20/20 (roda o script em processo filho) e lint do perf limpo. Sem alteração minha.

## Verificação
lint e typecheck do e2e limpos; `test:real` 6/6; dry-runs contra pastas temporárias não gravaram nada.

## Limites e decisões
- App instalado não expõe `app.getAppMetrics()`: RAM/CPU vêm do Windows (mesma soma). Pedido opcional: expor diagnóstico no app.
- RNF-02 real mede hook->banco (limite inferior de hook->tela).
- Caminho do app instalado assumido (`%LOCALAPPDATA%\Programs\Abajur|Escritorio`, `Program Files`); ajustável por `--app-dir`. Confirmar com a O4-IN-02.
- `window:all` não roda `pnpm verify` por padrão (ele reconstruiria sem a flag de tripwire); `--with-verify` roda antes do build.
- Baselines regravadas não são aprovadas sem olhar os PNG (lista com SHA-256 no resumo).
