# @escritorio/e2e

Testes de ponta a ponta, de regressão visual e de acessibilidade do app desktop (Electron 45 + Next 16), com Playwright for Electron (`@playwright/test` 1.64.1, sem baixar browsers: o `_electron` usa o binário do pacote `electron`). Axe-core (`@axe-core/playwright`) para WCAG 2.2 A/AA.

## Como rodar

```bash
pnpm build                          # na raiz: gera apps/desktop/dist e apps/web/out (pré-requisito)
# As janelas ficam OCULTAS por padrão (ESCRITORIO_TEST_HIDE_WINDOW=1); E2E_VISIBLE=1 mostra.
pnpm --filter @escritorio/e2e test  # abre janelas reais do Electron, uma por teste
```

- Cada teste usa um `userData` temporário próprio (`helpers/isolate-user-data.cjs` redireciona `app.setPath('userData')`), então um Escritório aberto por você não atrapalha e não há estado compartilhado (ver `docs/techlead/pedidos/O1-QA-00.md`, P-1). `workers` fica em 1 por padrão; `--workers=N` funciona.
- O build precisa estar coerente: depois de mudar `apps/web`, rode `pnpm build` de novo (o manifesto de CSP em `apps/desktop/dist` guarda os hashes dos scripts inline; build web sem build desktop deixa a página sem hidratar e o `launchApp()` avisa).
- Sem o build, `launchApp()` falha dizendo o que falta e o comando para gerar.
- Um spec ou teste: `pnpm --filter @escritorio/e2e exec playwright test specs/security/csp.spec.ts -g "eval"`.
- Estabilidade: `pnpm --filter @escritorio/e2e exec playwright test --repeat-each=3`.
- `lint` e `typecheck`: `pnpm --filter @escritorio/e2e lint` e `... typecheck`.

## Artefatos

`retries: 0`. Em caso de falha, cada teste anexa o trace (`trace.zip`, com screenshots e snapshots do DOM), o log do processo main, o console do renderer e um screenshot da janela. Passou, nada é guardado. Vídeo não é gravado (exige o ffmpeg do Playwright, que não é baixado).

- Local: `tests/e2e/node_modules/.cache/e2e/` (`test-results/` e `playwright-report/`). Abrir um trace: `pnpm --filter @escritorio/e2e exec playwright show-trace <trace.zip>`; o relatório: `pnpm --filter @escritorio/e2e exec playwright show-report node_modules/.cache/e2e/playwright-report`.
- CI: definir `E2E_ARTIFACTS_DIR` para uma pasta a publicar.

## Estrutura

| Caminho                                                  | O quê                                                                                                                                                        |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `helpers/fixtures.ts`                                    | `test`/`expect` com a fixture `desktop`: um app novo por teste, trace e logs em falha, fecha no teardown                                                     |
| `helpers/launch.ts`                                      | `launchApp()`, `waitForHydration()`                                                                                                                          |
| `helpers/main-log.ts`                                    | coleta do stdout/stderr do main (`[security] blocked ...`)                                                                                                   |
| `helpers/csp.ts`                                         | gravador de violações de CSP e `expectNoCspViolations()`                                                                                                     |
| `helpers/a11y.ts`                                        | `expectNoSeriousViolations(page, { include, exclude })` (axe, WCAG 2.2 AA, falha em serious/critical)                                                        |
| `helpers/feed.ts`                                        | `feedFixture()`/`createFeeder()`: grava as fixtures como linhas de spool (`tests/fixtures/qa/to-spool.ts`) lidas pelo ingestor real                          |
| `helpers/sandbox.ts`                                     | sandbox por teste, trava `assertSandboxEnv` e carimbo do `~/.claude/settings.json` real                                                                      |
| `helpers/ctl.ts`, `hooks-bin.ts`, `dialogs.ts`, `app.ts` | hook de controle de produção, binários copiados no sandbox, stub de diálogos do Windows, helpers de IPC e de lista                                           |
| `helpers/window.ts`                                      | tamanho de conteúdo fixo para screenshots                                                                                                                    |
| `specs/smoke.spec.ts`                                    | janela, título, h1, lang, hidratação, preload, sem Node no renderer                                                                                          |
| `specs/security/*.spec.ts`                               | CSP, navegação/janelas, permissões, protocolo `app://` (gate O3, `docs/seguranca/gate-o3.md`)                                                                |
| `specs/a11y/*.spec.ts`                                   | axe + teclado + estrutura                                                                                                                                    |
| `specs/visual/*.spec.ts`                                 | `toHaveScreenshot` das telas em DOM; a cena (canvas) está `fixme` por QA-220                                                                                 |
| `specs/flows/f1..f7-*.spec.ts`                           | os 7 fluxos críticos do PLANO §13 contra o app real (F4 passos 8 a 17 com o SDK de roteiro; `fixme` só QA-230/231/232/233/235; `f2b` = QA-101 ponta a ponta) |
| `specs/zz-isolation-guard.spec.ts`                       | guarda de isolamento (roda por último)                                                                                                                       |

## Como adicionar um spec

1. Crie `specs/<área>/<nome>.spec.ts` e importe `test`/`expect` de `../../helpers/fixtures.ts` (não de `@playwright/test`).
2. Use a fixture: `test('...', async ({ desktop }) => { const { page, app, mainLog } = desktop; ... })`.
3. Seletores por role/label/texto acessível (`getByRole`, `getByLabel`); `data-testid` só sem alternativa acessível.
4. Espere por estado: asserções web-first, `expect.poll(...)`, `page.waitForFunction`. Nunca `waitForTimeout`, nunca `force: true`.
5. Para axe: `await expectNoSeriousViolations(page, { include: [...], exclude: [...] })`. Documente cada `exclude`.
6. Integrações externas (pagamento, CRM, API) só com sandbox ou stub; nunca serviço real. O app bloqueia qualquer rede externa (CSP e `onBeforeRequest`).
7. Teste que ainda não pode passar: `test.fixme(titulo, { annotation: { type: 'fixme', description: '<motivo>' } }, corpo)`.

## Regressão visual

- Baselines em `specs/visual/<spec>-snapshots/<nome>-<plataforma>.png` (uma por plataforma; hoje só `win32`).
- Gerar/atualizar: `pnpm --filter @escritorio/e2e test:update-snapshots`. **Abra cada imagem nova ou alterada e confira antes de commitar.** Gere no mesmo ambiente do CI.
- Tolerância (config): até 0,1 % dos pixels (`maxDiffPixelRatio: 0.001`), animações desligadas, cursor oculto. Não afrouxe; se precisar, documente no teste.
- A janela é redimensionada para 1280x800 de conteúdo (`helpers/window.ts`). Conteúdo dinâmico entra em `mask`.
