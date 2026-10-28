# O3-CORR-1b lead-frontend: textos dos códigos de ingestão e Select nativo

Escopo: só `apps/web/**` (mais a evidência em `docs/frontend/evidencias/O3-CORR-1b/`). Sem subagentes.

## 1. Textos PT-BR dos 4 códigos de `lastErrorCode`
- `apps/web/src/lib/i18n/texts.shell.ts`: chaves `ingest-code.disk-low`, `.disk-critical`, `.db-integrity-failed`, `.db-backup-failed`
  (aviso, aviso forte, parada sem reabrir sozinha, backup com nova tentativa). Voz da UX: frase curta, o que houve e o que fazer; sem o código na tela.
- `apps/web/src/lib/format/ingest-code.ts`: `ingestCodeText(code)` e `ingestCodeSeverity(code)`; código desconhecido ou nulo devolve `undefined`.
- Teste: `lib/format/ingest-code.test.ts` (4 códigos, severidade, desconhecido). O teste `source-rules` exige a chave literal no código; atendido.
- PENDENTE (decisão do techlead): o `ConnectionState` do contrato (`packages/contracts/src/ipc.ts`) NÃO traz `lastErrorCode`, então a UI
  ainda não recebe o código. Falta o contrato expor o campo (ex.: `ingestCode` opcional em `getConnectionState`) e o `computeBanners`
  (`components/shell/global-banners.tsx`) chamar `ingestCodeText`. Fora do meu escopo; o texto e a severidade já estão prontos.

## 2. Select do Radix trocado por `<select>` nativo
- Novo `components/ui/native-select.tsx` (`NativeSelect`, `NativeOption`): `fieldClasses` (tokens `input.*`), `appearance-none`, ícone chevron
  por cima, sem estilo inline. Removido `components/ui/select.tsx`.
- `LabeledSelect` agora usa `<label htmlFor>` visível + `NativeSelect`; `metrics-view.tsx` (Projeto e Sessões) idem, com `aria-label`.
- Teclado e papel `combobox` vêm do navegador. `scene-list.tsx`: o Escape devolve o foco a `select` (antes `[role=combobox]`).
- Testes adaptados (`user.selectOptions`, `toHaveDisplayValue`) em building, office, history, metrics, settings e ui; novo teste de
  LabeledSelect (label foca o select, sem `[style]`, axe sem serious/critical).

## 3. Prova no app real (janela oculta, CSP de produção com Trusted Types imposto)
Spec temporário `tests/e2e/specs/zz-select-csp.spec.ts` (apagado). Para cada `<select>`: clique, Escape, Alt+Seta, `selectOption` e volta.
Resultado em `docs/frontend/evidencias/O3-CORR-1b/selects-csp.json`: 15 selects em 5 telas (prédio 4, histórico 3, sessão 2, métricas 2,
configurações/aparência 2): **0 violações impostas, 0 report-only, 0 erros de console**. Antes (Radix): 2 violações `style-src-elem` em
histórico e métricas (`evidencias/O3-CORR-1/tt-depois-imposto.json`).
Observação: o select "Anunciar mudanças" da sessão já era nativo. Os `style=""` que o DOM ainda tem (1 a 3 por tela) são de outros componentes,
cobertos por hash na CSP; não vêm dos selects.

## 4. Verificação (rodada por mim)
- `pnpm --filter @escritorio/web lint`: limpo. `typecheck`: limpo.
- `vitest run --maxWorkers=4`: 69 arquivos, 980 passam, 1 skip.
- `pnpm --filter @escritorio/web build` + `@escritorio/desktop build` (manifesto CSP: 10 HTML, 40 hashes): ok. Preload só com `require("electron")`.

## 5. Para outras áreas
- lead-qa: os E2E que abrem Select do Radix por clique em `option` precisam usar `selectOption`:
  `tests/e2e/specs/a11y/screens.spec.ts:172` (`combobox 'Sessões'`) e `specs/flows/f6-metricas-fixture.spec.ts:224`
  (`toHaveText('cafe-aurora')` vira `toHaveValue`/`toHaveDisplayValue`). Não toquei em `tests/**`.
- Sinalizo: `metrics-cards.tsx` e `metrics/model.ts` aparecem modificados no working tree sem ser por mim (outro lead).
