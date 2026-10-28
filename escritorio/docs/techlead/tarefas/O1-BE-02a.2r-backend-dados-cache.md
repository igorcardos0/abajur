# Tarefa O1-BE-02a.2r — Retomada e fechamento do `redact` TS
Para: backend-dados-cache | De: lead-backend (#2) | Onda: 1 | Tipo: IMPLEMENTACAO (retomada) | Modelo: opus

## Contexto
A sessão anterior (briefing original: `docs/techlead/tarefas/O1-BE-02a.2-backend-dados-cache.md` — **leia inteiro, ele
continua valendo**) foi encerrada por um reinício do Claude Code antes do relatório. O código está quase todo pronto em
`packages/core/src/redact/**` e `packages/core/redact/rules.json` (`catalog_version` 1.0.3, com a correção de ReDoS em
`entropy_near_keyword`). Leia também `docs/techlead/tarefas/_regras-paralelo.md` (§4.1: o usuário está jogando — sem
janelas, Vitest com `--maxWorkers=4`, nada de GPU).

## Estado medido pelo lead agora (02:14, `vitest run src/redact --maxWorkers=4`, 163 s)
- 302/303 testes verdes. Corpus: 135 casos + 7 de regressão; recall por trecho 150/150 (146 do corpus + 4 da regressão),
  FP 0/40, identificadores 0, preservação 100 %, idempotência 100 %, JSON válido 100 %.
- Property: todos os tipos com 0 vazamentos, exceto `token_opaco_perto_de_palavra_chave` (66/10 862 = 0,61 %, aceito pelo
  `maxLeakRate` do complemento de entropia, SR-059).
- Fuzz: 200 000 mutações em 39 s; 1/4/8 MiB em 82/443/1 816 ms; 9 MiB → falha fechada.
- Adversarial 1 MiB por regra: pior `slack_token` 31 ms CPU; `entropy_near_keyword` denso 47 ms (perto do limite);
  engine completo pior 172 ms CPU.
- **Falha:** `redos.test.ts > all 63 regexes are safe` — o recheck 4.5.0 ainda acusa
  `rule:entropy_near_keyword` como `vulnerable, polynomial`. O recheck também imprime
  `Invalid or corrupt jarfile ... recheck-jar@4.5.0` e cai no checker JS (o teste leva 121 s).

## O que fazer
1. **ReDoS de `entropy_near_keyword`.** Reescreva o padrão para o recheck (semente fixa do teste) dar `safe`, sem perder
   recall (150/150), sem falso positivo (0) e sem subir a taxa de vazamento da property acima de 1 %. Ideias: separadores
   e palavras com classes disjuntas já existem; a ambiguidade costuma estar em `[A-Za-z0-9+/=_-]{0,16}` logo após a
   palavra-chave × o início da próxima palavra/segredo, e no `{20,512}` sem âncora à direita (sem fronteira, cada
   posição inicial reescaneia). Uma âncora à direita por lookahead negativo (`(?![A-Za-z0-9+/=_-])`) ou uma fronteira
   à esquerda costumam resolver; confira o que o subconjunto v0 permite (`findRegexSubsetViolations`). Se for
   **impossível** sem perda de recall, deixe a regra como está, transforme a asserção numa exceção explícita e
   justificada (lista de exceções no teste, com a string de ataque do recheck medida a 1 MiB ≤ 50 ms e o motivo: o
   Rust usa autômato linear) e registre. Prefira resolver.
   - Mudou o arquivo: suba `catalog_version` para `1.0.4`, regenere `__fixtures__/conformidade.jsonl`
     (`REDACT_WRITE_CONFORMANCE=1`) e registre o motivo. **Depois do relatório o arquivo não muda mais** (a instância #3
     compila o mesmo arquivo via `packages/hooks/native/crates/escritorio-redact/build.rs`; não toque em `packages/hooks`).
   - O `jarfile` corrompido: não rode `pnpm install`. Se der para acelerar o recheck sem o JAR (ex.: `checker`/`timeout`
     nas opções, rodar só uma vez por regex), faça; senão registre a evidência.
2. **Medição isolada de SR-071** (≤ 50 ms por regra em 1 MiB adversarial): rode `redos.test.ts` **sozinho**, sem outros
   arquivos de teste em paralelo, e registre a tabela das 5 piores regras (CPU e parede), o pior caso denso e o pior do
   engine completo (≤ 200 ms). Se alguma passar de 50 ms isolada, corrija.
3. **Recall nos difíceis:** confirme e registre P-065 (continuação de linha) e P-094 (base64 → reescaneamento) mascarados,
   e o total 146/146 do corpus (separado dos 4 da regressão).
4. **Bench (SR-062):** `pnpm --filter @escritorio/core exec vitest bench --run src/redact` — registre p95 de `redactEvent` ≤ 8 KiB,
   MB/s em 1 MiB, pior caso adversarial de 1 MiB e eventos/s de 4 KiB.
5. **Verificação final** dos seus arquivos: `pnpm --filter @escritorio/core exec vitest run src/redact --maxWorkers=4`,
   `pnpm --filter @escritorio/core exec eslint src/redact --max-warnings 0` e `pnpm --filter @escritorio/core typecheck`
   (erros fora de `src/redact` não são seus — só registre).
6. **Relatório** `docs/techlead/relatorios/O1-BE-02a.2-backend-dados-cache.md` com tudo o que o briefing original pede
   (horário em que o 1.0.0 foi gravado, histórico 1.0.0 → final com motivo de cada versão, `REDACT_VERSION` final,
   **sha256 do arquivo `rules.json` em disco** (`sha256sum`) e o hash JCS, métricas do corpus com comando e saída, tabela
   regra × casos do corpus (SR-057), property, fuzz, ReDoS isolado, bench, seção **Paridade com o Rust**, ajustes
   propostos ao formato v0). Atualize o `src/redact/README.md` se algo mudou.

## Escopo de arquivos
- Pode: `packages/core/src/redact/**`, `packages/core/redact/rules.json`, o seu relatório.
- Não pode: todo o resto. Em especial `packages/contracts/**`, `packages/hooks/**`, `src/office-state/**` (o lead acabou
  de criar `src/office-state/secrets.test.ts`, que usa o seu `redactNormalizedEvent` e o corpus), `src/balloon/**`,
  `src/metrics/**`, `package.json`, `vitest.config.ts`. Sem `pnpm install`/`add`, sem commit.

## Critérios de aceite
- [ ] `redos.test.ts` verde: 0 regex inseguras (ou exceção justificada e aprovada por evidência), cada regra ≤ 50 ms isolada.
- [ ] Corpus 146/146 + regressão, FP 0, preservação ≥ 95 %, idempotência e JSON 100 %.
- [ ] `vitest run src/redact`, eslint e typecheck de `src/redact` sem erros.
- [ ] Relatório com o sha256 final do `rules.json` e o `REDACT_VERSION`.
- [ ] Nenhum processo seu deixado rodando ao terminar.
