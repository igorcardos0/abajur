STATUS: APROVADO_COM_RESSALVAS (a tarefa foi entregue) · GATE: REPROVADO
Tarefa: O3-SE-02 — reverificação do ciclo 1 (REVISAO) | Lead: lead-seguranca | Data: 2026-10-28 | Modelo: Opus 5.5

O gate segue reprovado, de novo só pelo §7.1 item 2 do threat model, com **0 CRITICA e 0 ALTA**. Três SR de ameaça CRITICA/ALTA continuam PARCIAIS por falta de código ou teste, não por janela:
- SR-051 e SR-129 (RX-24 ALTA) → SEC-054;
- SR-079 (EL-01 CRITICA) → SEC-055.

As três correções são pequenas (tipos, allowlist e um snapshot) e não mudam comportamento. Todo o resto que bloqueava no gate original está ATENDIDO. Detalhe: `docs/seguranca/relatorio-2026-10-28.md` §9.

## Delegações
| Sub | Modelo | Frente | Resultado |
|---|---|---|---|
| seguranca-codigo | opus | Redact 1.1.5, ingestor, banco, renderer, brand-assets; Semgrep do diff, detect-secrets | CONCLUIDO. 2 MEDIA, 3 BAIXA, 9 informativos; 11 SEC verificados e 3 parciais; corrida de 10 min rodada |
| seguranca-auth-dados | opus | Contratos JSON (SEC-039), diferencial da fronteira IPC, `dev-runtime` | CONCLUIDO. 1 BAIXA, 2 informativos; SEC-039/022 verificados; SR-075 ATENDIDO; nada aberto no IPC |
| seguranca-infra-supplychain | opus | Casca, build, supply chain, harness v2, traversal, CSP/TT, hook preparado | CONCLUIDO_COM_RESSALVAS. 1 MEDIA, 3 BAIXA, 6 informativos; 9 SEC verificados e 3 parciais; 2 erratas do próprio gate |

Briefings: `docs/seguranca/briefings/O3-SE-02-R1.{0,1,2,3}-*.md`. Os três rodaram em primeiro plano e em paralelo, e todos terminaram antes desta entrega.

## Revisão
- Checklist universal: escopo ok (`git status -- docs/seguranca` mostra só as pastas dos subs e os meus arquivos), entregáveis completos e cada critério com evidência.
- Checklist da área: 13/15 itens, como no gate. Os dois que faltam são os mesmos, agora à espera do usuário: os testes com janela (proibidos nesta rodada) e gitleaks/OSV/Syft/Trivy (download).
- **Conferido pelo lead (reproduzido):**
  - SEC-051: Markdown `- `+espaços+CR com 64 KiB leva 1,6–2,3 s, e com 128 KiB vai a 9–10 s ou estoura o timeout (razão ≈ 4). Saída em `gate-o3-se-02-reverif-1/lead-seguranca/cod-r1-01-markdown.out.txt`.
  - SEC-052: 8 de 8 variantes vazam no TS 1.1.5 e os 2 controles são mascarados (`cod-r1-02-repro.mjs`/`.out.txt`).
  - SEC-054: `tsc` sai com código 0 com 6 chamadas cruas, e os 2 `@ts-expect-error` de controle são consumidos (`sr051-sr129-typecheck.out.txt`).
  - SEC-053 e SEC-055 conferidos no fonte: falta `inspect-brk-node` em `FORBIDDEN_SWITCHES`, e `REQUIRED_WEB_PREFERENCES` tem 10 chaves, sem allowlist.
- Triagem: nenhuma duplicata entre as frentes. O AUT-R1-01 (SEC-060) ficou BAIXA, sem fonte não confiável hoje. Os informativos ficaram fora da numeração SEC, e nenhum tem cenário dentro do modelo.
- Não houve achado CRITICA nem ALTA, então não há PoC desse nível a reproduzir.

## Correções feitas pelo lead
- `docs/seguranca/threat-model.md` v1.2:
  - SR-120 e §4.12: o nome da política passa a `default`, e a decisão de impor fica registrada no SR-120 (critério do próprio SR).
  - SR-086: as opções `--inspect*` dependem do fuse do SR-134, e o E2E da O4 inclui `--inspect-brk`/`--inspect-brk-node`.
