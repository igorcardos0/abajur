# PLANO — Escritório (visualização e controle do time de agentes)

| Versão | Data | Status | Responsável |
|---|---|---|---|
| 1.0 | 2026-10-27 | Aprovado · Em execução | techlead |

## Changelog
- 1.0: versão inicial a partir do questionário (`docs/techlead/questionario.md`, 22 perguntas). Aprovada pelo usuário em 2026-10-27.
- 1.0.1: a onda 0 roda em dois passos para evitar corrida no workspace. O0-IN-01 e O0-SE-01 rodam primeiro. O0-DS-01 e O0-BE-01 rodam depois que o workspace existir.
- 1.1: **ADR-009** incorpora o threat model (O0-SE-01) e as decisões do usuário de 2026-10-27. O ADR-009 prevalece sobre as seções §7, §8, §12 e as tarefas O0-BE-01, O1-BE-02, O2-BE-03, O1-DA-01 e O2-FE-02 onde houver conflito. Mudanças:
  - controle externo por **cliente nativo em Rust**, via named pipe autenticado, só em `PreToolUse`, sem hook http;
  - `redact` no hook, antes do spool;
  - `event_id` em UUIDv7;
  - SDK com `settingSources: ["user"]` e sem `bypassPermissions`;
  - confirmação nativa só nas ações críticas;
  - banco em `%LOCALAPPDATA%`;
  - modo apresentação e omissão de imagens **fora** do escopo, por decisão do usuário.
- 1.2 (2026-10-27): o usuário pediu mais agentes em paralelo e um modelo por frente, e aprovou a divisão abaixo. As regras de convivência estão em `tarefas/_regras-paralelo.md`.
  - **O1-BE-02** foi dividida em duas:
    - **02a** `packages/core`, no Opus;
    - **02b** `packages/hooks`, com os binários Rust e o instalador, no Fable 5.1.
  - **O1-FE-01** foi dividida em duas:
    - **01a** `packages/office-engine`, no Opus;
    - **01b** `apps/web`, no Sonnet.
  - Duas tarefas novas:
    - **O1-IN-03**: supply chain e workspace de testes, no Haiku;
    - **O1-QA-00**: estrutura de E2E e de desempenho adiantada, no Sonnet.
  - **O1-DA-01** roda no Sonnet.
  - Os subagentes recebem `sonnet` para implementação, `haiku` para trabalho mecânico e `opus` para o que é crítico.
  - Decisões sobre as pendências da O0-BE-01:
    - **RNF-01** passa a ser medido como acréscimo sobre o piso de criação de processo do Windows: total − piso ≤ 10 ms no p95;
    - timeout do hook de controle de 600 s, com pausa máxima de 570 s;
    - o app ou o instalador cria `%LOCALAPPDATA%\Escritorio\spool` antes dos hooks, por causa da virtualização MSIX.
- 1.2.1 (2026-10-28):
  - **RNF-04:** o limite do frame no p95 passa a ser `max(16 ms, 1,05 × período de refresh do monitor)`. A 60 Hz, um limite estrito de 16 ms não é possível. O medidor grava também o `strictPass`. (Pedido P-10 da O1-QA-00.)
  - **Nome do produto:** Abajur.

---

## 1. Resumo executivo
O Escritório é um app desktop para Windows (Electron + Next.js) que mostra o time de agentes do Claude Code trabalhando ao vivo.
São 1 TechLead, 8 leads e 24 subagentes, desenhados como um escritório isométrico em pixel art original.
Pelo próprio app o usuário:
- acompanha cada agente, com a tarefa atual, as ferramentas usadas, o briefing e o relatório;
- assiste ao replay de execuções passadas e vê métricas de tempo, tokens, ações e gargalos;
- controla o time: manda mensagem a um agente, pausa, retoma ou para, responde ao TechLead, aprova permissões e inicia projetos novos.

Os dados chegam por **hooks globais do Claude Code**, que valem para qualquer sessão, no app Claude ou no terminal.
As sessões iniciadas pelo próprio app rodam pelo **Claude Agent SDK**, com controle total.
Tudo fica local, num banco SQLite, com segredos mascarados. A execução tem 5 ondas.

## 2. Contexto e objetivos
- **Problema:** o time trabalha "no escuro". Com 33 agentes em camadas, é difícil saber quem está fazendo o quê, onde travou e quanto custou, e para intervir é preciso esperar o turno acabar.
- **Objetivo nº 1 (triplo, segundo o usuário):** (a) acompanhar e entender; (b) controlar o time pelo app; (c) mostrar o time para outras pessoas, com acabamento visual digno de vídeo.
- **Métricas de sucesso:**
  - M1: todo evento de agente de uma sessão real aparece no app em menos de 1 s (p95) e com 0 % de perda quando o app está aberto.
  - M2: 0 % de perda de eventos com o app fechado (spool + ingestão na abertura).
  - M3: uma mensagem enviada a um agente chega no próximo passo de ferramenta dele.
  - M4: pausar, retomar e parar funcionam em sessões externas e nas hospedadas.
  - M5: uma execução completa do `/techlead` iniciada e conduzida 100 % pelo app (questionário, aprovação e permissões) sem abrir o app Claude.
  - M6: cena com 33 agentes ativos a ≥ 55 fps em 1080p na máquina do usuário.

## 3. Público e jornadas principais
| Persona | Objetivo | Jornada crítica |
|---|---|---|
| Usuário (dono do time, único usuário, máquina local) | Acompanhar uma execução externa | 1. roda `/techlead` no app Claude → 2. o Escritório mostra a sessão no "prédio" → 3. abre o escritório da sessão → 4. vê os leads chegarem e os subagentes sentarem → 5. clica num agente e lê o que ele está fazendo |
| Usuário | Intervir | 1. vê um agente no caminho errado → 2. clica nele → "Mandar mensagem" → 3. a mensagem chega no próximo passo → 4. se precisar, pausa ou para (com confirmação) |
| Usuário | Conduzir um projeto pelo app | 1. "Novo projeto" → escolhe a pasta, o acesso (login do Claude Code ou chave da API) e o modo de permissão → 2. o TechLead faz o questionário no app → 3. aprova o plano no app → 4. aprova permissões por cartões → 5. recebe notificações do Windows nas ondas e na entrega |
| Usuário | Revisar e mostrar | 1. abre o histórico → 2. escolhe a execução → 3. replay a 1x–16x com linha do tempo → 4. painel de métricas e gargalos |

