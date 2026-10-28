STATUS: APROVADO_COM_RESSALVAS (a tarefa foi entregue) · GATE: REPROVADO
Tarefa: O3-SE-02 | Lead: lead-seguranca | Data: 2026-10-28 | Modelo: Opus 5.5

O gate reprova pela regra do threat model (§7.1, item 2): requisitos ligados a ameaças CRITICA ou ALTA ainda não estão ATENDIDO. Não há achado CRITICA nem ALTA aberto. O consolidado está em `docs/seguranca/relatorio-2026-10-28.md` (SEC-034 a SEC-050).

## Retomada
- A sessão anterior foi interrompida às 07:28, na pausa do commit `338eb0c`. Até aquele ponto:
  - as frentes .2 e .3 tinham terminado, com os `achados.md` completos;
  - a .1 tinha parado no meio, sem `achados.md`, com o SARIF do Semgrep corrompido (`0xC0000142`) e sem o `gitleaks.toml`.
- O que não estava atualizado: o status.md dizia "escrevendo briefings", mas os briefings `docs/seguranca/briefings/O3-SE-02.{0,1,2,3}` já existiam.
- Nesta sessão, só a .1 foi re-delegada, com o briefing de retomada `docs/seguranca/briefings/O3-SE-02.1-seguranca-codigo-retomada.md`.

## Delegações
| Sub | Frente | Resultado |
|---|---|---|
| seguranca-codigo (opus, retomada) | Ingestor, banco, renderer, segredos, SAST e o redact por último | CONCLUIDO. 2 MEDIA e 7 BAIXA. Os 3 itens do CORR-04 foram VERIFICADOS. Redact 1.1.4 no `c515aec` |
| seguranca-auth-dados (opus, sessão anterior) | Controle (pipe), IPC, preload, host do SDK, chave, notificações; threat model v1.1 | CONCLUIDO. 1 BAIXA; 8 SEC verificados; PoCs SEC-007, SEC-008 e do impostor rodadas contra o binário real |
| seguranca-infra-supplychain (opus, sessão anterior) | Casca Electron, supply chain (harness B01 a B40 e N01 a N38), build | CONCLUIDO_COM_RESSALVAS. 3 MEDIA e 2 BAIXA; SEC-001 e SEC-002 verificados; testes com janela não rodados |

## Revisão (checklist da área)
- 13/15 itens ok. Os dois que faltam:
  - testes com janela (headers, CSP efetiva, permissões, egress): o usuário pediu para não abrir janelas;
  - gitleaks, OSV, Syft e Trivy: ausentes e proibidos de baixar. Foram compensados por detect-secrets, `pnpm audit` e revisão manual.
- Escopo: os subs escreveram só nas pastas de evidência e nos arquivos de `docs/seguranca` previstos nos briefings. Nenhum código de produção foi alterado por eles.
- Conferi eu mesmo:
  - os dois SARIF são válidos: 346 e 21 resultados, todos triados;
  - `cod-spot` na 1.1.4: 7/7 sem vazamento;
  - reproduzi COD-G01 (Markdown com 64 KiB: 6,97 s), COD-G05 (7 de 7 formas de senha vazam), INF-G01 (o prefixo com um só `-` passa), INF-G03 (o hook preparado em `release/` é o 1.1.0) e COD-G02 (`trusted_schema` ausente).
  - Evidências em `docs/seguranca/evidencias/2026-10-28/gate-o3-se-02/lead-seguranca/`.

## Correções feitas pelo lead
- `docs/seguranca/threat-model.md`:
  - RR-23 e a nota do SEC-004b: troquei "custo aceito pelo techlead" por "decisão em modo autônomo, aceite do usuário pendente". Aceitar risco é decisão do usuário.
  - acrescentei as decisões do CORR-04: a primeira confirmada; a segunda virou o achado SEC-049.
- Achado novo, do lead: SEC-049 (segredo em número JSON sob chave sensível sai em claro), sondado em `lead-seguranca/corr04-decisoes.out.txt`.

## Redact revisado (por último)
- `REDACT_VERSION 1.1.4+59cfe1372587`, igual no TS e no Rust; `catalog_version 1.1.4`; `rules.json` com SHA-256 `a7c49f106e417834cf6fb9aa60a8b6e4e8cc5b8c4f3e25e40e12307d56b6482b`.
- Hashes dos motores: `engine.ts a185059e…`, `engine.rs 4a2ca1ef…`, `lib.rs c3604e2c…`, `build.rs ab71b649…`. No commit `c515aec`, o `git diff HEAD` do crate está vazio.
- Paridade: 322/323. O único caso que diverge (substituto UTF-16 solto) sai mais restritivo no Rust.
- O SEC-004b também foi conferido na 1.1.3 (`1.1.3+3a6a25388daa`).

## Decisões do CORR-04 (pedido do techlead)
1. Descartar, na passada final, o casamento de regra que cai sobre um escalar: **CONFIRMADO**. O resultado é o mesmo do caso sem escalar, e falhar fechado ali só derrubaria eventos legítimos.
2. Segredo em número JSON que nunca é mascarado: **NÃO CONFIRMADO** como lacuna aceitável. Virou o SEC-049 (BAIXA, lead-backend), com correção no walker. Deixar sem correção exige o aceite do usuário.

## Achados e bloqueios por dono
- **lead-backend:**
  - SEC-035 (MEDIA, 7 formas de senha) e SEC-036 (MEDIA, switches com um só `-`);
  - SEC-039, SEC-043, SEC-044, SEC-049 e SEC-050 (BAIXA);
  - SEC-028 aberto;
  - bloqueios: SR-048, SR-051, SR-079 e SR-086.
- **lead-frontend:**
  - SEC-034 (MEDIA, Markdown quadrático) e SEC-042 (BAIXA, tripwire);
  - SEC-027 aberto;
  - bloqueios: SR-116 e SR-120.
- **lead-dados:**
  - SEC-040, SEC-041, SEC-045 e SEC-046 (BAIXA);
  - bloqueios: SR-124 e SR-129.
- **lead-infra:**
  - SEC-037 (MEDIA, porta 3417 no dev) e SEC-038 (MEDIA, hook 1.1.0 em `release/`);
  - SEC-047 e SEC-048 (BAIXA);
  - SEC-025, SEC-026, SEC-030 e SEC-031 abertos;
  - bloqueios: SR-080, SR-144 e SR-148.
- **lead-design:** SEC-033 (BAIXA).
- **lead-qa:** os E2E com janela (SR-105, SR-107, SR-108, SR-119, SR-154 e a parte DOM do SR-162/163). Aceito a varredura equivalente fora da janela para a parte de pipeline do SR-162: 0 ocorrências.

## Pendências e riscos
- O usuário precisa decidir sobre o RR-23 e o SEC-049, e aceitar ou não as MEDIA e BAIXA que ficarem sem correção.
- Os testes com janela e o app empacotado (fuses, ASAR, instalador) ficam para a O3-QA-01 e a O4-QA-02.
- A instalação de gitleaks, OSV, Syft e Trivy aguarda o usuário.
- O `gitleaks.toml` e o `osv-scanner.toml` não foram validados contra as ferramentas reais.
- Reverificação: depois das CORRECAO, só os subs que encontraram cada achado, só sobre os IDs corrigidos.
