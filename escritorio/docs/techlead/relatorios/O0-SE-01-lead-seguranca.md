STATUS: APROVADO_COM_RESSALVAS
Tarefa: O0-SE-01 | Lead: lead-seguranca | Data: 2026-10-27 | Tipo: ESPECIFICACAO | GATE: n/a (onda 0)

Ressalvas, em resumo:
- Recomendações pendentes (§8 do threat model): 10 dependem de decisão do usuário e 13 de ajuste do techlead em ADRs ou no scaffold.
- Vários comportamentos do Claude Code, do SDK e do Windows ficaram "não confirmados" e dependem do spike O0-BE-01.
- O DFD Mermaid teve a sintaxe conferida, mas não foi renderizado.
- Nenhum scanner rodou, porque ainda não há código (fora de escopo).

## Entregáveis publicados
| Arquivo | O que é |
|---|---|
| `docs/seguranca/threat-model.md` (v1.0) | DFD Mermaid com fronteiras TB-1..TB-10; 175 ameaças STRIDE em 15 componentes; 164 requisitos `SR-001..SR-164` por área; matriz de rastreabilidade; critérios do gate O3; 24 recomendações `REC-NN`; 22 riscos residuais; rastreio dos IDs provisórios (Anexo A) |
| `docs/seguranca/corpus-segredos.md` (v1.0) | Corpus sintético: 135 casos, 98 positivos (146 trechos a mascarar), 37 negativos, em JSONL consumível por teste |
| `docs/seguranca/gate-o3.md` (v1.0) | Comandos, alvos e critérios detalhados do gate da O3 |
| `docs/seguranca/briefings/O0-SE-01.{0,1,2,3}-*.md` | Briefings enviados aos subs (ficam aqui porque o escopo de escrita é `docs/seguranca/**`; o PROTOCOLO previa `docs/techlead/tarefas/`) |
| `docs/seguranca/evidencias/2026-10-27/insumos/` | Rascunhos originais dos 3 subs, com aviso "SUBSTITUÍDO" |
| `docs/seguranca/evidencias/2026-10-27/seguranca-codigo/` | Gerador determinístico do corpus, validador, teste do validador e saídas |
| `docs/seguranca/evidencias/2026-10-27/lead-seguranca/consolidacao/` | Script de consolidação (`build.py`, `overrides.py`, `sections.py`), reprodutível |

## Delegações
| Sub | Frente | Resultado |
|---|---|---|
| seguranca-auth-dados (O0-SE-01.1) | Esqueleto do threat model; núcleo: hooks/spool, ingestor, banco, IPC, renderer, SDK, chave, instalador de hooks, semântica de controle, logs/LGPD; rascunho do gate; recomendações sobre os ADRs | CONCLUIDO_COM_RESSALVAS. 100 ameaças, 86 requisitos, 13 recomendações. Fatos novos com URL. Aprovado com correções |
| seguranca-infra-supplychain (O0-SE-01.2) | Servidor de controle (incl. sequestro de porta), casca Electron, instalador do app, supply chain, executor do hook | CONCLUIDO_COM_RESSALVAS. 63 ameaças, 58 requisitos, 11 recomendações. Versões verificadas com `npm view`. Aprovado com correções |
| seguranca-codigo (O0-SE-01.3) | Ameaças e requisitos do mascaramento; corpus sintético com gerador e validador | CONCLUIDO_COM_RESSALVAS. 30 ameaças, 46 requisitos, 11 recomendações, corpus validado. Aprovado com correções |

Nenhuma re-delegação.

## Revisão
Checklist da área (aplicável a especificação): 13 de 15 itens ok, 2 N/A.
- **N/A:** CI endurecido (não há CI) e cookies/CSRF (não há cookies nem sessão web).
- **OWASP/ASVS L2 e checklist do Electron**: todos os itens aplicáveis foram cobertos.
- **Autorização local**:
  - IPC com allowlist, zod e `senderFrame`;
  - ações privilegiadas com confirmação nativa;
  - servidor sem comandos.