## 4. Escopo
- **MVP (dentro):**
  - Captura global por hooks, com instalador e desinstalador e backup do `settings.json`.
  - Ingestão, persistência e mascaramento de segredos.
  - Visão "prédio" com todas as sessões e escritório isométrico por sessão: 33 personagens únicos, andar, entregar relatório, balões, estados, sons, dia e noite.
  - Painel do agente.
  - Replay com linha do tempo.
  - Métricas: tempo, tokens, ações, erros e gargalos.
  - Controle de sessões externas: mensagem, pausa, retomada e parada.
  - Sessões hospedadas pelo app: novo projeto, chat, questionário, aprovação de plano, cartões de permissão, interrupção e escolha de autenticação e permissão.
  - Notificações do Windows.
  - Identidade visual do app.
  - Instalador `.exe`.
- **Fora do MVP:** macOS/Linux; assinatura de código; atualização automática; acesso pelo celular ou pela rede; multiusuário; "modo demo" como recurso de produto (existe só o gerador de eventos sintéticos para desenvolvimento e testes).
- **Futuro (backlog):** responder `AskUserQuestion` de sessões externas pelo app, se o spike O0-BE-01 mostrar um caminho seguro; exportar o replay como vídeo/GIF; temas de escritório; editor visual de agentes; integração com o Agent SDK para rodar o time em segundo plano.

## 5. Requisitos funcionais
| ID | Requisito | Prioridade | Área |
|---|---|---|---|
| RF-01 | Instalar/desinstalar os hooks do Escritório em `~/.claude/settings.json`, com backup com data, merge sem apagar hooks existentes e verificação | Must | backend |
| RF-02 | Capturar `SessionStart`, `SessionEnd`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `PostToolUseFailure`, `SubagentStart`, `SubagentStop`, `Notification`, `Stop`, `PermissionRequest`, `PreCompact`/`PostCompact` de qualquer sessão, com o app aberto ou fechado | Must | backend |
| RF-03 | Normalizar eventos (sessão, agente, tipo, ferramenta, alvo, duração, resultado) e mapear o `agent_type` para a hierarquia do time (sub → lead → techlead). Agente fora do time aparece como "visitante" | Must | backend |
| RF-04 | Mascarar segredos (chaves, tokens, senhas, `.env`, headers de auth) antes de gravar ou exibir | Must | backend + seguranca |
| RF-05 | Persistir tudo por projeto/sessão, sem limite de retenção, com apagar histórico por projeto (com confirmação) | Must | dados |
| RF-06 | Visão "prédio": todas as sessões (ativas e recentes) com projeto, status, agentes ativos e alerta de "precisa de você" | Must | frontend |
| RF-07 | Escritório isométrico por sessão: sala do TechLead, 8 ilhas de 4 mesas por área, porta, móveis e decoração | Must | frontend + design |
| RF-08 | 33 personagens únicos (cor da área, cabelo, pele, acessório, crachá com nome) | Must | design + frontend |
| RF-09 | Comportamentos: chegar pela porta e andar até a mesa (pathfinding), digitar, ler, pensar, delegar, entregar o relatório andando até quem chamou, ficar ocioso, erro, pausado, parado | Must | frontend |
| RF-10 | Balão com a ação atual em PT-BR derivada da ferramenta e do alvo ("Editando apps/web/page.tsx", "Rodando testes", "Delegando ao frontend-ui") | Must | frontend + core |
| RF-11 | Quadro na parede: onda atual e tarefas, lidos do `docs/techlead/status.md` da sessão, quando existir | Should | backend + frontend |
| RF-12 | Painel do agente: estado, tarefa (descrição e prompt do Agent call = briefing), linha do tempo de ferramentas, arquivos tocados, relatório final (`last_assistant_message`/arquivo em `docs/techlead/relatorios/`), métricas do agente | Must | frontend |
| RF-13 | Replay de qualquer execução: play/pausa, 0,5x–16x, linha do tempo com marcadores (spawn, entrega, erro), pular para o evento | Must | frontend + dados |
| RF-14 | Métricas: duração por tarefa/onda/agente, tokens por agente/lead/projeto (quando disponíveis), contagem de ações e erros, gargalos (mais lentos, mais correções, onde travou) | Must | dados + frontend |
| RF-15 | Mandar mensagem a um agente (sessão externa ou hospedada), entregue no próximo passo de ferramenta dele, com status "na fila / entregue" | Must | backend + frontend |
| RF-16 | Pausar/retomar um agente (segura o próximo passo) e parar (nega os próximos passos com motivo e/ou interrompe a sessão hospedada), com confirmação para parar | Must | backend + frontend |
| RF-17 | Novo projeto pelo app: escolher a pasta, o acesso (login do Claude Code ou chave da API) e o modo de permissão; iniciar o `/techlead` com a descrição | Must | backend + frontend |
| RF-18 | Console da sessão hospedada: chat com o TechLead, perguntas do `AskUserQuestion` como formulário, aprovação de plano, cartões de permissão (aprovar/negar/aprovar para a sessão) | Must | backend + frontend |
| RF-19 | Notificações do Windows: TechLead precisa de você, onda concluída, erro/bloqueio, projeto entregue. O clique abre a sessão | Must | backend + frontend |
| RF-20 | Sons (teclado, entrega, erro, notificação) com mudo e volume; dia/noite pelo horário local | Should | frontend |
| RF-21 | Trilha das ações do usuário pelo app (mensagens, pausas, paradas, aprovações), visível no painel da sessão | Should | dados + backend |
| RF-22 | Lista acessível (texto) espelhando a cena: quem está ativo e fazendo o quê, para leitor de tela e teclado | Must | frontend |
| RF-23 | Gerador de eventos sintéticos e fixtures de execuções reais anonimizadas para desenvolvimento e E2E | Must | backend + qa |

