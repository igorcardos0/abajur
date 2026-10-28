# Relatório O1-BE-02d — Paridade do redact Rust com o TS e contratos
Lead: lead-backend (instância #8) | Para: techlead | Data: 2026-10-28 | STATUS: **APROVADO_COM_RESSALVAS**

> **Ressalvas:**
> 1. O tipo "mascarado" no evento do IPC foi implementado, medido e **revertido**. Ele quebrava 4 pontos de tipo nas
>    fixtures do `apps/web`. O pedido está em `docs/techlead/pedidos/O1-BE-02d.md` (P1).
> 2. Os exes do hook **não são reprodutíveis bit a bit** entre builds. Os hashes abaixo valem só para os binários que
>    estão hoje em `native/target/release`. O manifesto de produção tem que sair do mesmo build que é empacotado (O4).
> 3. `observe-rules` p95 absoluto ficou em 51,7 ms. Melhorou em relação aos 55,9 ms do lead #3, mas continua acima dos
>    50 ms. A ressalva é antiga e vem do piso de processo da máquina: o interno está em 13 ms.

## Identificação final (conferida no disco às 06:40)
O alvo mudou três vezes durante a tarefa: o lead #9 republicou a SEC-004b como 1.1.1, depois 1.1.2 e por fim 1.1.3.
Entrego contra a **1.1.3**.

| Item | Valor |
|---|---|
| `rules.json` | `catalog_version` **1.1.3**, sha256 do arquivo `1425669a4b7ba7268e1a50cf147fbecede84bba5a3f491d117f7ed40992735df` |
| Forma canônica | 73 723 bytes UTF-8, sha256 `3a6a25388daac3d5df2ec0e06a78fe57ca85b5c6e5fd988957ab8b31f9124581`, igual no TS e no Rust |
| `REDACT_VERSION` | **`1.1.3+3a6a25388daa`**. É o mesmo em `computeRedactVersion`, na linha `meta` de `conformidade.jsonl` (320 casos), no Rust e no `escritorio-hook.exe version` |

## Delegações
| Sub | Modelo | Frente | Briefing | Resultado |
|---|---|---|---|---|
| backend-dados-cache | opus | Porte SEC-005, SEC-018 + `jwt_long_payload` e SEC-004b 1.1.3 no crate; `tests/conformance.rs`; corpus + regressão; desempenho | `tarefas/O1-BE-02d.1-backend-dados-cache.md` | concluído; relatório `relatorios/O1-BE-02d.1-backend-dados-cache.md` |
| backend-api | sonnet | `redact-regras.md` v1; marca de tipo no evento do IPC (condicional) | `tarefas/O1-BE-02d.2-backend-api.md` | concluído, com o tipo revertido conforme a condição. **1 re-delegação** (SendMessage) para reescrever o contrato da 1.1.1 para a 1.1.3, que saiu depois da entrega dele |

Destaques do porte:
- O `one_pass` virou um porte da `pass` do TS: um conjunto único de trechos aceitos e um laço regra → visões. O desenho
  antigo (detecção por visão e resolução no `apply`) não reproduzia a cauda nem o `skip` do base64.
- `jwt_long_payload` custava de 4 a 11 ms para compilar. A mitigação foi um pré-filtro de comprimento mínimo
  (`min_match_len`, sem mudança de saída e com teste de cota inferior).
- Diferenças latentes com o TS, que nenhum vetor exercita, ficaram documentadas no README do crate: encadeamento
  `clean` → `percent_decode`, a variante `form`, a composição NFKC, o teto de 16 384 detecções e a ordem dos segredos
  conhecidos.

## Revisão
- Checklist universal: 9/9.
  - O escopo confere: só `escritorio-redact/**`, `docs/contratos/redact-regras.md`, o pedido e os relatórios.
  - `packages/contracts` terminou limpo e `packages/core` ficou intocado.
  - Nenhuma dependência nova; `Cargo.lock` intocado.
- Conferi a SEC-004b 1.1.3 no `engine.rs` contra a seção do pedido:
  - sem `keep` e sem estado "reivindicado";
  - `only_kept` = CLOSERS + `@`;
  - `free_pieces`, a âncora no `free` e `tail_past_markers` seguem as regras 1 a 4.
- O aviso do techlead sobre o `keep` (MÉDIA) se referia ao estado intermediário da 1.1.2. O código final já espelha a
  1.1.3.
- Falha encontrada no contrato: a forma canônica estava com "73 641 bytes", que é a contagem de unidades UTF-16; o
  certo são 73 723 bytes. Corrigi.

## Correções feitas pelo lead
- `src/tests.rs`: teste novo `sec004b_keep_bypass_through_stripping_views_is_closed`. É o contorno do `keep` pelas
  visões que tiram ou dobram caracteres: `%40`, `＠` por NFKC e U+200B. O teste confere que nem o segredo nem o
  contexto codificado ficam em claro, que o marcador forjado continua protegido e que a saída é idempotente. O techlead
  pediu esse teste.
- `docs/contratos/redact-regras.md` §8: tamanho da forma canônica.

## Evidências finais (rodadas por mim, `-j 4`, Vitest `--maxWorkers=4`)

| Comando | Resultado |
|---|---|
| `pnpm --filter @escritorio/hooks test:native` | exit 0 |
| `pnpm --filter @escritorio/hooks clippy:native` | exit 0 |
| `node packages/hooks/scripts/redact-compare.mjs --build` | **`redactText` 495/495, `redactEvent` 26/26, "Rust e TS iguais"**. Linha de base do HEAD: 442/456 e 21/22 |
| `pnpm --filter @escritorio/hooks lint`, `typecheck`, `test` | exit 0 / 0 / 0; 270/270 (16 arquivos) |
| `pnpm --filter @escritorio/contracts test` | 547/547 (8 arquivos) |
| `pnpm --filter @escritorio/hooks bench:native` (features `test-args`), N=300 | ver abaixo |

Detalhe do `test:native`:
- hook 7 + 12; ctl 10 + 19; redact lib 31 (2 ignorados); api 10; canonical 1; conformance 1; corpus 2; hook-common 27.
- Conformidade: 319/319 byte a byte (só `borda:surrogate_solto` fica fora).
- Corpus + regressão: recall 190/190, FP 0/43, idempotência 175/175, eventos 26/26 e preservação 131/132. O P-010 é a
  mudança deliberada da 1.1.3, e o TS dá a mesma saída.

Bench `bench:native`:
- piso p95 33,0;
- `observe-real` p95 38,8;
- `observe-rules` p95 51,7 (interno 13);
- `ctl-up` p95 − piso 7,5;
- `ctl-down` p95 − piso 2,9.

Arquivo: `packages/hooks/bench/results/hooks-bench-2026-10-28T09-40-41-807Z.jsonl`.

O sub mediu antes e depois intercalados (p95 interno):

| Payload | Depois | Antes |
|---|---|---|
| `observe-rules` | 6,8 ms | 8,2 ms |
| 64 KiB | 9,6 ms | 11,2 ms |
| JWT | 11,7 ms | 12,3 ms |

**Sem regressão.** Os adversariais `--ignored` (rodada final do sub) deram:
- pior regra SR-071: 8,8 ms;
- motor inteiro: 112,9 ms.

### Hashes dos exes (build de produção `pnpm --filter @escritorio/hooks build:native`, sem features, 06:42)

| Arquivo | sha256 | bytes |
|---|---|---|
| `escritorio-hook.exe` | `b4879e6b9e8db6c190fb6cd61a0889f79b57191138b8da1d528f39ae371943ed` | 1 906 688 |
| `escritorio-hook-ctl.exe` | `97af4c15463ce5ae6b3d1cd8d26febb4e75bfe2e7e80763f23ca04a16504dfdb` | 277 504 |

- `make-manifest.mjs` sobre uma cópia desses exes gerou um manifesto com esses valores (scratchpad).
- `version` → `{"redact_version":"1.1.3+3a6a25388daa","rules_source":"core"}`.
- Binário de produção sem config → sai 0 em silêncio.
- **Atenção:** três builds de produção seguidos deram três pares de hashes diferentes. O `cargo` direto e o
  `pnpm build:native` invalidam a impressão digital um do outro, e o link MSVC não é determinístico.
- Para a O4, sugiro gerar o manifesto no mesmo job do build. Para um build reprodutível, avaliar
  `-C link-arg=/Brepro`.

## Contratos publicados/alterados
- `docs/contratos/redact-regras.md` → **v1** (catálogo 1.1.3):
  - §2/§3 com os caminhos reais, `base64_nao_examinado` e a nova semântica de `max_sequences`;
  - §6 normativa em passos: SEC-005 (§6.3), SEC-018 + `jwt_long_payload` (§6.4) e SEC-004b 1.1.3 (§6.5), com ids de
    vetores e exemplos;
  - §8 com a versão vigente;
  - §9: conformidade byte a byte nos dois motores, comparador 100 % e ReDoS com recheck 4.5.0 `pure`, sementes
    20261028, 1 e 42;
  - §11 com os riscos.
- `packages/contracts`: sem mudança (marca de tipo revertida). Ver pedido P1 em `docs/techlead/pedidos/O1-BE-02d.md`.
  A proposta em duas etapas é: o web ganha um helper de cast único nas fixtures, e depois o contracts troca para
  `MaskedEventSchema`.

## Pendências, riscos e dependências
- **lead-frontend:** pedido O1-BE-02d P1 (fixtures do web), junto com o P2 de O1-BE-02a (`trustRedacted`).
- **lead-infra (O4):** manifesto no mesmo job do build; `/Brepro` opcional.
- As diferenças latentes Rust × TS sem vetor (README do crate) pedem uma tarefa futura de vetores. Hoje não divergem em
  nada medido.
- O teste de tempo do motor inteiro chega perto dos 200 ms com a máquina carregada, nos dois binários (antes e depois).
- Nada de commit, de `~/.claude` ou de hook real instalado.