- **Segredos**: só valores sintéticos em todos os arquivos. A varredura por regex dos `.md` de `docs/seguranca` (fora o corpus) achou só os canários explicitamente falsos `*-FAKE-NAO-REAL-*`.
- **CSP e headers**: CSP de produção escrita diretiva por diretiva, com hashes gerados no build e sem `unsafe-eval`.
- **Limites**: rate limiting e limites de tamanho e tempo definidos.
- **Validação nas fronteiras**: hook, spool, transcripts, IPC e `utilityProcess`.
- **LGPD**: inventário de dados e enquadramento (art. 4º, I); apagar de fato.
- **Dependências**: lockfile congelado, `allowBuilds`, idade mínima, `trustPolicy`, OSV, SBOM.
- **Exposição de rede**: só loopback, bind exclusivo, sem `0.0.0.0`.
- **Severidade** só pela matriz. Um script conferiu as 175 ameaças: 0 divergências.
- **Escopo**: nenhum sub escreveu fora dos caminhos do briefing.

Falhas encontradas na revisão (todas corrigidas por mim, abaixo):
1. Ameaças duplicadas entre os insumos: 18 fundidas.
   - HK-10→CS-12; HK-11→CS-14; HI-09→HK-12; HI-11→AI-05;
   - CS-05→PI-06; CS-09→PI-01; CS-13→PI-07; CS-16→PI-09;
   - SC-14→HK-08; SC-16→LG-05;
   - EL-17→LG-03; EL-18→IP-01;
   - RX-14→HK-06; RX-17→LG-02; RX-18→LG-01; RX-19→SD-08; RX-28→IP-08; RX-29→LG-03.
2. Requisitos duplicados: 190 provisórios viraram 164 finais (26 fusões, listadas no Anexo A).
3. Conflitos entre os insumos:
   - tamanho da mensagem: 10.000 × 9.000 × "truncar" × "recusar";
   - pausa máxima: timeout − 5 s × − 30 s;
   - limite de conexões retidas: global × por sessão;
   - eventos do hook http: 3 eventos × só `PreToolUse`;
   - `event_id`: UUID × hash do mascarado × HMAC.
4. Fato arriscado: o SRI-09 rejeitava `Sec-Fetch-Mode`, que clientes HTTP de Node podem enviar. Isso quebraria o hook legítimo.
5. Detalhe faltando: a parada de sessão hospedada não dizia como cancelar a fila. O `interrupt()` nunca envia `cancel_queued`; confirmei na referência TypeScript do Agent SDK.
6. Afirmação divergente sobre `minimumReleaseAgeExclude`: a documentação do pnpm que li descreve exclusão por nome de pacote.
7. Severidade inconsistente na fusão:
   - CS-05 (MEDIA) × PI-06 (BAIXA) → MEDIA;
   - RX-17 (ALTA) × LG-02 (MEDIA) → ALTA.
8. Ondas dos testes de QA estavam como 2; passaram para 3 (gate) e 4 (app empacotado).
9. As referências ao "anexo comum" (um briefing que os leads não leem) viraram a nova §1.6, com os fatos do Claude Code.

## Correções feitas pelo lead
- `docs/seguranca/threat-model.md`: reescrito como v1.0 consolidada, com os itens 1 a 9 acima.
  - Requisitos renumerados para `SR-NNN` (3 dígitos, porque são 164), agrupados por área e tema.
  - A coluna "Ameaças" de cada requisito passa a incluir toda ameaça que o cita (rastreabilidade simétrica).
  - Textos fundidos e sobrescritos: 26 requisitos, em `overrides.py`.
  - Decisões tomadas: mensagem ≤ 8.000 caracteres de texto e bloco ≤ 9.000, sem truncar; pausa ≤ timeout − 30 s; 64 conexões retidas por sessão; `event_id` = UUID; http só em `PreToolUse`; `Sec-Fetch-Site` como critério; `cancel_queued` na parada.
  - Seções que escrevi:
    - "Como usar este documento", com o índice por lead;
    - §1.6, fatos verificados do Claude Code, incluindo o `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB`, que confirmei na documentação de variáveis de ambiente;
    - §1.7, versões;
    - §7, gate;
    - §8, 24 recomendações unificadas;
    - §9, 22 riscos residuais unificados;
    - Anexo A.