## 6. Requisitos não funcionais (com números)
| ID | Categoria | Requisito | Como verificar |
|---|---|---|---|
| RNF-01 | Overhead nos agentes | Hook de observação assíncrono: 0 ms de bloqueio. Hook de controle síncrono: p95 ≤ 20 ms com o app aberto e ≤ 10 ms (falha rápida, não bloqueante) com o app fechado | Bench em `tests/perf/hooks` |
| RNF-02 | Latência | Evento → tela: p95 ≤ 1 s, p99 ≤ 2 s | Teste de integração com relógio |
| RNF-03 | Integridade | 0 eventos perdidos ou duplicados com app aberto, fechado, reiniciado no meio e com 5 sessões simultâneas | Teste de carga de ingestão (idempotência por `event_id`) |
| RNF-04 | Renderização | ≥ 55 fps p50 / ≥ 45 fps p5 com 33 agentes animados em 1080p; ≤ 16 ms por frame no p95 | Perf trace Playwright/Electron |
| RNF-05 | Replay | Abrir uma execução de 20 mil eventos em ≤ 2 s; seek ≤ 200 ms | Bench |
| RNF-06 | Recursos | App ocioso ≤ 400 MB RAM e ≤ 3 % CPU; cold start ≤ 3 s até o "prédio" | Medição no build empacotado |
| RNF-07 | Banco | Ingestão sustentada ≥ 500 eventos/s; consulta de métricas de um projeto ≤ 300 ms com 1 milhão de eventos | Bench `packages/db` |
| RNF-08 | Segurança | Electron hardening completo (contextIsolation, sandbox, sem nodeIntegration, CSP estrita, IPC com allowlist e validação zod); servidor de hooks só em 127.0.0.1 com token; zero achados CRITICA/ALTA | Gate de segurança |
| RNF-09 | Privacidade | Mascaramento com recall ≥ 99 % no corpus de teste de segredos (formatos AWS, GitHub, Anthropic, OpenAI, Stripe, JWT, chaves privadas, `.env`) | Teste de mascaramento |
| RNF-10 | Acessibilidade | Painéis e formulários WCAG 2.2 AA; cena com alternativa em texto (RF-22); navegação completa por teclado | axe + revisão manual |
| RNF-11 | Robustez | Hook nunca derruba nem trava a sessão do Claude Code: erro no hook → evento perdido no máximo, sessão segue (exceto pausa intencional) | Testes de falha (app morto, disco cheio, JSON inválido) |
| RNF-12 | Custo | R$ 0 de infraestrutura. Uso do plano/API só pelas sessões que o usuário inicia | — |

## 7. Arquitetura
```mermaid
flowchart LR
  subgraph CC[Sessões do Claude Code - app Claude, terminal]
    S1[Sessão externa] -->|hook async command| SP[(Spool JSONL\n%LOCALAPPDATA%/Escritorio/spool)]
    S1 -->|hook http síncrono\nPreToolUse, PostToolUse, PermissionRequest| CTRL
  end
  subgraph APP[Escritório - Electron]
    subgraph MAIN[Processo principal - Node]
      ING[Ingestor\ntail do spool + idempotência] --> RED[Mascaramento]
      RED --> DB[(SQLite WAL\npackages/db)]
      CTRL[Servidor de controle\n127.0.0.1 + token] --> MB[Mailbox / pausa / parada]
      HOST[Host de sessões\nClaude Agent SDK\nutilityProcess] --> ING2[Eventos do SDK] --> RED
      TX[Leitor de transcripts\ntokens e status.md] --> DB
      NOTIF[Notificações Windows]
    end
    PRE[Preload\nAPI tipada contextBridge]
    subgraph UI[Renderer - Next.js export estático]
      BLD[Prédio] --> OFF[Escritório isométrico\nPixiJS + office-engine]
      OFF --> PANEL[Painel do agente]
      RPL[Replay] --> OFF
      MET[Métricas]
      CON[Console da sessão hospedada]
    end
    DB --> MAIN
    MAIN <-->|IPC validado zod| PRE <--> UI
  end
  HOST -->|SDK| CLAUDE[Claude: login do Claude Code ou API key]
```
- **Componentes:**
  - Hooks: `packages/hooks`. Observação por um script `command` assíncrono que grava no spool. Controle por um hook `http` síncrono com timeout curto e falha não bloqueante.
  - Ingestor: tail dos arquivos do spool com checkpoint por arquivo/offset; idempotente por `event_id`.
  - Mascaramento: `packages/core/redact`, aplicado antes de gravar e antes de exibir.
  - Banco: SQLite WAL via `packages/db`.
  - Servidor de controle: `node:http` só para hooks, em `127.0.0.1:<porta>` com token em header.
  - Host de sessões: Agent SDK em `utilityProcess`, com streaming input, `canUseTool`, `interrupt`.
  - Leitor de transcripts: tokens por mensagem e `parent_agent_id`.
  - Renderer: Next.js App Router em export estático, carregado por protocolo `app://`; PixiJS para a cena.
- **Fluxo principal:** hook → spool → ingestor → mascaramento → SQLite → notificação de mudança → IPC → reducer `office-state` (packages/core) → cena e painéis. O replay usa o **mesmo reducer**, alimentado do banco com relógio controlado.
- **Controle (sessão externa):**
  - O app grava a ação na mailbox.
  - No próximo `PreToolUse`/`PostToolUse` do agente alvo (`agent_id`), o hook http consulta o app, que responde com `additionalContext` (mensagem), segura a resposta (pausa) ou `permissionDecision: deny` com motivo (parada).
  - Com o app fechado, a conexão falha em menos de 10 ms e a sessão segue normal.
- **Controle (sessão hospedada):** direto pelo SDK. Mensagem via `streamInput`; parar via `interrupt()`/abort; perguntas e permissões via `canUseTool` → cartões no app.
- **Integrações externas:** só o Claude (via SDK). Nenhum serviço de rede além disso.

