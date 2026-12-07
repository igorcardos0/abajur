# Abajur

**A team of 41 AI agents for Claude Code, and a desktop app that shows the team working live.**

Abajur has two parts that work together:

| Part | What it is | Folder |
|---|---|---|
| **Agent team** | 41 Claude Code agents organized as a hierarchy: one TechLead, 10 leads and 30 specialist subagents. You talk to the TechLead; it plans, delegates, reviews and delivers. | [`agents/`](agents), [`skills/`](skills), [`time-dev/`](time-dev) |
| **Abajur desktop app** | A Windows app (Electron + Next.js) that draws the team as an isometric pixel-art office and lets you watch, pause, message and approve agents in real time. | [`escritorio/`](escritorio) |

Personal project, built and tested end to end by one developer. Status: work in progress.

---

## 1. The agent team

```
You
 └── techlead   (fast mode: 0–4 questions · full mode: 10–30 → plan → approval → waves → gates → delivery)
       ├── lead-frontend   → frontend-ui · frontend-performance-seo · frontend-cro-analytics
       ├── lead-backend    → backend-api · backend-dados-cache · backend-async-integracoes
       ├── lead-dados      → dados-modelagem · dados-pipelines · dados-warehouse-qualidade
       ├── lead-infra      → infra-iac-cloud · infra-kubernetes-escala · infra-cicd-observabilidade
       ├── lead-design     → design-marca-artes · design-icones-fontes · design-ux-ui
       ├── lead-qa         → qa-unit-integracao · qa-e2e-visual-a11y · qa-performance-carga
       ├── lead-seguranca  → seguranca-codigo · seguranca-auth-dados · seguranca-infra-supplychain
       ├── lead-mobile     → mobile-app · mobile-dados-offline · mobile-release-eas
       ├── lead-video      → video-editor · video-finalizador · video-motion-designer
       └── lead-social     → social-estrategista · social-redator · social-designer
```

**How the TechLead works**

1. Recognizes the folder (new project, existing project or resume).
2. Identifies the project type (app, site, web system, Windows system, design, video, social media) and builds the smallest team that fits.
3. **Fast mode (default):** at most 4 questions in one round, or none when the request is clear. **Full mode:** a 10–30 question questionnaire.
4. Writes `docs/techlead/PLANO.md` and asks for your approval.
5. Runs the work in **waves**, calling leads in parallel. Each lead delegates to up to 3 subagents, reviews the result and only writes code to fix what the subagents got wrong.
6. Applies **QA and security gates** proportional to the project (login, payments, sensitive data).
7. Delivers with evidence (lint, typecheck, tests, build) and run instructions.

Commit, push, deploy, cloud spending and store publishing **only happen with your authorization**.

### Install

Requires Claude Code and PowerShell.

```powershell
.\install.ps1
.\validar.ps1 -Caminho "$HOME\.claude\agents\time-dev"
```

Then restart open Claude Code sessions. Use it in two ways:

| Where | How |
|---|---|
| Claude app (Code tab) | Open the project folder and type `/techlead <what you want to build>` |
| Terminal | `claude --agent techlead` inside the project folder |

Installation targets: `~/.claude/agents/time-dev/` (agents), `~/.claude/skills/techlead/` (the `/techlead` skill) and `~/.claude/time-dev/` (protocol and standards).

### Technical notes

- **Nesting:** subagents may call subagents up to 3 levels below the main session (Claude Code ≥ 2.1.219). This team uses 2 levels. If you set `CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH`, use 2 or more.
- **Subagents do not delegate:** all have `disallowedTools: Agent`.
- **The TechLead must be the main session**, because subagents cannot ask the user questions.
- **Models:** all agents use `opus`; the TechLead and leads run with `effort: xhigh`, subagents with `effort: high`. This favors quality and uses a lot of quota; change `model`/`effort` in the files and reinstall to save.
- **Memory:** leads use `memory: project` and keep project learnings in `.claude/agent-memory/<lead>/`.

---

## 2. The Abajur desktop app

A Windows app that shows Claude Code agents working, live. From the app you can:

- follow each agent: current task, tools used, briefing and report;
- watch the **replay** of past runs and see metrics (time, tokens, actions, bottlenecks);
- **control the team**: message an agent, pause, resume or stop it, answer the TechLead, approve permissions and start new projects.

**How data gets in.** Claude Code's **global hooks** send events from any session, in the Claude app or in the terminal. Sessions started by Abajur itself run through the **Claude Agent SDK** with full control. Everything stays local in a SQLite database, with secrets masked before they are stored.

**Design decisions**
- Native **Rust** hook client, authenticated **named pipe**, and redaction in the hook before anything is written to disk.
- Agent SDK sessions with `settingSources: ["user"]` and no `bypassPermissions`.
- UUIDv7 event ids; spool-and-ingest so no events are lost while the app is closed.
- Design targets: events visible in under 1 s (p95), sustained ingestion of 500+ events/s, and a frame budget of `max(16 ms, 1.05 × refresh period)`.

**Stack:** Electron, Next.js, React, TypeScript, Rust, Claude Agent SDK, SQLite, Vitest, Playwright, pnpm workspaces + Turborepo.

**Monorepo layout (`escritorio/`)**

| Package | Role |
|---|---|
| `apps/desktop` | Electron shell, session host, installer config |
| `apps/web` | UI (Next.js) |
| `packages/core` | Event pipeline, redaction, metrics, office state |
| `packages/hooks` | Native Rust hook binaries and installer |
| `packages/office-engine` | Isometric office rendering |
| `packages/db` | SQLite schema, migrations and benchmarks |
| `packages/contracts`, `design-tokens`, `brand-assets`, `config` | Shared contracts, design system and tooling |

**Run it (Node ≥ 24, pnpm)**

```powershell
cd escritorio
pnpm install
pnpm run verify         # supply-chain check, lint, typecheck, tests, build
pnpm run start:desktop  # build and open the app
```

Docs, decision records (ADRs), security evidence and QA reports are in [`escritorio/docs`](escritorio/docs).

---

## Repository layout

```
.
├── agents/        # definitions of the 41 agents (frontmatter + prompt + usage)
├── skills/        # TechLead playbook, question bank, plan template
├── time-dev/      # protocol, technical standards and contracts of the team
├── escritorio/    # Abajur desktop app (monorepo)
├── install.ps1    # installs/updates the team in ~/.claude
└── validar.ps1    # validates the agent definitions
```

The agent prompts and project documents are written in Portuguese.

## Author

Igor Cardoso, [github.com/igorcardos0](https://github.com/igorcardos0)