- `docs/seguranca/gate-o3.md`: criado a partir das tabelas de gate dos dois insumos, com IDs finais.
- `docs/seguranca/corpus-segredos.md` e o gerador `gerar-corpus.mjs`: referências apontadas ao threat model final (`SR-068`, `SR-054`). O gerador continua reproduzindo o corpus byte a byte.
- `docs/seguranca/insumos/`: movido para `evidencias/2026-10-27/insumos/`, com aviso de substituído, para haver uma única fonte da verdade.

## Evidências finais
- `python -I build.py <saída>` (consolidação) → exit 0. O script valida:
  - risco igual à matriz nas 175 ameaças;
  - toda ameaça com ≥ 1 SR e todo SR com ≥ 1 ameaça;
  - todos os IDs referenciados existem;
  - 0 IDs provisórios fora do Anexo A;
  - `subgraph`/`end` do Mermaid balanceados.
- Rodar o build de novo e comparar com `cmp` → idêntico (reprodutível).
- Checagem de tabelas → 0 linhas com número de colunas errado em `threat-model.md`, `gate-o3.md` e `corpus-segredos.md`.
- Checagem dos critérios de aceite:
  - 175 ameaças, todas com dono `lead-*`, teste e SR;
  - 164 SR com área válida, verificação e onda;
  - STRIDE por letra (número de componentes): S 13, T 14, R 9, I 15, D 13, E 13;
  - recomendações: 5 sobre o ADR-003, 3 sobre o ADR-004, 5 sobre o ADR-008.
- `node .../validar-corpus.mjs` → exit 0, com 98 positivos, 37 negativos e 101/101 coberturas obrigatórias.
- `node .../testar-validador.mjs <corpus> <validador> <tmp>` → as 11 mutações foram reprovadas.
- `node .../gerar-corpus.mjs` + `cmp` → corpus idêntico byte a byte.
- Spot-check de fatos na documentação oficial (WebFetch), todos confirmados:
  - `safeStorage`: `isEncryptionAvailable` obsoleto no Electron 45 e API síncrona removida no 46; DPAPI não protege contra apps do mesmo usuário;
  - Agent SDK: `env` substitui o ambiente; `strictMcpConfig`; `interrupt()` não cancela a fila;
  - pnpm: `trustPolicy`, `minimumReleaseAgeIgnoreMissingTime` (padrão `true`), `blockExoticSubdeps`;
  - `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB` (o que remove e o que mantém).
- Ferramentas na máquina: `docker` 29.8.2. Ausentes: semgrep, gitleaks, trivy, osv-scanner, checkov, syft. Na O3, rodarão por imagem Docker oficial, `npx` ou `pipx run`.

## Números
| Ameaças (risco inerente) | CRITICA | ALTA | MEDIA | BAIXA | Total |
|---|---|---|---|---|---|
| Todas | 51 | 41 | 58 | 25 | 175 |

Por componente: HK 10, CS 13, IG 9, DB 9, IP 9, RD 8, SD 11, KS 8, HI 12, AI 10, SC 15, EL 17, RX 24, PI 11, LG 9.

| Requisitos | backend | frontend | dados | infra | qa |
|---|---|---|---|---|---|
| SR | 103 (SR-001..103) | 19 (SR-104..122) | 10 (SR-123..132) | 21 (SR-133..153) | 11 (SR-154..164) |

CRITICA inerente por dono:
- **lead-backend (36)**: HK-01, HK-02, HK-08, CS-01, CS-02, CS-08, IP-01, IP-02, IP-04, IP-09, SD-01..05, SD-09, KS-01..04, HI-01, HI-03, HI-04, HI-08, SC-13, SC-15, EL-01..06, EL-10, RX-20, PI-01, PI-02.
- **lead-frontend (7)**: RD-01, RD-02, RD-04, RD-07, RD-08, EL-12, PI-05.
- **lead-infra (7)**: AI-03, AI-05, SC-01, SC-02, SC-03, SC-05, SC-17.
- **lead-backend + lead-qa (1)**: RX-12.