## 8. Stack e decisões
| Camada | Escolha | ADR |
|---|---|---|
| Repositório | Monorepo pnpm + Turborepo | ADR-001 |
| Desktop | Electron (main + preload + utilityProcess), electron-builder NSIS | ADR-002 |
| Captura | Hooks híbridos: `command` async → spool; `http` síncrono → controle | ADR-003 |
| Sessões hospedadas | `@anthropic-ai/claude-agent-sdk`, autenticação dupla (login do Claude Code ou chave em `safeStorage`) | ADR-004 |
| Persistência | SQLite (better-sqlite3, WAL) + Drizzle ORM e migrations | ADR-005 |
| UI e cena | Next.js App Router (export estático) + Tailwind + shadcn/ui; PixiJS para a cena isométrica 2:1; sprites gerados do kit de pixels do design | ADR-006 |
| Runtime de backend | Node/TypeScript no processo principal (sem NestJS: não há API de rede pública); contratos zod em `packages/contracts` | ADR-007 |
| Controle de agentes | Mailbox, pausa e parada via hooks; SDK para hospedadas; semântica e limites documentados | ADR-008 |
| Testes | Vitest, Playwright for Electron, bench próprio (tinybench) | — |

Versões: cada lead verifica a versão estável atual no momento de instalar (PADROES-TECNICOS: nunca fixar de memória).

## 9. Estrutura do repositório e ownership
```
escritorio/
├─ apps/
│  ├─ desktop/            # Electron: main, preload, session-host (utilityProcess)
│  └─ web/                # Next.js renderer (export estático)
├─ packages/
│  ├─ contracts/          # zod: eventos normalizados, IPC, catálogo dos 33 agentes
│  ├─ core/               # domínio puro: reducer office-state, mapeamento ferramenta→ação PT-BR, redact, métricas puras
│  ├─ hooks/              # scripts de hook + instalador/desinstalador do settings.json
│  ├─ db/                 # schema Drizzle, migrations, repositórios, consultas de métricas
│  ├─ office-engine/      # motor isométrico PixiJS: grid, pathfinding, sprites, animações, iluminação
│  ├─ design-tokens/      # tokens DTCG dark aconchegante
│  ├─ brand-assets/       # logo, ícone do app, kit de pixel art (dados), sons-spec
│  └─ config/             # tsconfig, eslint, prettier compartilhados
├─ tests/ e2e/ perf/ fixtures/
└─ docs/ techlead/ design/ dados/ contratos/ seguranca/ qa/ infra/
```
| Caminho | Dono | Ajuste em relação ao PROTOCOLO §12 |
|---|---|---|
| `apps/desktop/src/main/**`, `apps/desktop/src/preload/**`, `apps/desktop/src/session-host/**` | lead-backend | Novo: o backend deste projeto é o runtime Node do Electron |
| `apps/desktop/electron-builder.*`, `apps/desktop/build/**`, `apps/desktop/package.json` (scripts de build) | lead-infra | Novo |
| `packages/contracts/**`, `packages/core/**`, `packages/hooks/**` | lead-backend | Novo |
| `packages/office-engine/**` | lead-frontend | Novo |
| `apps/web/**` | lead-frontend | Igual |
| `packages/db/**`, `docs/dados/**` | lead-dados | Igual |
| `packages/design-tokens/**`, `packages/brand-assets/**`, `docs/design/**` | lead-design | Igual |
| `tests/e2e/**`, `tests/perf/**`, `docs/qa/**` | lead-qa | `tests/perf` no lugar de `tests/load` |
| `tests/fixtures/**` | lead-backend (gerador) + lead-qa (cenários) | Novo; qa adiciona arquivos e não altera os do backend |
| Raiz (`package.json`, `pnpm-workspace.yaml`, `turbo.json`), `packages/config/**`, `docs/infra/**`, scripts `verify` | lead-infra | Igual |

## 10. Contratos entre áreas
| Contrato | Produtor | Consumidores | Onda |
|---|---|---|---|
| `docs/contratos/eventos.md` + `packages/contracts/src/events.ts` (eventos normalizados) | lead-backend | dados, frontend, qa, seguranca | 0 |
| `packages/contracts/src/ipc.ts` + `docs/contratos/ipc.md` (API do preload) | lead-backend | frontend, qa | 0 |
| `packages/contracts/src/agents.ts` (catálogo: 33 agentes, área, lead, papel) | lead-backend | frontend, design, dados | 0 |
| `docs/design/brand-guide.md`, tokens, ícone/logo | lead-design | frontend, infra (ícone do instalador) | 0 |
| `docs/design/pixel-art.md` + `packages/brand-assets/pixel/**` (kit de personagens, móveis, tiles, animações como dados) | lead-design | frontend | 0 |
| `docs/design/ux/*.md` (telas, estados, fluxos, microcopy PT-BR) e `docs/design/sons.md` | lead-design | frontend, qa | 0 |
| `docs/seguranca/threat-model.md` (requisitos por área) | lead-seguranca | todos | 0 |
| `docs/techlead/spike-o0-be-01.md` (resultado do spike) | lead-backend | techlead, todos | 0 |
| `docs/dados/modelo.md`, `docs/dados/metricas.md` + API de repositório de `packages/db` | lead-dados | backend, frontend | 1 |
| `docs/infra/env.md`, `docs/infra/runbook.md`, scripts `pnpm dev`/`verify`/`dist` | lead-infra | todos | 0 / 4 |

## 11. Estratégia de escala
- **Carga estimada:**
  - Uma execução média do `/techlead` gera 2 mil a 20 mil eventos.
  - Com 5 sessões simultâneas, o pico fica em cerca de 200 eventos/s (burst de agentes em paralelo).
  - O alvo de capacidade é de 500 eventos/s sustentados.
  - Em 12 meses, até ~5 milhões de eventos (≈ 2–5 GB de SQLite).
