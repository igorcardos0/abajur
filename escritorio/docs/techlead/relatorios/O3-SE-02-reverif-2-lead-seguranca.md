STATUS: APROVADO_COM_RESSALVAS (fase A entregue; fase B aguarda o commit do backend) · GATE: REPROVADO (parcial)
Tarefa: O3-SE-02 — reverificação 2, ciclo 2 (REVISAO) | Lead: lead-seguranca | Data: 2026-10-28 | Modelo: Opus 5.5

Tudo o que já estava commitado foi reverificado e está fechado. **0 CRITICA e 0 ALTA.** O gate ainda depende só do trabalho do lead-backend que não foi commitado:
- SEC-054, o resto: SR-051 e SR-129 (RX-24 ALTA);
- SEC-055: SR-079 (EL-01 CRITICA);
- as MEDIA SEC-052 e SEC-053, que seguem bloqueando pela decisão do techlead.

Detalhe em `docs/seguranca/relatorio-2026-10-28.md` §10.

## Delegações
| Sub | Modelo | Frente | Resultado |
|---|---|---|---|
| seguranca-codigo | opus | SEC-051/056/057/033, SEC-054 lado db (`9da4bf0`), regressão do QA-221 no Trusted Types, Semgrep e detect-secrets do diff `9a3847d..e8b7e1a` | CONCLUIDO. 5 itens verificados, 0 achados novos, 6 informativos (INF-R2-a..e e INF-R1-i). Rodou em primeiro plano e terminou antes desta entrega |

- Briefings: `docs/seguranca/briefings/O3-SE-02-R2.{0,1}-*.md`.
- O seguranca-auth-dados e o seguranca-infra-supplychain não foram acionados: nada da frente deles estava commitado. SEC-058/059 não têm correção no `227c23b` nem no `dd3a439`, e o `verify-supply-chain.mjs` só mudou na árvore, com o instalador O4.

## Revisão
- **Escopo:** `git status` mostra só os briefings, a pasta `gate-o3-se-02-reverif-2/` e os meus arquivos. `apps/web`, `office-engine` e `brand-assets` estão limpos. O db foi avaliado numa cópia `git archive` do commit, com 0 arquivos da árvore suja.
- **Conferido pelo lead:**
  - SEC-051 reproduzido no HEAD (`gate-o3-se-02-reverif-2/lead-seguranca/sec051-repro.out.txt`): 0,4–1,7 ms em 64K, 128K e 256K. Antes eram 1,6–2,3 s em 64K.
  - A saída do typecheck do SEC-054 confere: 4 recusas (TS2353/TS2322) e 5 chamadas que ainda compilam (TS2578), todas da fase B.
  - Na CSP de produção, `base-uri 'none'` (`csp.ts:53`) fecha o único desvio teórico do TT novo, uma `<base>` injetada.
  - Os SARIF e o detect-secrets (com controle positivo) foram lidos.
- **Triagem:** os informativos ficam fora da numeração SEC, porque nenhum tem cenário dentro do modelo. Para o INF-R2-a, uma linha no `dynamicDoors` resolve; sugiro ao frontend como melhoria, sem bloquear.

## Status
- **VERIFICADO:** SEC-051 (MEDIA), SEC-056, SEC-057 e SEC-033 (regressão).
- **Sem regressão:** QA-221 (SR-120, SR-105/106 fora do E2E).
- **CORRIGIDO_PARCIAL:** SEC-054. `saveSnapshot` está fechado; continuam abertos `registerSession`, `setSessionLiveState`, `reprocessRedaction`, `push`/`pushUntrusted('onEvents')` e `redactText(): string`.
- **ABERTO:**
  - SEC-058 e SEC-059 (BAIXA, infra/O4);
  - SEC-052, SEC-053, SEC-055 e SEC-060 (fase B).
- **SR:** SR-109, SR-120, SR-105 e SR-106 ATENDIDOS fora do E2E. SR-051 e SR-129 PARCIAIS (fase B). SR-113 NAO_APLICAVEL a este item.

## §7.1 com as decisões do techlead
- **Item 1** ✓. **Itens 3, 4, 5** ✓, com as ferramentas como risco temporário.
- **Item 2 bloqueia** só por SR-051, SR-129 e SR-079 (fase B). As partes E2E com janela passam a NAO_VERIFICADO aceito, **desde que estejam marcadas na janela de testes**. Hoje não estão (ver Pendências).
- **Item 6:** `pnpm verify` não verificado. O `dist` da árvore do backend não abre: a guarda do SEC-055 recusa `enableWebSQL` e `preload`. Precisa sair verde no commit final.
- **Item 7:** detect-secrets 0. O gitleaks (árvore e histórico) segue como risco temporário.
- **Item 8:** se o `rules.json` mudar (SEC-052), as métricas G-RX-02, o ReDoS e a paridade TS × Rust rodam de novo na fase B.
- **BAIXA:** SEC-058, 059 e 060 viram RISCO_ACEITO se não forem corrigidas no fim do ciclo 2 (decisão do techlead em modo autônomo; o usuário revisa). SEC-054 e SEC-055 não podem ser aceitos.

## O que falta para APROVAR (APROVADO_COM_RESSALVAS)
1. Commit do backend com:
   - SEC-054 completo: os 5 pontos acima e `redactText(): RedactedString`;
   - SEC-055: tabela completa do §4.12, allowlist de chaves e snapshot da fábrica.
   - Na fase B: seguranca-codigo (continuação, SEC-054/052) e seguranca-infra-supplychain (SEC-055/053).
2. SEC-052 corrigido e verificado (os 22 casos nos dois motores e as métricas do corpus) ou aceito pelo usuário.
3. SEC-053: `inspect-brk-node` e `inspect-wait` na lista, e o fuse do SR-134 marcado na O4-QA-02.
4. `pnpm verify` verde no commit final, com o `dist` abrindo.
5. Janela de testes com a parte de segurança, a cargo do lead-qa e do techlead:
   - specs para SR-105, 107, 108, 119, 154, o canário DOM do SR-162/163, `typeof process` do SR-079, 0 disparos do SR-116 e `--inspect-brk*` do SR-086;
   - um passo para gitleaks, OSV, Syft, Trivy e `cargo audit`.
   - Hoje o `window-all.ts` só roda `specs/security/{csp,navigation,permissions,protocol}`, e o `validacao-real.md` não cita nenhum SR.
6. Aceite do usuário registrado no fim: RR-23, os BAIXA aceitos e os riscos temporários.

## Pendências e riscos
- A árvore tem trabalho do backend não revisado: `rules.json` +256 linhas, `isRedactedState`, `webcontents-guard`, `debug-switches`, `json.ts`. Entra na fase B, que reverifica só o commit.
- A tarefa `zz-diag-nav.spec.ts`, cuja remoção o frontend pediu, é do techlead.
