# Time de Desenvolvimento — Agentes do Claude Code

Um time de **33 agentes** organizado em hierarquia: um **TechLead** que conversa com você, faz um questionário,
monta o plano e delega para **8 leads**, e cada lead delega para **3 subagentes** especialistas, revisa e corrige.

```
Você
 └── techlead  (questionário 10–30 perguntas → plano → aprovação → ondas → gates → entrega)
       ├── lead-frontend   → frontend-ui · frontend-performance-seo · frontend-cro-analytics
       ├── lead-backend    → backend-api · backend-dados-cache · backend-async-integracoes
       ├── lead-dados      → dados-modelagem · dados-pipelines · dados-warehouse-qualidade
       ├── lead-infra      → infra-iac-cloud · infra-kubernetes-escala · infra-cicd-observabilidade
       ├── lead-design     → design-marca-artes · design-icones-fontes · design-ux-ui
       ├── lead-qa         → qa-unit-integracao · qa-e2e-visual-a11y · qa-performance-carga
       ├── lead-seguranca  → seguranca-codigo · seguranca-auth-dados · seguranca-infra-supplychain
       └── lead-mobile     → mobile-app · mobile-dados-offline · mobile-release-eas
```

## Como usar

| Onde | Como |
|---|---|
| App do Claude (aba Code) | Abra a pasta do projeto e digite `/techlead <o que você quer construir>` |
| Terminal | `claude --agent techlead` dentro da pasta do projeto |
| Projeto que sempre usa o TechLead | Em `.claude/settings.json` do projeto: `{ "agent": "techlead" }` |

O TechLead:
1. Reconhece a pasta (projeto novo, existente ou retomada).
2. Faz de **10 a 30 perguntas** em rodadas de até 4, com opções e recomendação.
3. Escreve `docs/techlead/PLANO.md` + ADRs e pede sua aprovação.
4. Executa em **ondas**, chamando os leads em paralelo. Cada lead delega para até 3 subagentes,
   revisa a entrega e **só escreve código para corrigir o que os subagentes fizeram**.
5. Passa por **gates de QA e Segurança**; achados voltam para o lead dono corrigir.
6. Entrega com evidências (lint, typecheck, testes, build) e instruções para rodar.

Tudo fica registrado em `docs/techlead/` do projeto, então dá para retomar em outra sessão com `/techlead`.

Commit, push, deploy, gastos em cloud e publicação em loja **só acontecem com a sua autorização**
(o questionário pergunta isso).

## Estrutura desta pasta (fonte)

```
AGENTES/
├── agents/              # definições dos 33 agentes (frontmatter + prompt)
│   ├── techlead.md
│   ├── frontend/  backend/  dados/  infra/  design/  qa/  seguranca/  mobile/
├── skills/techlead/     # playbook do TechLead, banco de perguntas, template do plano
├── time-dev/            # PROTOCOLO, PADRÕES TÉCNICOS e CONTRATOS do time
├── install.ps1          # instala/atualiza no ~/.claude (global)
└── validar.ps1          # valida as definições
```

Esta pasta é a **fonte**. A instalação global fica em:
- `~/.claude/agents/time-dev/` — agentes
- `~/.claude/skills/techlead/` — skill `/techlead`
- `~/.claude/time-dev/` — protocolo e padrões (lidos pelos agentes)

## Instalar / atualizar

Edite os arquivos aqui e rode:

```powershell
.\install.ps1
.\validar.ps1 -Caminho "$HOME\.claude\agents\time-dev"
```

Depois, reinicie as sessões abertas do Claude Code para carregar as mudanças.

## Detalhes técnicos

- **Aninhamento**: subagentes podem chamar subagentes até 3 camadas abaixo da sessão principal (padrão do Claude Code ≥ 2.1.219).
  Este time usa 2 camadas (leads e subagentes). Se você definir `CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH`, use **2 ou mais**.
- **Subagentes não delegam**: todos têm `disallowedTools: Agent`.
- **O TechLead precisa ser a sessão principal**, porque subagentes não podem fazer perguntas ao usuário.
- **Modelo**: todos usam `opus`; TechLead e leads com `effort: xhigh`, subagentes com `effort: high`.
  Isso prioriza qualidade e consome bastante uso; para economizar, troque `model`/`effort` nos arquivos e reinstale.
- **Memória**: os leads usam `memory: project` e guardam aprendizados do projeto em `.claude/agent-memory/<lead>/`.