- **Cache:** estado vivo das sessões ativas em memória no main (reducer), snapshot a cada N eventos para o replay rápido (seek por snapshot + delta).
- **Autoscaling:** não se aplica (app local). Equivalente: ingestão em lotes (batch insert em transação), back-pressure do tail e renderização com culling/LOD (agentes fora da tela não animam).
- **Banco:** WAL, `synchronous=NORMAL`, índices por `(session_id, ts)`, `(project_id, ts)`, `(agent_id)`; payload grande em tabela separada (comprimido); sem retenção (decisão do usuário), com "apagar projeto" e `VACUUM` agendado; agregados de métricas materializados por sessão ao fim.
- **Custo:** R$ 0 de infraestrutura.

## 12. Segurança e LGPD
- **Dados tratados:** conteúdo das sessões do próprio usuário (código, comandos, textos). Dados pessoais de terceiros só se estiverem no código dele. Tudo fica local, para uso próprio. A LGPD praticamente não se aplica, mas mantemos minimização e mascaramento de segredos.
- **Autenticação e autorização:**
  - O app é monousuário local.
  - O servidor de controle aceita só `127.0.0.1`, exige um token aleatório por instalação (gravado no `settings.json` junto do hook e no `safeStorage`) e valida o `Origin`.
  - A chave da API fica no `safeStorage` do Electron.
- **Principais ameaças:** threat model completo em O0-SE-01.
  - (1) Outro processo ou site local enviando comandos ao servidor de controle (token + bind local + sem CORS).
  - (2) Injeção de prompt pela mensagem ao agente (texto do usuário é rotulado como mensagem do usuário via app, sem elevar permissões).
  - (3) XSS no renderer a partir de conteúdo de ferramentas (React sem `dangerouslySetInnerHTML`, CSP estrita, sanitização no Markdown).
  - (4) Escalonamento via IPC (allowlist + zod).
  - (5) Corromper o `settings.json` do usuário (merge atômico + backup + verificação + desinstalação limpa).
  - (6) Vazamento de segredos no banco (mascaramento antes de gravar).
  - (7) Hook travando sessões (timeouts curtos, falha não bloqueante).
  - (8) Supply chain npm (lockfile, auditoria, versões fixadas).

## 13. Estratégia de qualidade
- **Níveis de teste:**
  - unit (core, contracts, redact, reducer, pathfinding, métricas);
  - integração (hooks → spool → ingestor → db; servidor de controle; host de sessões com SDK mockado);
  - contrato (IPC zod nos dois lados);
  - E2E Playwright for Electron com fixtures;
  - regressão visual da cena (snapshots determinísticos com relógio fixo);
  - a11y (axe nos painéis);
  - perf (fps, ingestão, hooks, replay).
- **Fluxos críticos com E2E:** (1) evento externo → personagem chega e mostra balão; (2) mensagem a agente externo entregue; (3) pausar/retomar/parar; (4) novo projeto hospedado → pergunta respondida no app → permissão aprovada; (5) replay com seek; (6) métricas de uma fixture batem com o esperado; (7) instalar/desinstalar hooks preserva o `settings.json`.
- **Gates:** zero CRITICA/ALTA de QA e segurança; RNF-01, 03, 04, 08, 09 e 11 verificados; `pnpm verify` verde.

## 14. Ondas de execução
| Onda | Objetivo | Tarefas | Leads | Depende de |
|---|---|---|---|---|
| 0 | Fundação, contratos e viabilidade | O0-IN-01 · O0-DS-01 · O0-SE-01 · O0-BE-01 | infra · design · seguranca · backend | — |
| 1 | Núcleo: dados, motor e UI com fixtures | O1-DA-01 · O1-FE-01 · O1-BE-02 | dados · frontend · backend | O0 |
| 2 | Runtime vivo e integração | O2-BE-03 · O2-FE-02 | backend · frontend | O1 |
| 3 | Gates de qualidade | O3-QA-01 · O3-SE-02 → correções → reverificação | qa · seguranca (+ donos) | O2 |
| 4 | Empacotamento, instalação e validação real | O4-IN-02 · O4-QA-02 | infra · qa | O3 |

Paralelismo sem conflito de arquivos: em cada onda os escopos são disjuntos (ver tarefas).

## 15. Tarefas detalhadas

### O0-IN-01: Fundação do monorepo e casca Electron + Next
- Lead: lead-infra | Tipo: IMPLEMENTACAO
- **Objetivo:** repositório pronto para todos trabalharem em paralelo.
- **Entregáveis:**
  - `git init` com `.gitignore`.
  - pnpm workspace + Turborepo.
  - `packages/config` (tsconfig strict, eslint, prettier).
  - Esqueleto de `apps/web`: Next.js App Router com `output: 'export'`, Tailwind e shadcn inicializados e uma página placeholder.
  - Esqueleto de `apps/desktop`: Electron com main/preload mínimos, abrindo o renderer em dev (`next dev`) e em prod (protocolo `app://` servindo o export).
  - Pastas vazias com `package.json` para `packages/{contracts,core,hooks,db,office-engine,design-tokens,brand-assets}`, sem implementar nada nelas.
  - Scripts raiz `pnpm dev`, `lint`, `typecheck`, `test`, `build`, `verify`.
  - `docs/infra/env.md` e `docs/infra/runbook.md` (dev local).
- **Critérios de aceite:**
  - [ ] `pnpm install && pnpm verify` verde.
  - [ ] `pnpm dev` abre a janela Electron com a página placeholder.
  - [ ] Electron com contextIsolation, sandbox e nodeIntegration=false desde o esqueleto.
  - [ ] Versões estáveis atuais verificadas e registradas no relatório.
  - [ ] Commit local "chore: fundação do monorepo".
- **Escopo de arquivos:** raiz, `packages/config/**`, `apps/web/**` (só o esqueleto), `apps/desktop/**` (só o esqueleto), `package.json` vazios dos demais pacotes, `docs/infra/**`.
- **Depende de:** —