## Contratos publicados/alterados
- `docs/seguranca/threat-model.md` v1.0. É o contrato da onda 0 para todos os leads; os requisitos de cada área estão na §5.
- `docs/seguranca/corpus-segredos.md` v1.0. É a entrada do `redact` na O1-BE-02 (SR-068: recall ≥ 99 %).
- `docs/seguranca/gate-o3.md` v1.0. É a entrada do gate O3-SE-02.

## Pendências, riscos e dependências de outras áreas
**Decisões do usuário, via techlead (§8):**
- **REC-01, a mais importante.** Com o app fechado, quem ocupar a porta do hook http responde por nós em todas as sessões: `allow` + `updatedInput` = execução de comando (CS-01, CRITICA). As decisões são:
  - ligar o controle externo aceitando residual ALTA só com a fase 1;
  - aprovar ou não o guardião residente no logon;
  - aprovar ou não a fase 2, um cliente nativo por named pipe com autenticação do servidor.
- REC-04: duração máxima da pausa.
- REC-10: oferecer ou não `bypassPermissions`.
- REC-12: regra nova no PROTOCOLO do time.
- REC-13: confirmação nativa também para `Bash`/`Write`/`Edit`.
- REC-14: aceite do residual "token legível pelo agente".
- REC-19: reservar o escopo npm `@escritorio`.
- REC-20: rotina de rebuild.
- REC-21: modo apresentação no MVP.
- REC-22: replay sem imagens.

**Ajustes de ADR para o techlead (antes da O1):**
- ADR-003: REC-03, REC-05, REC-06 e REC-07.
- ADR-005: REC-15.
- ADR-004 (antes da O2): REC-08, REC-09 e REC-10.
- ADR-007: REC-02.
- ADR-008: REC-03, REC-11 e REC-12.

**Correções imediatas no scaffold da O0-IN-01 (lead-infra), achadas na leitura:**
- REC-17: `pnpm-workspace.yaml` com `minimumReleaseAge: 1440` e `trustPolicy` desligado. Recomendo 4320, `no-downgrade` e `minimumReleaseAgeIgnoreMissingTime: false`.
- REC-18: `next dev --port 3417` escuta em `0.0.0.0`. Falta `--hostname 127.0.0.1`.

**Itens para o spike O0-BE-01 provar:**
- (a) `tool_use_id` igual nos hooks e no SDK;
- (b) headers que o hook http envia; latência de conexão recusada no loopback do Windows com o app fechado; `cwd` e ordem de busca de executável do hook `command`; se os hooks são recarregados;
- (c) entrega só via `PreToolUse` e como o `additionalContext` aparece ao modelo;
- (d) limite prático da pausa;
- (e) e (i) do plano;
- (f) e (g): hooks e `.mcp.json` do projeto rodando no SDK sem diálogo; scrub de env no PowerShell tool; se o SDK usa `ELECTRON_RUN_AS_NODE`; literal do destino "sessão" em `PermissionUpdate`.
- O backend não pode instalar hooks no `settings.json` real durante o spike: isso já está no plano.

**Dependências:**
- Contratos `docs/contratos/eventos.md` e `ipc.md` (O0-BE-01) e `docs/dados/modelo.md` (O1-DA-01). Quando saírem, ou se o spike mudar a arquitetura, o threat model é revisado.
- O SR-161 (não vazamento da chave) precisa, no gate, de uma chave de teste do usuário, com o consentimento dele.

**Na O3 (lead-seguranca):**
- criar `.semgrep/electron.yml`, `.gitleaks.toml` (allowlist por caminho só do corpus e do gerador) e `osv-scanner.toml`;
- renderizar o DFD;
- rodar o gitleaks no histórico: quando o lead-infra fizer o primeiro commit, o corpus (sintético) vai para o histórico.

**Volume:** 164 requisitos é bastante. Cada um é específico e testável, e o índice por lead fica no topo do documento. Se o techlead quiser enxugar, a candidata natural é a REC-24.
