# O3-QA-01.2: evidências do E2E (progresso por fatia)

Retomada de 2026-10-28. Máquina em uso: janelas do Electron OCULTAS (`ESCRITORIO_TEST_HIDE_WINDOW=1`, padrão do `launchApp()`; `E2E_VISIBLE=1` mostra), 1 worker, `retries: 0`, shell em prioridade BelowNormal.

Build testado: `apps/desktop/dist/main/index.mjs` de 2026-10-28 06:41 (o build não foi refeito; o que ele não tem de P-6/P-7/P-8/CORR-04 não é achado do produto).

Comando geral: `pnpm --filter @escritorio/e2e exec playwright test <arquivo>` (a partir da raiz do repositório) ou `pnpm exec playwright test <arquivo>` dentro de `tests/e2e`.

## Fatias

| Fatia | Spec | Testes | Execução 1 | Execução 2 | Notas |
| --- | --- | --- | --- | --- | --- |
| F1 | `specs/flows/f1-evento-externo.spec.ts` | 3 | 3 verdes (18,1 s) | 3 verdes (18,3 s) | variante B, fixture `landing-pequena`, spool -> ingestor real |
| F1 B1/B2/B5 | `specs/flows/f1b-pipeline-real.spec.ts` | 3 | 3 verdes (21,0 s) | pendente | app fechado, duplicata + reinício, metadados |
| F6 | `specs/flows/f6-metricas-fixture.spec.ts` | 6 (1 `test.fail` com achado) | 6 ok (1,2 min) | 6 ok (1,1 min) | oráculo = `.expected.json`; IPC por agente + tela; QA-204 |
| F2 | `specs/flows/f2-mensagem-agente-externo.spec.ts` | 3 | 3 ok (24,5 s) | 3 ok (20,5 s) | servidor de controle real + `escritorio-hook-ctl.exe` de produção; entrega única, SR-034, 8.000 caracteres, Esc/SR-113 |
| F3 | `specs/flows/f3-pausar-retomar-parar.spec.ts` | 3 | 3 ok (32,4 s) | 3 ok (31,4 s) | pausa/retomada com hooks retidos (B1/B2), C7, parada (B5 com reinício), C8; expiração da pausa NAO coberta (sem relógio de teste) |
| F7 | `specs/flows/f7-hooks-settings.spec.ts` | 20 (1 `test.fail` com achado) | 20 ok (2,2 min) | 20 ok (2,5 min) | C01..C12, tela de Configurações, `--escritorio-uninstall-hooks`; QA-210 |
| F5 | `specs/flows/f5-replay-seek.spec.ts` | 8 (3 `test.fail` com achado) | 8 ok (2,9 min) | 8 ok (1,5 min) | fixture `produto-medio`; QA-201, QA-202, QA-203 |

| F4 | `specs/flows/f4-novo-projeto-hospedado.spec.ts` | 4 + 4 `fixme` (QA-211) | 3 execucoes seguidas verdes | - | formulario ate "Not logged in" |
| Guarda | `specs/zz-isolation-guard.spec.ts` | 3 | ok | ok | trava e carimbo do `settings.json` real |
| axe | `specs/a11y/screens.spec.ts` | 12 (3 `test.fail`, QA-213) | ok | nao repetida | saidas em `axe/*.json` (20 estados, 0 moderate/minor) |
| Teclado | `specs/a11y/keyboard.spec.ts` | 13 (4 `test.fail`) | ok | nao repetida | A-01, A-02, A-04, A-06, A-09, A-10 |
| Visual | `specs/visual/screens.visual.spec.ts` | 10 (`fixme` ate haver baseline) | pendente | - | ver relatorio, secao 4 |

**BUILD:** tudo acima foi provado contra `apps/desktop/dist` de 06:41. A partir das 11:34 outros leads reconstruiram o build (11:34, 11:37, 11:59, 12:04, 12:08) e, de 11:37 em diante, a navegacao dentro da janela deixa o `<main>` vazio (QA-221): suite completa contra ele = 79 ok, 51 falhas, 11 puladas (22,1 min). Relatorio: `docs/techlead/relatorios/O3-QA-01.2-qa-e2e-visual-a11y.md`.

## Achados desta rodada (resumo; o texto completo vai no relatório final)

- QA-201 (MEDIA, frontend): o aviso "Carregando o resto da execução…" nunca some no replay (`apps/web/src/lib/scene/store.ts:383` devolve `progress` sempre definido; `replay-screen.tsx:226` trata `!== undefined` como "carregando").
- QA-202 (MEDIA, frontend): `?t=` num replay longo cai antes do instante pedido (aplicado com a primeira página; 00:15:01 em vez de 00:34:18).
- QA-203 (BAIXA, frontend): replay em 00:00:00 mostra "Visitante pensando" (chega em 00:00:25) e oculta o TechLead.
- QA-204 (MEDIA, frontend): a tela de Métricas aberta enquanto a leitura está defasada (`freshness.stale`) fica em "indisponível / O Claude Code não informou tokens deste agente." e não se atualiza (3 de 3 reproduções, 30 s); abrir de novo corrige.
- QA-210 (MEDIA, backend/frontend): "Reparar hooks" num executável adulterado devolve `CONFLICT` e a tela diz "Algo mudou enquanto você agia", sem dizer que o programa foi alterado nem como restaurá-lo.
- QA-205 a QA-209, QA-211 a QA-221: ver o relatório final (tabela completa com área dona, reprodução e correção).

## Observações de dados (não são defeito)

- A fixture `landing-pequena` tem 396 linhas de transcript, mas só 342 `requestId` distintos: o leitor real mantém um `usage` por requisição, então o banco guarda 786 + 342 = 1.128 eventos (os tokens batem com o `.expected.json`).
- Os eventos `source: "app"` (4 em `produto-medio`) não passam pelo spool: o app os cria quando o usuário age. Os marcadores "Ação sua" só existem depois de ações reais (F3).
