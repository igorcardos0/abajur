STATUS: APROVADO_COM_RESSALVAS
Tarefa: O3-SE-00 | Lead: lead-seguranca

GATE (preliminar; esta revisão não é o gate O3-SE-02): REPROVADO. Há 2 ALTA abertos, os dois do lead-infra.

## Delegações
| Sub | Frente | Modelo | Resultado |
|---|---|---|---|
| seguranca-codigo | Hook observe, instalador, reducer, redact TS/Rust (ReDoS), SAST e segredos; office-engine como escopo extra | opus | A sessão original foi interrompida pelo reinício do Claude Code. Retomada com o briefing `docs/seguranca/briefings/O3-SE-00.1-seguranca-codigo-retomada.md`, sem refazer o que já tinha evidência. CONCLUÍDO: 4 MEDIA, 5 BAIXA, 9 informativos |
| seguranca-auth-dados | Pipe de controle (cliente ctl, SID, imagem, HMAC), contratos | opus | Concluído na sessão anterior: 3 MEDIA, 6 BAIXA, 9 SR novos sugeridos |
| seguranca-infra-supplychain | Gate de supply chain, casca Electron, dependências | opus | Concluído na sessão anterior: 2 ALTA, 5 MEDIA, 8 BAIXA |

## Revisão
- O checklist da área foi aplicado ao escopo do briefing.
- Itens que dependem da onda 2/4 ficaram como NAO_APLICAVEL_AINDA: preload, sessões, empacotamento e fuses.
- Falhas encontradas nas entregas dos subs:
  - duas regras Semgrep próprias com defeito;
  - divergência de status do SR-010/SR-020 entre as frentes.
  - As duas foram corrigidas pelo lead.
- Reprodução pelo lead:
  - SEC-001 e SEC-002 (ALTA) reproduzidas em cópia temporária: o gate sai com código 0, e o pnpm efetivo confirma a política anulada;
  - SEC-003, SEC-004 e SEC-005 conferidas contra o redact TS 1.0.3;
  - linhas de SEC-006 e SEC-033 conferidas na fonte.
- `rules.json`:
  - no início, `1.0.2` / `8fe2ccae041fa4744171a516256e2631773757d76c562e1b6f10a87f2874ce9c`;
  - na revisão do redact e na conferência final, `1.0.3` / `841cd3190027cf9fcf4c5c2b903557fbbba0e12e1d50fee872ff722a340edf32`;
  - `REDACT_VERSION` `1.0.3+98720e4c0e21`, igual no TS e no Rust.

## Correções feitas pelo lead
- `docs/seguranca/evidencias/2026-10-28/seguranca-codigo/regras/escritorio.yaml`:
  - `escritorio-child-process` casava `RegExp.exec` (76 FP). Agora exige import de `child_process`; validada em fixtures; 17 usos reais;
  - `escritorio-json-parse-sem-schema` nunca disparava. Agora tem 59 alertas, todos triados.
  - A versão anterior está em `evidencias/2026-10-28/lead-seguranca/escritorio.yaml.antes-da-correcao`.
- Consolidação: AUT-06 e a nota do SR-066 da frente de código viraram o SEC-009. O SR-010 ficou ATENDIDO (reinterpretado pelo ADR-009) e o SR-020 ficou ATENDIDO.

## Evidências finais
- `node evidencias/2026-10-28/lead-seguranca/repro-inf.mjs .` → baseline: gate com código 0. `permissions "*"`: gate com código 0, pnpm `Granted: * build, skills`. YAML aninhado: gate com código 0, pnpm em `apps/web` com `minimumReleaseAge=0` e `dangerouslyAllowAllBuilds=true`.
- `node evidencias/2026-10-28/lead-seguranca/cod-spot.mjs` → vazam o marcador colado, YAML na linha seguinte, SQL `IDENTIFIED BY` e base64 depois de 70 blobs; os controles são mascarados.
- `uvx --from semgrep semgrep scan --jobs 2 --config .../regras/escritorio.yaml packages apps/desktop/src scripts` → 8 regras, 340 arquivos, 0 erros (`seguranca-codigo/raw/semgrep-regras-proprias-v2.json`).
- Das frentes:
  - cargo test e clippy ok;
  - Vitest: hooks 248/248, contracts 450/450, office-engine 251/251, core/redact 644/645 (só o `redos.test.ts` falha, que é o SEC-017);
  - desktop: 791/792 (a falha é de latência em `control/`, fora do escopo).
- `git status --short docs/seguranca` → só arquivos de segurança. Nenhum código de produção foi alterado.

## Contratos publicados/alterados
- Nenhum. Saída: `docs/seguranca/revisao-o3-antecipada.md` (SEC-001..SEC-033 e matriz de SR por pacote).

## Pendências, riscos e dependências de outras áreas
- **lead-infra:**
  - ALTA: SEC-001 e SEC-002;
  - MEDIA: SEC-012, SEC-013, SEC-014;
  - BAIXA: SEC-030, SEC-031, SEC-032.
- **lead-backend:**
  - MEDIA: SEC-003..SEC-011 (redact, reducer, pipe, `RedactedEvent`, casca);
  - BAIXA: SEC-015..SEC-029.
  - SEC-010, SEC-011 e SEC-025..SEC-028 estão em `apps/desktop/src/main`, que o lead-infra escreveu (O0-IN-01).
- **lead-design + lead-frontend:** SEC-033 (BAIXA).
- **Gate O3-SE-02:**
  - PoCs ainda não executadas: SEC-007, SEC-008 e o servidor de pipe impostor;
  - testes com janela (CSP efetiva, permissões);
  - ferramentas que não rodaram: gitleaks, OSV, Trivy, Syft e `cargo audit`. É preciso autorizar o Docker ou um binário pré-instalado.
- **Fora do escopo agora, para revisar no gate:** `control/**`, `session-host/**`, as pastas novas em `apps/desktop/src/main` (`hooks-config`, `ingest`, `secrets`, `notifications`, `transcripts`), `packages/db` e `apps/web` (uso de `assumeRedacted` em `store.ts:227,268`).
- **Redact:** ainda está sendo alterado (o crate Rust mudou durante a revisão). Reverificar SEC-003/004/005/017/018 no `catalog_version` final.
- **Para o techlead decidir:** nenhum risco foi aceito pelo lead. Qualquer MEDIA/BAIXA que não for corrigida precisa de decisão do usuário.
