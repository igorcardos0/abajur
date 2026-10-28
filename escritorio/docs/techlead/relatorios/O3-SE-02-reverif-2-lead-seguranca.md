STATUS: APROVADO_COM_RESSALVAS (fases A e B entregues) · GATE: APROVADO_COM_RESSALVAS (condicionado ao `pnpm verify` verde; 2 MEDIA bloqueiam a v1 pela regra do techlead)

> A fase A está abaixo, como foi entregue. A fase B e o veredito estão na seção "Fase B", no fim.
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

---

# Fase B (commits `a5e6555` e `46e7696`) e veredito

**GATE: APROVADO_COM_RESSALVAS** pelos critérios do §7.1, **condicionado a `pnpm verify` verde no commit final**. Eu não rodei o verify porque ele escreve builds; quem confirma é o techlead ou o QA.
- Achados: 0 CRITICA e 0 ALTA.
- Os itens que bloqueavam pelo §7.1 item 2 estão ATENDIDOS: SR-051, SR-129 e SR-079, pelo SEC-054 e pelo SEC-055.
- Pela regra do techlead de que MEDIA bloqueia a v1, ficam dois MEDIA abertos:
  - **SEC-061**, no redact;
  - **SEC-062**, no build de teste (O4).
- Detalhe em `docs/seguranca/relatorio-2026-10-28.md` §11.

## Delegações (fase B)
| Sub | Modelo | Frente | Resultado |
|---|---|---|---|
| seguranca-codigo (continuação da R2.1, mesma instância) | opus | B1: SEC-052 e fallback do `sshpass`, G-RX-02, paridade, ReDoS, SEC-004b/049, SEC-054 completo, diferencial core/db/hooks | CONCLUIDO. SEC-054 VERIFICADO. SEC-052 CORRIGIDO_PARCIAL, com 1 MEDIA novo (COD-R2-01). 5 informativos |
| seguranca-infra-supplychain | opus | B2: SEC-055, SEC-053, fuses e flavor de teste, triagem do empacotamento | CONCLUIDO_COM_RESSALVAS. SEC-055 e SEC-053 VERIFICADOS. 1 MEDIA (O4) e 2 BAIXA. 6 informativos |
| seguranca-auth-dados | opus | B3: SEC-060, diferencial IPC/SDK e ganchos de teste, `delivery-confirm` (`a5e6555` e `46e7696`) | CONCLUIDO. SEC-060 VERIFICADO, com resíduo BAIXA. SEC-063 fechado no `46e7696`, com resíduo BAIXA. 4 informativos |

- Briefing: `docs/seguranca/briefings/O3-SE-02-R2-faseB.md`.
- Os três rodaram em primeiro plano e terminaram antes desta entrega.
- O `46e7696`, pedido pelo techlead durante a rodada, foi revisado pela B3 e reproduzido por mim.

## Revisão (conferido pelo lead)
- **`rules.json`:** SHA-256 `cd0bb361…8504`, igual ao do dono.
- **SEC-061 reproduzido** (`gate-o3-se-02-reverif-2/lead-seguranca/cod-r2-01-repro.out.txt`):
  - as 4 formas vazam no TS 1.1.6: `.pgpass` via `echo`, `DBPASS=`, `SSHPASS:` do compose e `net user` com aspas;
  - os 2 controles são mascarados.
- **SEC-063/064 reproduzidos** sobre o blob do `46e7696` (`delivery-confirm-46e7696.out.txt`): A, B, C e D corretos; E ainda é aceito.
- **Testes do dono SEC-055/053/delivery-confirm:** 81/81 (`desktop-vitest-faseB.out.txt`).
- **Escopo:** os três subs escreveram só nas suas pastas (`git-status-fim` de cada um). O resto da árvore suja é do lead-infra (O4) e do lead-qa.
- **Triagem:**
  - Renumerei os achados como SEC-061..067. O próximo ID livre é **SEC-068**.
  - Rebaixei o SR-034 de PARCIAL (B3) para ATENDIDO. O critério literal ("`tool_use_id` no spool da sessão") está cumprido. O resíduo entre agentes da mesma sessão é PI-06 (MEDIA) e fica dentro do RR-09, que depende do aceite do usuário. O PI-08 (ALTA) não é afetado.
  - Mantive o SEC-061 em MEDIA: mesmo vetor e mesma nota do SEC-052.
  - O SEC-062 é MEDIA, gate da O4, e hoje não existe porque o build de teste não está instalado.

## Correções feitas pelo lead (meus artefatos)
- `docs/seguranca/scanners/semgrep-escritorio.yml`: a regra `escritorio-trusted-fora-da-fronteira` passou a cobrir `trustRedactedState(...)` e o import dele (INF-R2-h).
  - Validada com fixture: o caso positivo é acusado nas linhas 1 e 2, com 0 erros (`lead-seguranca/semgrep-trusted-state.out.txt`).
  - O import de `isRedactedState` continua acusado pelo padrão antigo `import "@escritorio/core/trusted"`. Esse FP já era conhecido e foi triado no `snapshots.ts`.
