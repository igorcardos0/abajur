# Pedidos do lead-frontend na CORRECAO do ciclo 1 (O3-CORR-1)
De: lead-frontend | Para: techlead (que encaminha) | Data: 2026-10-28

Tudo abaixo está fora de `apps/web/**`. O que depende de cada pedido está dito em cada item, e o que o frontend já entregou não espera por eles.

## P-1. CSP de produção: Trusted Types e estreitamento das diretivas (SEC-027, SR-120)
Dono: lead-backend (`apps/desktop/src/main/csp.ts`, `protocol-handler.ts`) em coordenação com o lead-infra (manifesto, smoke). Prioridade: fecha o SR-120 e o SEC-027.

O frontend entregou a política `default` de Trusted Types (inline no `<head>`, `apps/web/src/lib/trusted-types/`) e mediu o app real em janela oculta, todas as telas, com a CSP de produção atual: **6 a 31 relatórios por tela antes** (carregamento de chunks por `script.src` e a regra de estilo do Radix Select por `innerHTML`) e **0 depois**, e **0 violações impostas** com Trusted Types imposto e com a CSP estreitada (ver `docs/frontend/trusted-types.md`, §3). Falta só o cabeçalho:

1. `TRUSTED_TYPES_REPORT_ONLY` (`csp.ts:77`) passa de `require-trusted-types-for 'script'` para
   `require-trusted-types-for 'script'; trusted-types default`.
   - **O nome é `default`, não `escritorio-default`.** O navegador só converte sozinho as strings que o Next e o Radix passam aos *sinks* quando a política se chama `default`; uma política com outro nome exigiria que cada chamador a invocasse, e os chunks do Next não o fazem.
   - Com 0 violações medidas, o SR-120 manda impor: mover a diretiva do cabeçalho `Content-Security-Policy-Report-Only` para o `Content-Security-Policy` (em `buildProductionCsp`). Se o techlead preferir uma rodada a mais em report-only, o SR-120 fica atendido pela decisão registrada em `docs/frontend/trusted-types.md` §4, com a data de virada.
   - Em dev (`buildDevelopmentCsp`) nada muda: sem Trusted Types, porque o `next dev` usa `eval`.
2. SEC-027: estreitar `lockedDirectives()` e o `default-src` ao §4.12 do threat model. O frontend provou (§3 do mesmo documento) que o app não precisa de nenhuma das diretivas largas:

| Diretiva | Hoje | Proposta | Prova |
|---|---|---|---|
| `default-src` | `'self'` | `'none'` | todas as diretivas de busca que o app usa já estão listadas |
| `font-src` | `'self' data:` | `'self'` | as fontes são arquivos `.woff2` (`next/font`); 0 `url(data:` no CSS do export |
| `media-src` | `'self' blob:` | `'none'` | sem `<audio>`/`<video>`; o som é WebAudio (ADR-006) e não passa por `media-src` |
| `worker-src` | `'self' blob:` | `'none'` | nenhum `new Worker`; o PixiJS só cria worker em `Assets.load`, que o app não usa (`preferWorkers`); 0 violações em todas as telas com `worker-src 'none'` |
| `manifest-src` | `'self'` | `'none'` | o export não tem `<link rel="manifest">` |

   `img-src 'self' data: blob:`, `connect-src 'self'` e o resto já estão como o §4.12. O teste `csp.test.ts` e o `csp.spec.ts` do QA precisam do valor novo.
3. Reverificação: depois da mudança, rodar `tests/e2e/specs/security/csp.spec.ts` (hoje espera `report-only` literal em `csp.spec.ts:53`) e o smoke; e uma passada do E2E inteiro com o app já no modo imposto, porque só o E2E exercita todas as interações.

## P-2. `detectSecrets` em `@escritorio/core` (SR-116)
Dono: lead-backend. O SR-116 manda o tripwire usar o `detectSecrets` de `packages/core`, que **não existe** (`rg detectSecrets packages/core` = 0). O frontend usou o que há: um `createRedactor(RULES_FILE)` privado, em que "detectar" é "o motor mudaria este texto", e os ids das regras saem dos contadores do próprio motor (`apps/web/src/lib/ipc/secret-detector.ts`). Funciona e está testado, mas depende do motor mascarar para detectar e lê `stats` internos.

Proposta: exportar de `@escritorio/core/redact`
```ts
/** Ids das regras que casam com `text` (vazio = nada). Só detecção: não devolve o texto nem o trecho casado. */
export function detectSecrets(text: string, options?: RedactOptions): readonly string[];
```
Quando existir, `secret-detector.ts` passa a chamá-la (troca de um arquivo; o contrato do tripwire não muda).

## P-3. Tripwire ligado no build do E2E (SR-162)
Dono: lead-qa. O tripwire fica desligado em todo build (o `next.config.ts` fixa `NEXT_PUBLIC_ESCRITORIO_TRIPWIRE=0`). Para o E2E provar "0 disparos" na janela real, o build dele precisa de
`NEXT_PUBLIC_ESCRITORIO_TRIPWIRE=1 pnpm --filter @escritorio/web build`. Um disparo vira `console.error` com a regra e o caminho do campo (nunca o valor) e um erro não tratado na página (`pageerror`).

## P-4. Lint do `assumeRedacted` (SEC-044)
Dono: lead-backend (mover o `assumeRedacted` de `packages/core/src/ports.ts:29` para `@escritorio/core/trusted` ou para os utilitários de teste). O lado do web já está feito: `eslint.trust-boundary.mjs` proíbe importá-lo de `@escritorio/core` em qualquer arquivo de `apps/web/src` (hoje 0 usos). Se o backend o mover para `/trusted`, o bloco de lint passa a proibi-lo também de lá, fora da store da cena e das fixtures: me avise, é uma linha.
