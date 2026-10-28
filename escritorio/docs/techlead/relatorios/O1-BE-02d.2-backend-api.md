STATUS: CONCLUIDO_COM_RESSALVAS
Tarefa: O1-BE-02d.2 | Agente: backend-api (lead-backend #8)

## O que foi feito
- `docs/contratos/redact-regras.md` reescrito como **v1** (vigente): tabela de versão e changelog (v1 2026-10-28, v0 mantida);
  §2 com os caminhos reais (`packages/core/redact/rules.json`, `build.rs` que falha sem o arquivo, `ESCRITORIO_REDACT_RULES`
  só com `test-rules` / SEC-029, hash do exe no manifesto); §3 com `base64_nao_examinado` e `max_sequences` = "quantas
  sequências são reescaneadas"; **§6 normativa** em 9 passos (marcadores protegidos, visões, conhecidos, regras × visões,
  continuação, base64, propagação ≥ 12 pontos de código e ≤ 4096 unidades UTF-16, substituição, ponto fixo ≤ 6, falha
  fechada) + subseções **§6.3 SEC-005**, **§6.4 SEC-018** (com `jwt_long_payload`), **§6.5 SEC-004b**, §6.6 (vetores SEC-003);
  §8 versão vigente e regra de cálculo; §9 conformidade (vetores, comparador, ReDoS recheck 4.5.0 / `pure` / sementes
  20261028, 1, 42 / SEC-017); §11 riscos.
- **SEC-004:** a seção "SEC-004b" de `docs/techlead/pedidos/O1-BE-02a.md` **apareceu durante o trabalho**; reescrevi a §6.5 por
  ela (reivindicação, recorte sem isenção, cauda através do marcador, âncora de continuação, risco residual). Nenhuma regra
  da 1.1.0 é documentada como vigente.
- **Evento do IPC tipado como mascarado: implementado, medido e REVERTIDO** (condição do briefing). Pedido em
  `docs/techlead/pedidos/O1-BE-02d.md` (o quê, onde quebra, proposta de adoção em duas etapas).

## Arquivos
- alterado: `docs/contratos/redact-regras.md` (v0 → v1)
- criado: `docs/techlead/pedidos/O1-BE-02d.md` (P1: `MaskedEventSchema`; 4 erros de tipo em `apps/web`)
- criado: este relatório
- `packages/contracts/**`: **nenhuma alteração final** (`git status packages/contracts` limpo; `ipc.ts` e o teste novo foram revertidos/removidos)
- `docs/contratos/ipc.md`: não alterado (o contrato do IPC não mudou)

## Verificação (evidência)
Linha de base (antes de mexer em tipos) × com a mudança × depois de reverter. O workspace tem trabalho de outros leads em
andamento (desktop), então a comparação é por conjunto de erros/falhas.

| Comando | Base | Com `MaskedEventSchema` | Revertido (final) |
|---|---|---|---|
| contracts `lint` | 0 | 0 | 0 |
| contracts `typecheck` | 0 | 0 | 0 |
| contracts `test --maxWorkers=4` | 547 ok (8 arq.) | 561 ok (9 arq.; +14 do teste novo) | 547 ok (8 arq.) |
| desktop `typecheck` | 2 erros TS (já existentes: `control-state.property.test.ts:77`, `ipc/test-support.ts:378`) | 0 | 0 |
| desktop `test --maxWorkers=4` | 6 falhas / 1380 ok | 16 falhas / 1472 ok | não repetido |
| web `typecheck` | 0 | **4 erros novos** | 0 |
| web `test --maxWorkers=4` | 896 ok, 1 skip (62 arq.) | 896 ok, 1 skip | não repetido |

- Os 4 erros novos do web (TS2322/TS2719) estão em `lib/fixtures/handlers-queries.ts:109`, `lib/fixtures/world.ts:313`,
  `components/console/session-console.v12.test.tsx:116` e `:123`: as fixtures **produzem** `NormalizedEvent` sem a marca
  `[$brand]`. O desktop não teve nenhum erro novo. Decisão do briefing: reverter a mudança de tipo.
