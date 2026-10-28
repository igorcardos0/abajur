# Tarefa O1-BE-02a.2 — Motor `redact` em TypeScript + catálogo de regras de produção
Para: backend-dados-cache | De: lead-backend (#2) | Onda: 1 | Tipo: IMPLEMENTACAO | Modelo: opus

## Contexto
Escritório: app Electron + Next (Windows) que mostra e controla o time de agentes do Claude Code. Tudo o que vem das
sessões (comandos, arquivos, saídas) pode conter segredos e é mascarado **no hook nativo (Rust) antes do spool** e
**de novo no ingestor (TS)**, com o **mesmo arquivo de regras** (REC-06 do `docs/techlead/adr/ADR-009-ajustes-de-seguranca-o0.md`).
Você fez a proposta v0 e a prova JS × Rust na O0-BE-01.3 (`docs/techlead/relatorios/O0-BE-01.3-backend-dados-cache.md`).
Agora é a implementação completa em TS e o catálogo de produção. Em paralelo: a instância #3 do lead-backend embute o
**mesmo** `rules.json` no Rust (`packages/hooks/native`); backend-api faz o reducer e backend-async-integracoes os
balões e as métricas, no mesmo pacote. Plano: `docs/techlead/PLANO.md` (RF-04, RNF-09, §12).

## Objetivo
`redactText`/`redactEvent` em `packages/core/src/redact` seguindo o formato v0 de `docs/contratos/redact-regras.md`,
com recall ≥ 99 % e 0 falso positivo nos negativos do corpus, e `packages/core/redact/rules.json` de produção.

## Entregáveis
1. **`packages/core/redact/rules.json` — PRIMEIRO, e cedo.** O lead já publicou uma cópia do exemplo v0 nesse caminho
   para a instância #3 começar. Sua primeira tarefa é completar o **catálogo mínimo de SR-057/SR-058** (Stripe, Google,
   GitLab, npm, Azure `AccountKey=`, Telegram, Slack webhook, `xapp-`, `sk-svcacct-`/`sk-admin-`, `whsec_`, Anthropic OAuth
   etc.), validar com `RedactRulesFileSchema` + `findRegexSubsetViolations` (de `@escritorio/contracts`) e **gravá-lo
   logo** (antes do motor completo), subindo `catalog_version` para `1.0.0`. Depois disso, mudanças no arquivo só com
   motivo registrado (a instância #3 precisa de estabilidade). Vetores dos testes: só sintéticos (`EXEMPLOFALSO…`),
   **nunca** valores copiados do corpus.
2. **Motor** em `packages/core/src/redact/` (arquivos à sua escolha) com `index.ts` exportando no mínimo:
   - `REDACT_VERSION` = `"<catalog_version>+<sha256(forma canônica JCS)[0..12]>"` (SR-067, §8 do contrato), calculado
     do arquivo carregado (`canonicalizeRedactRules` dos contratos) — **SHA-256 em TS puro** (sem `node:crypto`: o
     pacote roda também no renderer); teste comparando com `node:crypto` e um teste em que mudar uma regra muda a versão;
   - `redactText(text: string, options?): string`;
   - `redactEvent(value: unknown, options?): unknown` (walker de SR-053: chaves e valores, JSON em string reaberto até
     profundidade 3, passada final de verificação sobre o serializado, saída sempre `JSON.parse`-ável);
   - `redactNormalizedEvent(event: NormalizedEvent): RedactedEvent` (tipo em `src/ports.ts`): mascara `target` e
     `payload`, **não altera** os campos estruturais (SR-064; lista em `docs/contratos/eventos.md`), grava
     `redact_version: REDACT_VERSION`; o resultado volta a passar em `NormalizedEventSchema`;
   - `registerKnownSecret(value, type)` / limpeza (SR-060): só em memória, mínimo 12 caracteres, casado em todas as
     codificações; nunca aparece em `JSON.stringify` do módulo nem em log;
   - falha fechada (SR-061) e `nao_localizado` (SR-054) com os tipos do arquivo; blocos de imagem (SR-063);
   - um contador/estatística por regra (só id, nunca valor) para métrica e diagnóstico.
   Semântica: visões (`raw`, `json_unescape`, `clean` com NFKC, `percent_decode`, `base64`), prioridades, pré-filtro de
   literais, pós-filtros, substituição no original em todas as codificações, idempotência — §3 a §7 do contrato e
   SR-052 a SR-072 em `docs/seguranca/threat-model.md`. A função `applyRule` de
   `packages/contracts/src/redact-rules.test.ts` é a referência de **uma** regra.
3. **Testes** em `packages/core/src/redact/` (Vitest):
   - corpus (SR-068): lê `docs/seguranca/corpus-segredos.md` como manda a §1 dele + `src/redact/__fixtures__/regressao.jsonl`
     (SR-072, crie vazio ou com os casos que você achar); imprime as 5 métricas (recall por trecho, falso positivo geral e
     nas categorias de identificador, preservação, idempotência, JSON válido) e **falha abaixo dos limites**; a saída
     lista só id e regra, nunca valores;
   - vetores de cada regra do `rules.json` (positivos/negativos);
   - property-based com fast-check (SR-069): ≥ 10 000 execuções por tipo de segredo; semente registrada;
   - fuzz (SR-070), na medida do viável num teste unitário (documente o volume que rodou e o tempo);
   - ReDoS (SR-071): análise estática com `recheck` (já instalado, 4.5.0) em todas as regex do arquivo → todas seguras; e
     teste adversarial de 1 MiB por regra (prefixo repetido, `a`×N, `=`×N, `%`×N, `\`×N, `-----BEGIN `×N, `eyJ`×N) em
     ≤ 50 ms cada. Se o `recheck` não rodar no Windows/Vitest, registre a evidência e a alternativa;
   - bench (SR-062) em `*.bench.ts`: `redactEvent` p95 para evento ≤ 8 KiB, MB/s em 1 MiB, pior caso adversarial de 1 MiB,
     eventos/s de 4 KiB. Registre os números no relatório.
4. `packages/core/src/redact/README.md`: API, decisões, diferenças em relação à v0 do contrato.
5. **Paridade com o Rust**: escreva no relatório, em seção própria, tudo o que a implementação Rust da instância #3
   precisa fazer igual (ordem das visões, NFKC — versão Unicode do Node 24 —, decodificação base64/percent, tratamento de
   offsets, desempate de prioridade, forma de falha fechada). Se puder, gere um arquivo de vetores de conformidade
   (entrada → saída de `redactText`) em `packages/core/src/redact/__fixtures__/conformidade.jsonl` com entradas sintéticas.

## Critérios de aceite (verificáveis)
- [ ] `rules.json` válido no schema dos contratos, sem violação do subconjunto, `catalog_version` ≥ 1.0.0, cobrindo
      SR-057 (tabela regra × casos do corpus no relatório).
- [ ] Corpus: recall por trecho ≥ 99 %; **0 falsos positivos** nos negativos (meta do briefing do techlead, mais dura que
      os 3 % do SR-068); preservação ≥ 95 %; idempotência 100 %; JSON válido 100 % — com o comando e a saída no relatório.
- [ ] Property ≥ 10 000 por tipo, 0 vazamentos; ReDoS: 0 regex inseguras e cada regra ≤ 50 ms em 1 MiB adversarial.
- [ ] Campos estruturais idênticos antes e depois em todos os eventos das 3 fixtures (`tests/fixtures/events/*.jsonl`).
- [ ] `pnpm --filter @escritorio/core lint`, `typecheck` e `test` sem erros nos seus arquivos.

## Escopo de arquivos
- Pode criar/alterar: `packages/core/src/redact/**`, `packages/core/redact/rules.json`.
- Não pode alterar: qualquer outro caminho. Em especial `packages/contracts/**` (o formato v0 é do contrato: precisou
  mudar? **não mude**; descreva no relatório a mudança proposta e siga com tipo local marcado `// TODO(contrato)`),
  `packages/hooks/**` (instância #3), `packages/core/package.json`, `tsconfig.json`, `vitest.config.ts`, `turbo.json`,
  `src/index.ts`, `src/ports.ts`, `src/office-state/**`, `src/balloon/**`, `src/metrics/**`, `docs/**` (exceto o seu
  relatório), `tests/**`. **Não rode `pnpm install`/`add`** (já instalados: `@escritorio/contracts`, `zod`, `fast-check`,
  `recheck`, `vitest`, `@vitest/coverage-v8`).
- O contrato diz que o arquivo de produção fica em `packages/contracts/redact/rules.json`; o briefing do techlead fixou
  `packages/core/redact/rules.json`. Vale o briefing; o lead registra a divergência.

## Entradas
- `docs/contratos/redact-regras.md` (formato v0 — leia inteiro), `packages/contracts/src/redact-rules.ts` (schema, subconjunto,
  canonicalização), `packages/contracts/src/redact-rules.test.ts` (`applyRule`), `packages/contracts/redact/rules.v0.example.json`.
- `docs/seguranca/corpus-segredos.md` (corpus: 146 trechos), `docs/seguranca/threat-model.md` (§4.13 e SR-052 a SR-072;
  RX-01 a RX-30).
- `docs/techlead/relatorios/O0-BE-01-lead-backend.md` e `O0-BE-01.3-backend-dados-cache.md` (prova JS × Rust, custo de partida).
- `packages/core/src/ports.ts` (`RedactedEvent`); `packages/contracts/src/events.ts` (`NormalizedEvent`, schema).

## Restrições
- TypeScript estrito; imports relativos com `.ts`; só sintaxe apagável. **Nenhum `node:*` no código de produção** (em
  testes e bench pode). Regex só pelo arquivo (nenhuma regex de detecção escrita à mão no código além das visões).
- Desempenho e orçamento de SR-062; regras pensando no custo de compilação no Rust (`redact-regras.md` §10: limites
  ≤ 1.024 fora PEM/JWT, evitar `case_insensitive` com classe grande, literal raro).
- Nenhum segredo real; só valores sintéticos. A saída de teste nunca imprime valores do corpus.
- Outros subs editam o pacote ao mesmo tempo: erros fora de `src/redact` não são seus. Rode
  `pnpm --filter @escritorio/core exec vitest run src/redact`.

## Fora de escopo
- Hook Rust, ingestor, banco, reprocessamento (REC-23), IPC.

## Entrega
Relatório em `docs/techlead/relatorios/O1-BE-02a.2-backend-dados-cache.md` (PROTOCOLO §6, subagente → lead), com o
horário em que o `rules.json` 1.0.0 foi gravado, a `REDACT_VERSION` final, as métricas do corpus (comando + saída), os
números de bench e ReDoS, a seção de paridade com o Rust e qualquer ajuste proposto ao formato v0.