- `docs/seguranca/scanners/semgrep-electron.yml`: a regra `esc-select-device-escolhe` dava falso positivo com `callback(null)`, que cancela o seletor. Validei com fixture: o caso positivo continua acusado, `null` e `''` não, e `security.ts` dá 0 (`lead-seguranca/semgrep-electron-ajuste.out.txt`).
- `docs/seguranca/relatorio-2026-10-28.md`:
  - nova §9: status de cada SEC, SEC-051..060, SR que bloqueavam, ferramentas e erratas;
  - nota no §1;
  - linha de correção do SEC-033, a pedido do lead-design.

## Status dos SEC
- **VERIFICADO:** SEC-009, 022, 025, 026, 027, 030 (o ASAR fica para a O4), 031 (sem o OSV), 038, 039, 040, 041 (o resto está no SEC-054), 042 (unit), 043, 044, 045, 046, 047, 048, 049 e 050; regressões SEC-001/002/012/013/014 e SEC-004b sem mudança.
- **CORRIGIDO_PARCIAL:** SEC-003/035 → 052, SEC-034 → 051, SEC-011/036 → 053, SEC-028 → 055, SEC-033 → 057, SEC-010/037 → 058.

## Achados novos (próximo ID livre: SEC-061)
| Área | MEDIA | BAIXA |
|---|---|---|
| lead-frontend | SEC-051 (Markdown `LIST_ITEM` quadrático) | SEC-056 (lint via `import()`/caminho relativo), SEC-057 (atlas sem teto) |
| lead-backend | SEC-052 (22 variantes de senha vazam, TS = Rust) | SEC-055 (**bloqueia**, SR-079), SEC-060 (limites do JSON contados no pop) |
| lead-infra (+ backend) | SEC-053 (`--inspect*` antes do JS; fuse na O4) | SEC-058 (PID reciclado/recarga na 3417), SEC-059 (`checkVerifyScript` aceita install não congelado antes) |
| lead-dados (+ backend) | — | SEC-054 (**bloqueia**, SR-051/SR-129) |

## Pendências à espera do usuário (não reprovam nesta rodada)
- **E2E com janela:**
  - SR-105, 107, 108, 119 e 154;
  - a parte DOM do SR-162/163;
  - as partes E2E de SR-079, SR-080 (6 vetores), SR-116 (0 disparos) e SR-120 (recontagem com o TT imposto);
  - de ameaças MEDIA: SR-082, 083 e 085.
- **Ferramentas com download:** gitleaks (árvore e histórico), OSV-Scanner (SR-148), Syft, Trivy, `cargo audit` e CodeQL.
- **Se o usuário aceitar esses itens como risco temporário:** eles deixam de bloquear, e o gate passa a depender **só** do SEC-054 e do SEC-055. Corrigidos e verificados os dois, o gate fica **APROVADO_COM_RESSALVAS**, com três condições:
  - MEDIA e BAIXA corrigidas ou aceitas pelo usuário;
  - RR-23 aceito;
  - os itens acima como pendência com prazo (O3-QA-01 com janela autorizada; instalação das ferramentas).
- Sem esse aceite, o gate só aprova depois de rodar os E2E com janela e as ferramentas.

## Para o ciclo 2 (por dono)
- **lead-backend:**
  - SEC-055 e a parte do backend do SEC-054 (push `onEvents`, `redactText(): RedactedString`): destravam o gate;
  - SEC-052 e SEC-060;
  - a lista do SEC-053.
- **lead-dados:**
  - SEC-054: `saveSnapshot` com `RedactedState`, `registerSession`/`setSessionLiveState` e `reprocessRedaction` tipados;
  - opcional: `trusted_schema = OFF` também na conexão que verifica o backup (`backup.ts:64`, informativo).
- **lead-frontend:** SEC-051, SEC-056 e SEC-057.
- **lead-infra:** SEC-053 (fuse na O4; o E2E com `--inspect-brk*`), SEC-058 e SEC-059.
- **lead-qa:** `tests/perf/scripts/reduce-scene.mjs:17` importa `assumeRedacted` de `ports.ts`, que não o exporta mais.

## Pendências e riscos
- A árvore tem trabalho em andamento de outros leads (o ciclo 2 já começou, por exemplo `default-policy-source.ts`, `ipc/*`, `window.test.ts`). Nada disso foi revisado: entra na próxima reverificação.
- O `pnpm verify` não foi rodado (escreve builds); fica com o techlead/QA, pelo §7.1 item 6.
- O `a9ea4ba` do QA cita "5 achados ALTA" do gate de qualidade. Eles não foram triados aqui; se algum for de segurança, o techlead deve encaminhar.