- `docs/seguranca/relatorio-2026-10-28.md`:
  - nova §11 (status, SEC-061..067, triagem, risco aceito, veredito);
  - nota na §1 e na §10.3;
  - errata do meu `cod-r1-02-repro.mjs` (INF-R2-i).

## Status (fase B)
- **VERIFICADO:**
  - SEC-054 e SEC-055, que destravam o item 2;
  - SEC-053 (pré-O4) e SEC-060;
  - SEC-063 (MEDIA, revisão automática do techlead) no `46e7696`;
  - fallback do `sshpass` (linear);
  - sem regressão: SEC-004b, SEC-049 e SEC-039.
- **CORRIGIDO_PARCIAL:** SEC-052 → SEC-061.
- **ABERTO:**
  - SEC-061 (MEDIA, backend) e SEC-062 (MEDIA, infra + backend + qa, O4);
  - SEC-058 e SEC-059 (BAIXA, infra).
- **Novos BAIXA:** SEC-064, SEC-065, SEC-066 e SEC-067.
- **SR:**
  - SR-051, 129, 079, 086 (pré-O4), 134 (configuração), 034, 068–071 e 058 (literal) → ATENDIDO;
  - SR-072 (RX-23 ALTA) → ATENDIDO pelo lead, contra o PARCIAL da B1. A auditoria por id está cumprida para todo SEC de mascaramento **corrigido**: os 22 casos do SEC-052 estão no `regressao.jsonl`. O requisito liga o caso ao "commit da correção", e o SEC-061 ainda não tem correção. Os 27 casos dele são condição do commit que o corrigir. Se o usuário aceitar a cauda longa, eles entram como casos documentados no residual da RX-23;
  - SR-135/136 → NAO_VERIFICADO, só na O4.

## Achados por severidade × área (ciclo 2: SEC-051..067)
| Área | MEDIA abertos | BAIXA abertos (risco aceito) | Verificados no ciclo 2 |
|---|---|---|---|
| lead-backend | SEC-061 | SEC-064, 065, 067 | SEC-052→061, 053, 054, 055, 060, 063 |
| lead-infra (+ backend/qa) | SEC-062 (O4) | SEC-058, 059, 066 | SEC-053 (fuse) |
| lead-frontend | — | — | SEC-051, 056, 057 |
| lead-dados | — | — | SEC-054 (db) |
| lead-design | — | — | SEC-033 |

## Risco aceito registrado (decisões do techlead em modo autônomo; o usuário revisa no fim)
- **BAIXA → RISCO_ACEITO:** SEC-058, 059, 064, 065, 066 e 067.
  - Recomendo corrigir o SEC-064 (comparar o `agent_id` da prova) e o SEC-065 (`devTools` ausente e `preload` canônico): é uma linha cada.
- **Risco temporário:** os E2E com janela e as ferramentas que exigem download, até a janela de testes.
  - A condição foi cumprida pelo `57ebfec`: `window-all.ts` com os passos `security`, `sec-packaged` e `scanners`, e o mapa `SECURITY_COVERAGE`.
  - Os scanners só rodam se o usuário os instalar.
- **Ainda dependem do usuário:** RR-23 (SEC-004b) e RR-09 (inclui o SEC-064).

## O que falta (por dono)
1. **techlead/QA:** `pnpm verify` verde no commit final. Esta é a condição do veredito.
2. **lead-backend (ciclo 3) ou usuário:** SEC-061.
   - Corrigir as formas comuns: `.pgpass` via `echo`/`printf`, `NOMEPASS=` em maiúsculas e `SSHPASS:` em YAML/JSON, com os 27 casos no `regressao.jsonl`.
   - Levar ao usuário o aceite da cauda longa como residual da RX-23.
3. **lead-infra + lead-backend + lead-qa:** SEC-062 antes de instalar o build de teste na máquina do usuário:
   - isolamento obrigatório no `TEST_BUILD`;
   - só `--inspect=0` e `--remote-debugging-port=0`;
   - regra no runbook.
4. **O4:**
   - refazer os instaladores (os atuais são anteriores ao `a5e6555`);
   - E2E do `inspect.spec.ts` e do SR-135/136;
   - ACL de `resources\hooks`;
   - JS do SDK fora da integridade do ASAR (triagem da B2).
5. **techlead:** decidir o INF-R2-f. O fallback do `sshpass` mascara todo `-p…` do texto, por exemplo `mkdir -p` e `docker -p`. A escolha é entre restringir à mesma linha ou registrar a decisão como está.
6. **Usuário (no fim):** aceite dos BAIXA, dos riscos temporários, do RR-23 e do RR-09.