### O0-DS-01: Identidade, tokens, UX e kit de pixel art
- Lead: lead-design | Tipo: IMPLEMENTACAO
- **Objetivo:** dar ao app uma identidade própria e entregar tudo de que o frontend precisa para desenhar.
- **Entregáveis:**
  - **Marca:** nome final do app (com 3 alternativas e justificativa), logo SVG, ícone do app (ICO/PNG multi-tamanho), `brand-guide.md`.
  - **Tokens DTCG:** dark aconchegante em tons quentes, com as 8 cores de área + techlead, estados (trabalhando, ocioso, erro, pausado, parado, precisa de você), build para CSS/Tailwind.
  - **UX:** specs de todas as telas e estados: prédio, escritório, painel do agente, replay, métricas, console da sessão hospedada (chat, pergunta, aprovação, permissão), novo projeto, configurações (hooks, acesso, sons), notificações, vazios, erros e carregamento; microcopy PT-BR; dicionário ferramenta→frase do balão.
  - **`docs/design/pixel-art.md` + `packages/brand-assets/pixel/**`:**
    - grid isométrico 2:1, paleta e luz dia/noite;
    - kit de personagens em camadas como dados (corpo, pele, cabelo, roupa na cor da área, acessório), com 4 direções × animações (parado, andar, sentar, digitar, ler, pensar, entregar, comemorar, erro, dormir);
    - receita determinística dos 33 personagens únicos a partir do nome do agente;
    - tiles de chão e parede, móveis (mesa, CRT, cadeira, estante, abajur, planta, quadro, porta, sala do TechLead);
    - balões e ícones de estado;
    - folha de preview PNG.
  - **`docs/design/sons.md`:** spec de cada som para síntese procedural (WebAudio), com duração e envelope.
- **Critérios de aceite:**
  - [ ] Personagens distinguíveis em 100 % dos pares (revisão em folha de preview).
  - [ ] Contraste AA dos tokens.
  - [ ] Kit em formato documentado e validado por schema.
  - [ ] Nenhum asset de terceiros.
  - [ ] Todas as telas com todos os estados.
- **Escopo de arquivos:** `packages/design-tokens/**`, `packages/brand-assets/**`, `docs/design/**`.
- **Depende de:** catálogo de agentes (os nomes estão no protocolo do time; é a mesma lista que O0-BE-01 publica).

### O0-SE-01: Threat model e requisitos de segurança
- Lead: lead-seguranca | Tipo: ESPECIFICACAO
- **Objetivo:** os requisitos de segurança por área que guiam as ondas 1 e 2.
- **Entregáveis:** `docs/seguranca/threat-model.md`, em STRIDE, cobrindo:
  - hooks globais (execução em toda sessão, travamento, corrupção do `settings.json`);
  - servidor de controle local;
  - IPC e Electron hardening;
  - renderer com conteúdo não confiável;
  - mascaramento (corpus de teste de segredos em `docs/seguranca/corpus-segredos.md`, sintético);
  - SDK e chave da API;
  - injeção de prompt via mensagens;
  - instalador e supply chain.
  
  Inclui os requisitos numerados `SR-NN` por área e os critérios do gate da O3.
- **Critérios de aceite:**
  - [ ] Cada ameaça com mitigação, dono e teste de verificação.
  - [ ] Corpus de segredos com ≥ 40 casos positivos e ≥ 20 negativos.
- **Escopo de arquivos:** `docs/seguranca/**`.
- **Depende de:** —

### O0-BE-01: Spike de viabilidade + contratos
- Lead: lead-backend | Tipo: IMPLEMENTACAO (spike + contrato)
- **Objetivo:** provar com evidência os pontos de maior risco e publicar os contratos.
- **Entregáveis:**
  - **Spike** (`docs/techlead/spike-o0-be-01.md` + scripts descartáveis em `tests/fixtures/spike/`), com evidência real na versão instalada do Claude Code para cada item:
    - (a) payloads reais de cada hook, inclusive dentro de subagentes aninhados (`agent_id`, `agent_type`) e se dá para relacionar um subagente ao lead pai;
    - (b) hook `command` async e `http` síncrono funcionando no Windows (latência, falha com o app fechado);
    - (c) `additionalContext` em `PreToolUse`/`PostToolUse` chegando ao agente alvo;
    - (d) segurar um `PreToolUse` como pausa (e o limite de timeout);
    - (e) `permissionDecision: deny` como parada;
    - (f) Agent SDK no Windows com o login do Claude Code (sem API key) e com API key;
    - (g) `AskUserQuestion` e permissões numa sessão do SDK via `canUseTool` (como responder);
    - (h) tokens por mensagem e `parent_agent_id` nos transcripts;
    - (i) `PermissionRequest` em sessão externa.
  - **Contratos:**
    - `packages/contracts`: eventos normalizados (zod), API IPC (zod) e catálogo dos 33 agentes (nome, área, lead, papel);
    - `docs/contratos/eventos.md` e `docs/contratos/ipc.md`;
    - gerador de eventos sintéticos e 3 fixtures (landing pequena, produto médio, execução com erro e correção) em `tests/fixtures/`.
- **Critérios de aceite:**
  - [ ] Cada item do spike com status (funciona / funciona com limite / não funciona), evidência (saída real) e impacto no plano.
  - [ ] Contratos com testes.
  - [ ] Fixtures válidas pelo schema.
- **Escopo de arquivos:** `packages/contracts/**`, `tests/fixtures/**`, `docs/contratos/**`, `docs/techlead/spike-o0-be-01.md`. Hooks de teste só num `settings` temporário de sandbox, **nunca** no `~/.claude/settings.json` real durante o spike.
- **Depende de:** —
- **Observação:** se algum item crítico (c, d, f, g) não funcionar, o techlead revisa o plano com o usuário antes da O1.

### O1-DA-01: Banco, ingestão e métricas
- Lead: lead-dados | Tipo: IMPLEMENTACAO
- **Objetivo:** persistência confiável e consultas rápidas.
- **Entregáveis:**
  - `docs/dados/modelo.md` (ERD: projeto, sessão, agente da sessão, evento, payload, tarefa/onda, mensagem/ação do usuário, snapshot, agregados).
  - `packages/db`:
    - schema Drizzle, migrations, repositórios tipados (ingestão em lote idempotente por `event_id`, consultas de sessão/agente/linha do tempo, snapshots para o replay, apagar projeto);
    - métricas em `docs/dados/metricas.md`: definição única de cada métrica (durações, tokens, ações, erros, gargalos, correções por tarefa);
    - consultas;
    - benchmark.