- Desktop, 16 × 6 falhas: a diferença são `control/key/ctl-key.test.ts` (13; arquivos de `control/key/` estavam sendo
  alterados por outro lead no momento da corrida: SEC-008, O2-BE-03d), `ingest/watchdog.test.ts` e
  `ingest/worker.test.ts` (RNF-02, tempo sob carga). Nenhuma toca eventos ou o contrato IPC; a mudança de tipo só afeta
  compilação (o desktop compilou limpo). As falhas da base que sumiram (`control-state.property`, `stopSession`) também
  são de trabalho em curso de outros leads.
- `pnpm exec prettier --check docs/contratos/redact-regras.md docs/techlead/pedidos/O1-BE-02d.md` → "All matched files use
  Prettier code style" (`docs/**` está no `.prettierignore`, então o `check` não reformata).
- **REDACT_VERSION no disco (conferido por último):** linha `meta` de `conformidade.jsonl` =
  `1.1.1+dc51480e847e`, 310 casos; recalculado por `canonicalizeRedactRules` + SHA-256 = `dc51480e847e8b2f…` (73 641 bytes);
  sha256 do arquivo em disco `22d5dbb645b00550c3d341f2bc8921c22d4ca19cf2d775badd2fc3effd7377bc`. O briefing citava 1.1.0
  (`8b7116…`, `5b6167a21da1`): o #9 subiu para 1.1.1 durante a tarefa, e o contrato usa o valor do disco.
- Exemplos do contrato conferidos rodando o motor TS atual (`redactText`): `sec005` (65.ª sequência → `base64_nao_examinado`;
  blob de 24 061 caracteres → `echo [REDACTED:base64_nao_examinado] | base64 -d`), `sec018` (`cookie_value [REDACTED:jwt]`,
  `Authorization: Bearer [REDACTED:bearer] next`); os de SEC-004b foram copiados de `conformidade.jsonl`.

### Afirmações normativas verificadas contra o código (símbolo em `engine.ts` / `views.ts` / `walker.ts`)
- Marcadores protegidos: `markerRe` em `pass`; falha fechada 8 MiB `redactTextStrict`; imagem `omitInlineImages` (16 384).
- Visões em cadeia e descarte de igual: `buildViews`; percent sem `contexts` (`percentDecodeView(last)`); json depth = `jsonDepth`.
- Conhecidos em todas as visões + formas: `searchValue`/`encodingsOf`; ≥ 12 pontos de código: `MIN_KNOWN_SECRET_LENGTH`/`codePointLength`.
- Regra-major, pré-filtro, leftmost-first, `free`, `passesFilters`, união `grows`: `pass`, `ruleMatches`, `accept`.
- Continuação (recuo 1–64, token `min_length`–512, mesmo tipo, âncoras): passo 5 de `pass`.
- Base64: `findBase64Sequences` (corrida, `seen`/`examined`, `PROBE_BYTES` 768, `truncated` = `floor(6n/8) > max_decoded_bytes`,
  imprimível ≥ 900‰, lossy UTF-8), `UNEXAMINED` e os dois ramos do passo 6 de `pass`.
- Cauda: `tailRules` (kinds `jwt`/`header`), `isTailCode`, `SpanSet.extend` (para na posição coberta), desligada com
  `layout !== null` (passada final); propagação com `d.tail`; `MAX_PROPAGATED_LENGTH` 4096; `jwt_long_payload` (padrão e prioridade 89 do `rules.json`).
- SEC-004b: `freePieces`, `clipAroundMarkers`, `tailPastMarkers`, `claim`/`claimAnchors` e a seção do pedido.
- Ponto fixo 6, `MAX_SPANS_PER_PASS` 16 384, `nao_localizado`, falha fechada `{redact_falhou, motivo, tamanho}`: `redactTextStrict`, `pass`, `failClosedPayload`.
- ReDoS: `redos.test.ts` (`RECHECK_BACKEND ??= 'pure'`, `RECHECK_SEEDS`, 69 padrões = 42 + 10 + 17).
- Rust: `build.rs` (falha sem o arquivo; `test-rules`; aviso), `make-manifest.mjs`, `redact-compare.mjs`.

