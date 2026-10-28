# Pedidos da O1-BE-02d (lead-backend #8, frente O1-BE-02d.2 backend-api)

Conforme `docs/techlead/tarefas/_regras-paralelo.md` §3: nada abaixo foi alterado em `apps/**`; o techlead roteia ao dono.

## P1 — SEC-009 / P3: evento do IPC tipado como mascarado (`apps/web`, dono: lead-frontend)

**Situação:** a mudança de tipo em `packages/contracts` foi feita, medida e **revertida**, porque introduz 4 erros de
tipo novos em `apps/web` (condição do briefing: "qualquer erro novo em web ou desktop → reverter"). O desktop
(`apps/desktop`) não teve nenhum erro novo.

**O quê (a proposta que foi testada).** Em `packages/contracts/src/ipc.ts`:

```ts
export const MaskedEventSchema = NormalizedEventSchema.brand<'MaskedByMain'>();
export type MaskedEvent = z.output<typeof MaskedEventSchema>;
// getSessionTimeline.output: pageSchema(MaskedEventSchema)
// onEvents:                  subscribe(z.strictObject({ events: list(MaskedEventSchema) }))
```

O `.brand()` do zod 4.3 só marca o **tipo de saída** (`z.output`): `z.input`, o parse e o valor em runtime não mudam
(testado: aceita e recusa exatamente o que o `NormalizedEventSchema` aceita e recusa; `MaskedEvent` é subtipo de
`NormalizedEvent`, então quem **consome** continua compilando). `@escritorio/contracts` não pode importar
`@escritorio/core` (o core depende do contrato), então a marca é `'MaskedByMain'` e não `RedactedEvent`; o renderer
continua passando o evento por `trustRedacted(event, 'ipc')` (pedido P2 do frontend, `O1-BE-02a.md`).

**Onde quebra.** Quem **produz** o valor de saída com o tipo `NormalizedEvent` (sem a marca) deixa de compilar. Só o
`apps/web`; o `apps/desktop` e o `packages/contracts` passaram limpos:

| Arquivo | Linha | Erro |
|---|---|---|
| `apps/web/src/lib/fixtures/handlers-queries.ts` | 109 | `getSessionTimeline` do adaptador de fixtures devolve `NormalizedEvent[]`; falta `[$brand]` (TS2322) |
| `apps/web/src/lib/fixtures/world.ts` | 313 | `bus.emit('onEvents', { events: events.slice(...) })` com `readonly NormalizedEvent[]` (TS2322) |
| `apps/web/src/components/console/session-console.v12.test.tsx` | 116 | `overrideApi(..., { getSessionTimeline })` devolve itens sem a marca (TS2719) |
| `apps/web/src/components/console/session-console.v12.test.tsx` | 123 | `pushChannel<{ events: NormalizedEvent[] }>().subscribe` não serve de `onEvents` (TS2322) |

**Por que acontece.** O adaptador de fixtures do web **faz o papel do main**: ele é quem "mascara" e entrega. Sem um
ponto único que declare "isto saiu mascarado", cada fixture precisaria de um cast.

**Proposta de adoção (duas mudanças pequenas, em ordem):**
1. `apps/web` (lead-frontend): um único helper no adaptador de fixtures, por exemplo
   `const maskedByFixture = (e: NormalizedEvent): MaskedEvent => e as MaskedEvent` (um cast **num lugar só**, com o
   comentário de que a fixture é sintética e já passou pelo `redact`), usado em `handlers-queries.ts`, `world.ts` e nos
   dois testes. Isso encaixa com o P2 (`trustRedacted(event, 'ipc')` no ponto único de recepção do `store.ts`).
2. `packages/contracts` (lead-backend): aplicar a mudança de `ipc.ts` acima, os testes de `MaskedEventSchema` (aceita e
   recusa igual ao `NormalizedEventSchema`; `expectTypeOf<MaskedEvent>().toExtend<NormalizedEvent>()`;
   `// @ts-expect-error` para atribuir `NormalizedEvent` a `MaskedEvent`; `z.input` igual) e a nota no
   `docs/contratos/ipc.md` (linhas de `getSessionTimeline` e `onEvents`: `Page<MaskedEvent>` / `MaskedEvent[]`; changelog:
   "só tipo, sem mudança de runtime, sem subir a versão do contrato").

   Os testes e o patch estão descritos aqui; a implementação revertida cabe numa tarefa de ~20 linhas de contrato.

**Alternativa sem tocar nas fixtures:** exportar `MaskedEventSchema`/`MaskedEvent` sem trocar `IPC_CONTRACT`, e o web usar
`MaskedEvent` só na recepção (`trustRedacted(event: MaskedEvent, 'ipc')`). Perde o efeito de "o tipo do canal diz que o
main mascarou" (continua a ser uma convenção), mas não quebra ninguém. Se o frontend preferir, a exportação sozinha pode
entrar já.

## Resultado da medição (linha de base × depois)

Ver `docs/techlead/relatorios/O1-BE-02d.2-backend-api.md`, seção "Verificação".