- **Critérios de aceite:**
  - [ ] RNF-05 e RNF-07 medidos.
  - [ ] Idempotência testada.
  - [ ] Migrations reversíveis.
  - [ ] Métricas batem com os valores esperados das fixtures.
- **Escopo de arquivos:** `packages/db/**`, `docs/dados/**`.
- **Depende de:** O0-BE-01 (contratos, fixtures).

### O1-FE-01: Motor isométrico e todas as telas com fixtures
- Lead: lead-frontend | Tipo: IMPLEMENTACAO
- **Objetivo:** o app inteiro funcionando visualmente com dados de fixture.
- **Entregáveis:**
  - `packages/office-engine`:
    - grid isométrico, câmera (zoom e pan), sprites compostos a partir do kit do design (cache de texturas), pathfinding (A*) da porta às mesas e entre mesas;
    - máquina de animação, balões, iluminação dia/noite, culling;
    - modo determinístico para testes visuais;
    - sons procedurais.
  - `apps/web`:
    - prédio, escritório, painel do agente, replay (linha do tempo), métricas (gráficos), console da sessão (chat, formulário de pergunta, aprovação, cartões de permissão), novo projeto, configurações e lista acessível (RF-22);
    - tudo alimentado por um adaptador de fixtures que implementa a interface IPC do contrato.
  - O reducer de estado vem de `packages/core`, que é do backend (ver O1-BE-02). Até ele ficar pronto, o frontend usa a versão que o backend publica nesta onda. Se atrasar, escala ao techlead e não reimplementa.
- **Critérios de aceite:**
  - [ ] As 3 fixtures tocam do início ao fim com todos os comportamentos de RF-07 a RF-14.
  - [ ] RNF-04 medido.
  - [ ] Telas conforme UX em todos os estados.
  - [ ] axe sem violações nos painéis.
  - [ ] Nenhum dado real ou SDK nesta onda.
- **Escopo de arquivos:** `packages/office-engine/**`, `apps/web/**`.
- **Depende de:** O0-DS-01, O0-BE-01.

### O1-BE-02: Núcleo de domínio e hooks
- Lead: lead-backend | Tipo: IMPLEMENTACAO
- **Objetivo:** a lógica pura e a captura prontas e testadas.
- **Entregáveis:**
  - `packages/core`:
    - reducer `office-state` (eventos → estado de cada agente/sessão: posição lógica, ação, balão, pai, status, contadores);
    - mapeamento ferramenta+alvo → frase PT-BR (dicionário do design);
    - `redact` com corpus de segurança;
    - funções puras de métricas compartilhadas.
  - `packages/hooks`:
    - script de observação (async, Node puro, grava no spool com fsync e rotação);
    - configuração do hook http de controle;
    - instalador/desinstalador com merge atômico, backup com data, verificação e dry-run.
    
    O instalador ainda **não** roda no `settings.json` real: só em testes com arquivo temporário.
- **Critérios de aceite:**
  - [ ] Reducer com cobertura ≥ 90 % e testes por tipo de evento.
  - [ ] Recall do `redact` ≥ 99 % no corpus.
  - [ ] Instalador preserva 100 % dos hooks existentes em 10 cenários de `settings.json`.
  - [ ] Hook de observação ≤ 50 ms de execução e nunca falha a sessão (testes de falha).
- **Escopo de arquivos:** `packages/core/**`, `packages/hooks/**`.
- **Depende de:** O0-BE-01, O0-SE-01.

### O2-BE-03: Runtime do Electron (ingestor, controle, host de sessões, notificações)
- Lead: lead-backend | Tipo: IMPLEMENTACAO
- **Objetivo:** dados reais e controle de verdade.
- **Entregáveis:**
  - `apps/desktop/src/main`:
    - ingestor (tail do spool com checkpoint, lote, `redact`, `packages/db`);
    - servidor de controle (127.0.0.1, token, mailbox, pausa com timeout e aviso, parada);
    - leitor de transcripts (tokens, `parent_agent_id`, `status.md`/relatórios da pasta da sessão);
    - notificações do Windows;
    - handlers IPC validados;
    - tela de configuração dos hooks (instalar/desinstalar/verificar);
    - armazenamento da chave da API no `safeStorage`.
  - `apps/desktop/src/session-host`: host do Agent SDK em `utilityProcess` (novo projeto com pasta, acesso e modo de permissão; streaming input; `canUseTool` → perguntas e permissões; `interrupt`; eventos do SDK → mesmo pipeline).
  - `apps/desktop/src/preload`: API tipada.
- **Critérios de aceite:**
  - [ ] RNF-01, 02, 03 e 11 medidos.
  - [ ] Os itens do spike reproduzidos no app.
  - [ ] Sessão hospedada com pergunta e permissão respondidas por IPC num teste de integração.
  - [ ] SR-NN da área atendidos.
- **Escopo de arquivos:** `apps/desktop/src/**`.
- **Depende de:** O1-DA-01, O1-BE-02.

### O2-FE-02: Integração da UI com o runtime
- Lead: lead-frontend | Tipo: IMPLEMENTACAO
- **Objetivo:** trocar o adaptador de fixtures pelo IPC real, mantendo o de fixtures para testes.
- **Entregáveis:**
  - Adaptador IPC real.
  - Estados de conexão.
  - Fluxos completos de mensagem, pausa e parada (com confirmação), novo projeto, console hospedado e notificações (clique abre a sessão).
  - Configurações de hooks, acesso e sons ligadas ao runtime.
- **Critérios de aceite:**
  - [ ] Fluxos críticos 1–6 funcionando manualmente com o runtime real.
  - [ ] Nenhum acesso a Node no renderer.
  - [ ] CSP sem `unsafe-eval` em produção.
- **Escopo de arquivos:** `apps/web/**`, `packages/office-engine/**`.
- **Depende de:** O1-FE-01, contrato IPC. Roda em paralelo com O2-BE-03 (escopos disjuntos). A integração final é verificada pelo techlead.

