# Tarefa O1-BE-02d.2 — Contrato `redact-regras.md` v1 e evento do IPC tipado como redigido
Para: backend-api | De: lead-backend (#8) | Onda: 1 | Tipo: ESPECIFICACAO | Modelo: sonnet

## Contexto
App Escritório (raiz `C:\Users\igord\Desktop\AGENTES\escritorio`, plano `docs/techlead/PLANO.md`). O `redact`
mascara segredos no hook Rust (`packages/hooks/native/crates/escritorio-redact`) e no ingestor TS
(`packages/core/src/redact`), ambos dirigidos por `packages/core/redact/rules.json` (hoje 1.1.0, sha256 do arquivo
`8b7116a3568125968f92f70eb68aa0b00b148109605ff7cd3b9165af13d51ecd`, `REDACT_VERSION 1.1.0+5b6167a21da1`). O
contrato `docs/contratos/redact-regras.md` ainda é a **v0** (proposta de 2026-10-27) e está desatualizado: caminhos,
`max_sequences`, marcador novo e três semânticas novas do motor. Em paralelo, outro sub porta as semânticas para o Rust.

Leia: `docs/techlead/pedidos/O1-BE-02a.md` (P1 e P3), `docs/techlead/pedidos/O1-BE-02b.md` §5 (linha
`redact-regras.md`), `docs/techlead/relatorios/O1-BE-02a-lead-backend.md` (identificação do catálogo, SEC-003..018),
`packages/core/src/redact/engine.ts` (cabeçalho e `pass`), `views.ts` (`findBase64Sequences`),
`packages/core/src/redact/__fixtures__/conformidade.jsonl` e `regressao.jsonl`, `packages/core/src/redact/redos.test.ts`,
`packages/core/src/redacted.ts` e `ports.ts` (`RedactedEvent`).

## ATENÇÃO — SEC-004 em mudança
A revisão de segurança achou um contorno no recorte em volta de marcador (SEC-004) da 1.1.0. O lead #9 está
corrigindo em `packages/core` e vai publicar a semântica nova numa seção **"SEC-004b"** de
`docs/techlead/pedidos/O1-BE-02a.md`, com um `REDACT_VERSION` novo. No contrato:
- descreva o SEC-004 **pela seção SEC-004b** se ela existir quando você escrever;
- se não existir, escreva a subseção do recorte com o texto `Pendente: semântica SEC-004b (pedido O1-BE-02a)` e um
  resumo do problema, sem documentar a regra antiga da 1.1.0 como vigente. Eu completo depois.
- Antes de entregar, confira o `REDACT_VERSION` no disco (linha `meta` de `conformidade.jsonl`) e use o valor real.

## Objetivo
`redact-regras.md` v1 descreve fielmente o formato e a semântica que os dois motores implementam, com vetores; e o
evento que sai do IPC fica tipado como mascarado, se isso não quebrar os consumidores.

## Entregáveis
1. `docs/contratos/redact-regras.md` **v1**:
   - cabeçalho/tabela de versão e changelog v1 (data 2026-10-28, O1-BE-02d), mantendo o histórico v0;
   - §2 com os caminhos reais: arquivo de produção `packages/core/redact/rules.json`; Rust embute via `build.rs`, que
     **falha** sem o arquivo; `ESCRITORIO_REDACT_RULES` só com a feature `test-rules` (SEC-029); hash do exe no
     manifesto;
   - §3: `marker_types` inclui `base64_nao_examinado`; `max_sequences` deixa de ser "teto" e passa a ser "quantas
     sequências são reescaneadas; acima dele, a sequência imprimível é mascarada";
   - §6 reescrita como semântica normativa, em passos numerados (use o cabeçalho de `engine.ts` como base: marcadores
     protegidos, visões, segredos conhecidos, regras por prioridade × visões, continuação, base64, propagação ≥ 12 e
     ≤ 4096 unidades UTF-16, substituição, ponto fixo ≤ 6 passadas, falha fechada), com as semânticas novas:
     **SEC-005** (base64 não examinado: amostra de 768 bytes, UTF-8 com perda, ≥ 900‰ imprimível; e examinada
     truncada > 16 KiB sem acerto), **SEC-018** (cauda de token `[A-Za-z0-9+/=_.~-]` para kinds `jwt`/`header`, até a
     primeira posição coberta, nunca na passada final do JSON; propagação do valor casado com reaplicação da cauda;
     regra `jwt_long_payload`), **SEC-004b** (conforme o aviso acima). Cada semântica com os ids dos vetores que a
     provam (`borda:sec004_*`, `borda:sec005_*`, `borda:sec018_*`, `P-R015..P-R022`, `N-R004..N-R006`) e um exemplo
     curto de entrada → saída (só valores sintéticos `EXEMPLOFALSO…`, copiados dos vetores);
   - §8 com o `REDACT_VERSION` vigente e a regra de cálculo;
   - §9: conformidade = os dois motores passam `conformidade.jsonl` byte a byte (Rust: `tests/conformance.rs`; TS:
     `conformance.test.ts`) e o comparador `packages/hooks/scripts/redact-compare.mjs` dá 100 % em texto e evento;
     teste de ReDoS = recheck 4.5.0, backend `pure`, 3 sementes (20261028, 1, 42), SEC-017;
   - §11 riscos atualizados (o SEC-004 residual se a SEC-004b o mantiver; limite de propagação).
2. `packages/contracts` — evento do IPC tipado como redigido (SEC-009/P3):
   - Hoje `packages/contracts/src/ipc.ts` usa `NormalizedEventSchema` em `getSessionTimeline.output`
     (`pageSchema(NormalizedEventSchema)`, ~l. 712) e `onEvents` (~l. 1073). `RedactedEvent` vive em `packages/core`,
     que depende de `contracts` — **não** importe o core (ciclo).
   - Proposta: um schema de saída com marca de tipo só no lado da saída (zod 4.3, `.brand<…>()` afeta `z.output`, não
     `z.input`), ex. `MaskedEventSchema = NormalizedEventSchema.brand<'MaskedByMain'>()` + tipo exportado
     `MaskedEvent`, documentado como "o main mascarou; o renderer ainda passa por `trustRedacted(…, 'ipc')`". Ajuste os
     dois usos e o `docs/contratos/ipc.md` (nota curta + changelog), se o contrato for alterado.
   - **Condição:** só mantenha a mudança se não quebrar os consumidores. Antes de mexer, tire a LINHA DE BASE de:
     `pnpm --filter @escritorio/contracts lint typecheck test`, `pnpm --filter @escritorio/desktop typecheck test` e
     `pnpm --filter @escritorio/web typecheck test` (confira os nomes reais dos pacotes; Vitest com `--maxWorkers=4`).
     Esses pacotes podem já ter falhas de trabalho em andamento de outros leads: compare o conjunto de erros/falhas
     antes e depois. Se a mudança introduzir qualquer erro novo em web ou desktop (ex.: o main emite eventos tipados
     pela saída do schema e precisaria de cast), **reverta a mudança de tipo** e registre um pedido em
     `docs/techlead/pedidos/O1-BE-02d.md` (o quê, onde quebra, proposta). Não altere `apps/**`.
   - Teste em `packages/contracts` cobrindo o novo schema (parse aceita/recusa igual ao `NormalizedEventSchema`; o tipo
     de saída é a marca: teste de tipo com `expectTypeOf` ou `// @ts-expect-error`).

## Critérios de aceite
- [ ] `pnpm --filter @escritorio/contracts lint typecheck test` verde;
- [ ] web e desktop sem nenhum erro/falha nova em relação à linha de base (cole as duas contagens);
- [ ] `redact-regras.md` v1 sem contradição com `engine.ts`/`views.ts` (cada afirmação normativa rastreável a uma linha
      de código ou vetor; liste no relatório as que você verificou);
- [ ] `pnpm exec prettier --check docs/contratos/redact-regras.md` (e os arquivos TS alterados) limpo.

## Escopo de arquivos
- Pode criar/alterar: `docs/contratos/redact-regras.md`, `docs/contratos/ipc.md` (só a nota do evento),
  `packages/contracts/src/**`, `docs/techlead/pedidos/O1-BE-02d.md`, `docs/techlead/relatorios/O1-BE-02d.2-backend-api.md`.
- Não pode alterar: `packages/core/**`, `packages/hooks/**`, `apps/**`, `packages/contracts/redact/**`, demais docs,
  `~/.claude/**`. Nada de commit; `pnpm install` só pela trava de `docs/techlead/tarefas/_regras-paralelo.md` §1.

## Fora de escopo
- Implementar semântica em qualquer motor; migrar o renderer para `trustRedacted` (é pedido P2 do frontend).

## Entrega
Relatório em `docs/techlead/relatorios/O1-BE-02d.2-backend-api.md` (protocolo §6, com saídas reais e linha de base ×
depois) e resumo ≤ 40 linhas.
