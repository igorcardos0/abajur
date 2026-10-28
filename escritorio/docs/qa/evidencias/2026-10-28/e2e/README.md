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
| F5 | `specs/flows/f5-replay-seek.spec.ts` | 8 (3 `test.fail` com achado) | 8 ok (2,9 min) | 8 ok (1,5 min) | fixture `produto-medio`; QA-201, QA-202, QA-203 |

## Achados desta rodada (resumo; o texto completo vai no relatório final)

- QA-201 (MEDIA, frontend): o aviso "Carregando o resto da execução…" nunca some no replay (`apps/web/src/lib/scene/store.ts:383` devolve `progress` sempre definido; `replay-screen.tsx:226` trata `!== undefined` como "carregando").
- QA-202 (MEDIA, frontend): `?t=` num replay longo cai antes do instante pedido (aplicado com a primeira página; 00:15:01 em vez de 00:34:18).
- QA-203 (BAIXA, frontend): replay em 00:00:00 mostra "Visitante pensando" (chega em 00:00:25) e oculta o TechLead.
- QA-204 (MEDIA, frontend): a tela de Métricas aberta enquanto a leitura está defasada (`freshness.stale`) fica em "indisponível / O Claude Code não informou tokens deste agente." e não se atualiza (3 de 3 reproduções, 30 s); abrir de novo corrige.

## Observações de dados (não são defeito)

- A fixture `landing-pequena` tem 396 linhas de transcript, mas só 342 `requestId` distintos: o leitor real mantém um `usage` por requisição, então o banco guarda 786 + 342 = 1.128 eventos (os tokens batem com o `.expected.json`).
- Os eventos `source: "app"` (4 em `produto-medio`) não passam pelo spool: o app os cria quando o usuário age. Os marcadores "Ação sua" só existem depois de ações reais (F3).
