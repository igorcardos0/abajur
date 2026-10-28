# Tarefa O1-BE-02d.1 — Paridade do redact Rust com o TS 1.1.0 (SEC-005, SEC-018, depois SEC-004b)
Para: backend-dados-cache | De: lead-backend (#8) | Onda: 1 | Tipo: IMPLEMENTACAO | Modelo: opus

## Contexto
App Escritório (raiz `C:\Users\igord\Desktop\AGENTES\escritorio`, plano em `docs/techlead/PLANO.md`). O `redact` roda
duas vezes: no hook nativo Rust antes do spool (`packages/hooks/native/crates/escritorio-redact`) e no ingestor TS
(`packages/core/src/redact`). A REC-06 exige que o MESMO `packages/core/redact/rules.json` dê a MESMA saída, byte a
byte, nos dois motores. O catálogo foi para a 1.1.0 (sha256 do arquivo `8b7116a3568125968f92f70eb68aa0b00b148109605ff7cd3b9165af13d51ecd`,
`REDACT_VERSION 1.1.0+5b6167a21da1`) e o motor TS ganhou semânticas novas que o Rust não tem. Você (numa sessão
anterior) escreveu este crate; o relatório `docs/techlead/relatorios/O1-BE-02b.2-backend-dados-cache.md` e o
`README.md` do crate descrevem o desenho.

Linha de base medida por mim agora (`node packages/hooks/scripts/redact-compare.mjs --build`):
`redactText 442/456` (divergem P-R015..P-R022, `borda:sec004_marcador_depois`, `borda:sec004_marcador_antes`,
`borda:sec005_apos_64`, `borda:sec005_blob_longo`, `borda:sec018_jwt_grande`, `borda:sec018_bearer_longo`) e
`redactEvent 21/22` (diverge P-R017).

## ATENÇÃO — ordem obrigatória (aviso do techlead)
A revisão de segurança achou um contorno no recorte em volta de marcador (SEC-004) do TS. O lead #9 está corrigindo
isso AGORA em `packages/core` e vai publicar a semântica nova e os vetores numa seção **"SEC-004b"** em
`docs/techlead/pedidos/O1-BE-02a.md`, com um `REDACT_VERSION` novo (o `rules.json`, os vetores e o TS podem mudar
durante a sua sessão).
1. **Primeiro** SEC-005 e SEC-018 (+ regra `jwt_long_payload`), o teste de conformidade e as medições.
2. **NÃO implemente o SEC-004 da 1.1.0** (o recorte que só mascara pedaço posterior começando com `[A-Za-z0-9_-]`): ele
   é justamente o que tem o contorno.
3. Ao terminar 1, leia `docs/techlead/pedidos/O1-BE-02a.md`. Se a seção "SEC-004b" existir, implemente-a exatamente
   como publicada, confira o `REDACT_VERSION` no disco (`node -e` com `computeRedactVersion` ou a linha `meta` de
   `conformidade.jsonl`) e feche a paridade 100 %. Se ainda não existir, **pare** e entregue com STATUS
   CONCLUIDO_COM_RESSALVAS dizendo exatamente o que falta para o SEC-004b; eu volto a falar com você quando sair.
4. Se o TS do `packages/core` estiver quebrado no meio da edição do lead #9 (o comparador falha ao importar), espere
   alguns minutos e tente de novo (use o tool Monitor com um laço até a condição, não `sleep` em primeiro plano).
   Nunca edite `packages/core`.

## Objetivo
O crate `escritorio-redact` produz a mesma saída do TS final em todos os vetores de conformidade, na regressão, no
corpus e nos eventos do comparador, sem regredir o custo de partida.

## Semânticas a portar (referência: o código TS, que manda em caso de dúvida)
Leia `packages/core/src/redact/engine.ts` (todo) e `views.ts` (`findBase64Sequences`, `decodeBase64Chars`,
`decodeUtf8Lossy`, `PROBE_BYTES = 768`), o pedido P1 em `docs/techlead/pedidos/O1-BE-02a.md` e
`packages/core/src/redact/security-review.test.ts`.

**SEC-005 — base64 não examinado** (`findBase64Sequences`, passo 6 de `pass`):
- só contam para o limite as sequências que NÃO se sobrepõem a um trecho já aceito (`skip`): marcadores existentes,
  segredos conhecidos, regras e continuação. Sequência coberta nem é decodificada nem contada;
- até a `max_sequences`-ésima (64) a sequência é examinada (decodifica até `max_decoded_bytes` e reescaneia, como hoje);
- depois dela: decodifica só `min(max_decoded_bytes, 768)` bytes, UTF-8 **com perda** (inválido → U+FFFD; U+FFFD não é
  imprimível), e se ≥ `min_printable_permille` for imprimível, a sequência inteira vira `[REDACTED:base64_nao_examinado]`;
- examinada, sem acerto, e com `floor(chars*6/8) > max_decoded_bytes` (`truncated`) → também `base64_nao_examinado`;
- tipo: `base64_nao_examinado` se estiver em `marker_types`, senão o `fail_closed.marker_type`;
- note que o TS decodifica com perda também nas examinadas; hoje o Rust exige UTF-8 válido (`base64_text`). Confira
  com os vetores se isso diverge e alinhe ao TS.

**SEC-018 — cauda de token + `jwt_long_payload`**:
- ao aceitar um trecho de regra de `kind` `jwt` ou `header`, a máscara se estende à direita no texto da passada sobre
  `[A-Za-z0-9+/=_.~-]` até a primeira posição já coberta (no TS: no momento da aceitação, o conjunto contém
  marcadores, segredos conhecidos, as regras de prioridade maior e as visões anteriores da mesma regra; regras de
  prioridade menor que caiam na cauda depois são descartadas por sobreposição);
- NÃO vale na passada final do `redact_event` sobre o JSON serializado (`raw_only` no Rust / `layout` no TS);
- a propagação procura o valor **casado** (sem a cauda) e reaplica a cauda em cada ocorrência propagada;
- `MAX_PROPAGATED_LENGTH = 4096` **unidades UTF-16** (não bytes, não chars): valor mais longo não é propagado nem
  coletado (`collect`, propagação entre campos do evento). Vale para todos os valores, não só os de cauda;
- a regra nova `jwt_long_payload` (prioridade 89, `eyJ…{8,1024}\.eyJ…{8100,8192}`) é só dado, mas: confira que compila
  dentro dos limites do crate `regex` e **meça o custo de compilação**: todo payload com JWT aciona o pré-filtro dela
  e o aquecimento/`compile_cost` pode ficar caro. Se ficar, proponha e meça a mitigação (ex.: pré-filtro de
  comprimento mínimo do candidato antes de compilar), sem mudar o resultado.

**Arquitetura:** o TS tem um único conjunto aceito em coordenadas do original, laço regra-major (prioridade → visões);
o Rust detecta por visão e resolve por prioridade no `apply`. Você conhece as duas; escolha onde aplicar a cauda e o
`skip` do base64 de modo que a saída seja idêntica. Se for preciso, mude a arquitetura do `one_pass` — a paridade e o
desempenho são o critério, não preservar o desenho.

**SEC-004b** (só depois, e só se publicado): exatamente como na seção do pedido.

## Entregáveis
- `src/engine.rs`, `src/views.rs` (e o que mais precisar em `src/**`) com as semânticas;
- `tests/conformance.rs` (novo): lê `packages/core/src/redact/__fixtures__/conformidade.jsonl`, confere que a linha
  `meta.redact_version` é igual ao `REDACT_VERSION` do crate (falha clara se os vetores estiverem velhos) e que
  `redact_text(input) == output` em **todos** os casos (exceto `borda:surrogate_solto`, não representável em `String`,
  como o comparador já faz). Mensagem de falha só com ids;
- `tests/corpus.rs` passa a rodar também os casos de `regressao.jsonl` (formato `entrada`/`mascarar`/`preservar`);
- testes unitários das 3 semânticas em `src/tests.rs` (limites: 64/65 sequências, blob de 16 KiB ± 1, cauda parando em
  marcador e em trecho de prioridade maior, valor de 4096/4097 unidades UTF-16, passada final sem cauda);
- `README.md` do crate atualizado (semânticas novas, como rodar a conformidade);
- `scripts/redact-compare.mjs` só se precisar (ex.: imprimir REDACT_VERSION do meta dos vetores).

## Critérios de aceite (verificáveis, rode e cole a saída no relatório)
- [ ] `pnpm --filter @escritorio/hooks test:native` verde (inclui conformance e corpus com regressão);
- [ ] `pnpm --filter @escritorio/hooks clippy:native` limpo;
- [ ] `node packages/hooks/scripts/redact-compare.mjs --build` → `redactText` 100 % e `redactEvent` 100 %, "Rust e TS
      iguais", contra o TS final (SEC-004b incluído se publicado);
- [ ] adversariais `--ignored` (SR-071 ≤ 50 ms por regra, motor ≤ 200 ms) rodados uma vez;
- [ ] desempenho não regride: `startup-cost` (README) e `pnpm --filter @escritorio/hooks bench:native` (já usa
      `--features test-args`, cargo `-j 4`). Referência do lead #3 (máquina mais calma): startup-cost 20 → 37 payloads
      interno p50 1,7 / p95 6,2 ms; `observe-rules` p50 7,9 / p95 12,0 ms; 64 KiB p50 9,1 / p95 12,8 ms. Bench N=300:
      `observe-real` p95 41,0 ms, `observe-rules` p95 55,9 ms (piso p95 37,9), `ctl-up` p95−piso 4,6, `ctl-down` 3,2.
      Meça a LINHA DE BASE do HEAD antes de mudar (cópia do crate/binário no scratchpad) e o depois, intercalados,
      na mesma sessão; registre os dois e o piso. Regressão > 10 % no p95 interno precisa de causa e mitigação;
- [ ] corpus: recall 100 %, FP 0, idempotência 100 %.

## Escopo de arquivos
- Pode criar/alterar: `packages/hooks/native/crates/escritorio-redact/**`, `packages/hooks/scripts/redact-compare.mjs`,
  `docs/techlead/relatorios/O1-BE-02d.1-backend-dados-cache.md`.
- Não pode alterar: `packages/core/**` (nem os vetores), `packages/contracts/**`, `docs/contratos/**` (outro sub está
  escrevendo o contrato v1), os outros crates (`hook-common`, `escritorio-hook*`) salvo se a API pública do redact
  mudar (evite), `Cargo.lock`/dependências novas (peça a mim antes), `apps/**`, `~/.claude/**`.

## Restrições
- Rust 1.99.1, edição 2024, `cargo -j 4`, `--release`. Nada de `unwrap`/indexação que possa dar pânico (`panic=abort`
  derruba o hook): use `get` como o crate já faz.
- Processos filhos com `windowsHide`; Vitest/Node não abre janela.
- Logs/saídas/relatório só com ids e contagens, nunca valores (mesmo sintéticos, prefira ids).
- Nada de commit, `pnpm install` (se precisar, siga a trava de `docs/techlead/tarefas/_regras-paralelo.md` §1).
- Linear: nenhuma das mudanças pode deixar a passada superlinear (MAX 8 MiB, orçamento de tempo).

## Fora de escopo
- Mudar regras do catálogo; mudar o TS; contrato `redact-regras.md`; hashes do manifesto (eu gero).

## Entrega
Relatório completo em `docs/techlead/relatorios/O1-BE-02d.1-backend-dados-cache.md` (protocolo §6, com a saída real
dos comandos, linha de base × depois do desempenho, e o REDACT_VERSION conferido no disco) e resumo ≤ 40 linhas.