## Desvios do briefing
- **IPC `MaskedEvent` revertido** (condição de reversão do briefing atingida). `ipc.md` não foi tocado.
- O briefing e o `redact-regras.md` citam a versão 1.1.0; o disco está em **1.1.1** (SEC-004b). Contrato escrito com 1.1.1.
- O §6.5 deixou de ser "pendente": a seção SEC-004b surgiu no pedido enquanto eu trabalhava (reescrevi e conferi o código).
- Arquivos de teste novos no contracts (14 testes de `MaskedEventSchema`) foram removidos junto com a reversão; o desenho
  deles está descrito no pedido (P1, passo 2).

## Pendências e riscos
- **`tests/conformance.rs` não existe** em `packages/hooks/native/crates/escritorio-redact/tests/` no momento da entrega
  (só `api.rs`, `canonical.rs`, `corpus.rs`). O §9 o cita como o teste Rust de conformidade, conforme o briefing; o port
  (O1-BE-02d.1) tem de criá-lo.
- O Rust ainda não reproduz SEC-005, SEC-018 e SEC-004b; o comparador `redact-compare.mjs` não foi rodado por mim (fora do
  escopo e depende do port). O §11 registra a divergência esperada.
- `engine.ts` do core ainda tinha trabalho do #9 em andamento (diff não commitado). Se o #9 mudar semântica ou subir a versão
  de novo, o §6.5, o §8 e as contagens (310 casos, sha do arquivo) precisam ser reconferidos.
- Gitleaks: allowlist por caminho do `rules.json` e dos `__fixtures__/*.jsonl` continua pedida ao lead-seguranca (não reverificada).
- Um processo Python em segundo plano (heredoc que travou) pode ter ficado ocioso; não alterou arquivos. Nenhum `pnpm install` foi rodado.

## Adendo (re-delegação: contrato atualizado para o catálogo 1.1.3, final)
- `docs/contratos/redact-regras.md` agora descreve a **1.1.3**; as versões 1.1.1 e 1.1.2 aparecem só no histórico do changelog,
  no §6.5 (como superadas) e no §8. A v1 do contrato continua a mesma versão.
- Disco conferido: `catalog_version` 1.1.3, `REDACT_VERSION 1.1.3+3a6a25388daa`, forma canônica 73 641 bytes
  (SHA-256 `3a6a2538…4581`, via `canonicalizeRedactRules`), sha256 do arquivo `1425669a…35df`, `conformidade.jsonl` com 320 casos.
  Contagens do §3 reconferidas: 28 tipos, 42 regras, 10 + 17 exclusões.
- §6.5 reescrita pela seção SEC-004b do pedido e pelo `engine.ts` (`onlyKept`/`KEPT_PIECE`, `freePieces`, `clipAroundMarkers`,
  `tailPastMarkers`, `claimAnchors`): marcador com um estado só, `KEPT` = pontuação de fecho + `@`, valor só de marcadores
  descarta o casamento e só ancora a continuação (nunca blinda), recorte sem isenção, cauda atravessa o marcador. Vetores
  `borda:sec004b_*` (incluindo `_sem_keep_*`, `_arroba_sozinho`, `_aninhado_*`) e `P-R023`–`P-R034`, com saídas copiadas de
  `conformidade.jsonl`. `N-R007` não existe mais; `x-access-token` agora sai `…:[REDACTED:senha][REDACTED:segredo]`.
- §6.1 (passos 2 e 5.3/5.6), §8, §9 (320), §11 (paridade do Rust com os números informados pelo lead: comparador 495/495 e 26/26,
  `conformance.rs` 319/319, fora `borda:surrogate_solto`; risco residual da SEC-004b) atualizados.
- `tests/conformance.rs` agora existe no crate Rust. Não reexecutei o comparador nem os testes Rust.
- Ressalva do `grep`: sobram `reivindic` só no id literal do vetor `borda:sec004b_url_reivindicado`; `1.1.1`/`1.1.2` só como
  histórico superado. `prettier --check` limpo.