### O3-QA-01 e O3-SE-02: Gates
- lead-qa | REVISAO + IMPLEMENTACAO de testes:
  - `docs/qa/estrategia.md`;
  - E2E dos 7 fluxos críticos (Playwright for Electron com fixtures e sessão de teste);
  - regressão visual;
  - axe;
  - perf (RNF-01, 03, 04, 05, 06, 07);
  - relatório de achados.
  
  Escopo: `tests/e2e/**`, `tests/perf/**`, `tests/fixtures/qa/**`, `docs/qa/**`.
- lead-seguranca | REVISAO:
  - auditoria contra o threat model: SAST, segredos, deps, Electron, IPC, servidor de controle, instalador de hooks, `redact`, CSP;
  - relatório com SEC-NNN.
  
  Escopo: `docs/seguranca/**`.
- Depois: CORRECAO por lead dono → reverificação (até 3 ciclos).

### O4-IN-02: Empacotamento e instalação
- Lead: lead-infra | Tipo: IMPLEMENTACAO
- **Entregáveis:**
  - electron-builder NSIS (instalador `.exe` com ícone da marca, atalho, desinstalador que oferece remover os hooks);
  - build reproduzível;
  - `pnpm dist`;
  - `docs/infra/runbook.md` final (instalar, atualizar, desinstalar, onde ficam os dados, como recuperar o backup do `settings.json`).
- **Critérios de aceite:**
  - [ ] Instalador gerado e instalado na máquina.
  - [ ] Cold start ≤ 3 s.
  - [ ] Desinstalar não deixa hook órfão.
- **Escopo de arquivos:** `apps/desktop/electron-builder.*`, `apps/desktop/build/**`, `docs/infra/**`, raiz.
- **Depende de:** O3.

### O4-QA-02: Validação real
- Lead: lead-qa | Tipo: REVISAO
- **Objetivo:** validar com o app instalado e os hooks globais instalados (autorizado no questionário).
- **Roteiro:**
  - Rodar uma sessão real curta do `/techlead` (projeto de teste mínimo), confirmar M1–M6 e registrar evidências (vídeo/prints e números).
  - Rodar uma sessão hospedada pelo app do início ao fim.
- **Escopo:** `docs/qa/**`, `tests/**`.

## 16. Leads não envolvidos
| Lead | Motivo |
|---|---|
| lead-mobile | Sem app mobile (o usuário escolheu só esta máquina) |

## 17. Riscos e mitigação
| Risco | Prob. | Impacto | Mitigação | Dono |
|---|---|---|---|---|
| Agent SDK não aceitar o login do Claude Code no Windows | Média | Alto | Spike (f). Plano B: apontar `pathToClaudeCodeExecutable` para o `claude` instalado. Plano C: só API key nas sessões hospedadas, com as sessões externas continuando a cobrir o uso no plano | backend |
| Hooks não informarem o lead pai de um subagente | Média | Médio | O catálogo do time resolve pela hierarquia fixa (sub → lead). `parent_agent_id` do transcript como fonte secundária | backend |
| Pausa limitada pelo timeout do hook | Alta | Baixo | Timeout configurável e alto no hook de controle. Ao estourar, o app avisa e oferece "parar" | backend |
| `AskUserQuestion` de sessão externa não respondível pelo app | Alta | Baixo | Já é premissa (P5): só mostra e notifica. Hospedadas respondem | backend |
| 33 agentes animados pesarem na GPU integrada | Média | Médio | PixiJS em WebGL, atlas de texturas, culling, LOD, animação a 12 fps por sprite | frontend |
| Hook global quebrar sessões do usuário | Baixa | Alto | Async + http não bloqueante, testes de falha, botão "desinstalar hooks" e backup | backend + seguranca |
| Formato interno dos transcripts mudar | Média | Médio | Leitor tolerante com testes de contrato. Métricas mostram "indisponível" sem quebrar | backend |
| Escopo grande para "velocidade" | Média | Médio | Ondas paralelas e escopo Must/Should explícito. Should cai primeiro se houver aperto | techlead |

## 18. Autorizações do usuário
- Commits locais: **sim**, um por onda.
- Instalar pacotes npm do projeto: **sim**.
- Instalar os hooks globais no `~/.claude/settings.json` (com backup): **sim**, na O4 após os gates. No spike, só em sandbox.
- Push: **sim**, em `git@github.com:igorcardos0/agent-desk.git` (branch `main`), autorizado pelo usuário em 2026-10-27. A raiz do Git é `Desktop\AGENTES` (o time de agentes na raiz e este app em `escritorio/`), com com commits locais separados por área/entrega. **O push fica para o fim do projeto**, junto com a correção do autor dos 5 commits antigos para `igorcardos0` (pedido do usuário). PR: não se aplica (commit direto na `main`).
- Deploy: não se aplica.
- Gastos: sessões hospedadas de teste usam o plano do usuário (ou API, se ele configurar uma chave).
- Regra do usuário: "praticamente tudo que não envolva apagar algo do servidor principal em produção". Exclusões de dados do usuário fora do projeto continuam pedindo confirmação.

## 19. Premissas e questões em aberto
- Premissas P1–P10 em `questionario.md`.
- Em aberto (o spike O0-BE-01 decide, e o techlead confirma com o usuário se mudar o escopo): login do Claude Code no SDK; resposta a `AskUserQuestion` de sessões externas; relação sub → lead pelos hooks.
- Nome final do app: o lead-design propõe, o usuário escolhe na revisão da O0.

## 20. Definição de pronto do projeto
- [ ] Todas as tarefas Must aprovadas pelos leads com evidência
- [ ] Gates de QA e segurança sem achados CRITICA/ALTA
- [ ] `pnpm verify` verde na raiz, E2E dos 7 fluxos verdes
- [ ] RNF-01, 02, 03, 04, 05, 06, 07, 09, 11 medidos e dentro do alvo
- [ ] Instalador `.exe` instalado, hooks globais instalados com backup, validação real (O4-QA-02) com M1–M6
- [ ] Runbook: instalar, usar, desinstalar, recuperar o `settings.json`
