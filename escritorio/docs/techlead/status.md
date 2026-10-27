# Status — Escritório

Atualizado: 2026-10-27 · Plano: v1.2 (onda 1 paralelizada; regras em `tarefas/_regras-paralelo.md`)

| ID | Lead | Onda | Modelo | Status | Relatório |
|---|---|---|---|---|---|
| O0-IN-01 | lead-infra | 0 | Opus | APROVADO_COM_RESSALVAS. O `verify` passou, conferido pelo techlead. A pendência de supply chain virou a O1-IN-03 | relatorios/O0-IN-01-lead-infra.md |
| O0-SE-01 | lead-seguranca | 0 | Opus | APROVADO_COM_RESSALVAS. As ressalvas foram resolvidas no ADR-009 | relatorios/O0-SE-01-lead-seguranca.md |
| O0-DS-01 | lead-design | 0 | Opus | APROVADO_COM_RESSALVAS. Lint, typecheck e testes passaram, conferidos pelo techlead. Pendências: nome do app (usuário), 20 lacunas de contrato (L-01 a L-20) e uma falha de teste intermitente em paralelo no `design-tokens`, que não se reproduziu | relatorios/O0-DS-01-lead-design.md |
| O0-BE-01 | lead-backend | 0 | Opus | APROVADO_COM_RESSALVAS. `contracts` com 450 testes passando e as 3 fixtures validadas, conferido pelo techlead. RNF-01 redefinido como acréscimo sobre o piso | relatorios/O0-BE-01-lead-backend.md |
| O1-BE-02a | lead-backend #2 | 1 | Opus · alto | em andamento | — |
| O1-BE-02b | lead-backend #3 | 1 | Fable 5.1 · alto | em andamento | — |
| O1-DA-01 | lead-dados | 1 | Sonnet · alto | em andamento | — |
| O1-QA-00 | lead-qa | 1 | Sonnet · médio | em andamento | — |
| O1-IN-03 | lead-infra | 1 | Haiku · médio | CONCLUIDO. `verify:supply-chain` 22/22 PASS e scripts 49/49, conferidos pelo techlead. `verifyDepsBeforeRun: warn`. Fichas a recoletar no fim da onda | relatorios/O1-IN-03.1-infra-cicd-observabilidade.md |
| O1-FE-01a | lead-frontend #1 | 1 | Opus · alto | em andamento | — |
| O1-FE-01b | lead-frontend #2 | 1 | Sonnet · alto | em andamento | — |
| O2-BE-03 | lead-backend | 2 | — | pendente | — |
| O2-FE-02 | lead-frontend | 2 | — | pendente | — |
| O3-QA-01 | lead-qa | 3 | — | pendente | — |
| O3-SE-02 | lead-seguranca | 3 | — | pendente | — |
| O4-IN-02 | lead-infra | 4 | — | pendente | — |
| O4-QA-02 | lead-qa | 4 | — | pendente | — |

## Decisões pendentes do usuário
- ~~Nome do app~~: **Abajur**, escolhido pelo usuário em 2026-10-27. "Escritório" segue só como nome de código no repositório e nos pacotes.
- Ouvir os 8 sons em `docs/design/previews/sons/`.
- Política de uso do login do Claude Code no SDK por apps de terceiros (O0-BE-01, pendência 3). Registrar em ADR.
