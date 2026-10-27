# Relatório O0-IN-01 — Fundação do monorepo e casca Electron + Next

STATUS: APROVADO_COM_RESSALVAS
Tarefa: O0-IN-01 | Lead: lead-infra | Data: 2026-10-27

Todos os critérios de aceite do briefing foram verificados com evidência que o lead rodou de novo. Os ajustes pedidos pelo techlead
no meio da tarefa (REC-17/REC-18, SR-145, SR-121 e SR-146) foram aplicados. As ressalvas são pendências de outras áreas e verificações
automatizadas do threat model que ficam para a onda 1 (ver o fim).

## 1. Delegações

| Sub | Frente | Briefing | Relatório | Resultado |
|---|---|---|---|---|
| infra-cicd-observabilidade | Rodada 1: git, workspace pnpm 12 + Turborepo, `packages/config`, 4 pacotes vazios, `apps/web` (Next 16 export + Tailwind 4 + shadcn), scripts da raiz, `env.md`, runbook | `docs/techlead/tarefas/O0-IN-01.1-infra-cicd-observabilidade.md` | `docs/techlead/relatorios/O0-IN-01.1-infra-cicd-observabilidade.md` | CONCLUIDO_COM_RESSALVAS. Aprovado com 1 correção (turbo `outputs`) |
| infra-kubernetes-escala | Rodada 2: `apps/desktop` (Electron 45 endurecido, `app://`, CSP com hashes, build tsdown, dev/prod, rebuild nativo em sandbox, smoke Playwright) | `docs/techlead/tarefas/O0-IN-01.2-infra-kubernetes-escala.md` | `docs/techlead/relatorios/O0-IN-01.2-infra-kubernetes-escala.md` | CONCLUIDO_COM_RESSALVAS. Aprovado sem retrabalho |

As frentes rodaram em sequência, não em paralelo: as duas precisavam do mesmo `pnpm install`/lockfile e a rodada 2 depende do workspace
da rodada 1. O `infra-iac-cloud` não foi acionado, porque não há nuvem.

## 2. Revisão

### Checklist universal (PROTOCOLO §7): 9/9
1. **Aderência:** todos os entregáveis existem, e cada critério tem evidência (§4).
2. **Escopo:** conferido com `git status`. Nenhum sub tocou em `docs/seguranca/**`, `docs/design/**` ou `packages/{contracts,design-tokens,brand-assets}`. O sub 2 não alterou `apps/web/**` nem `packages/**`.
3. **Build/qualidade:** o lead rodou `pnpm verify` com `TURBO_FORCE=true` (0 em cache) depois de todas as correções e ele passou.
4. **Padrões:** TS strict, código em inglês, docs em PT-BR, versões exatas via `catalog:`, ADR-001/002/005/007 seguidos.
5. **Escalabilidade:** não se aplica a esta tarefa (app local). Os pacotes internos seguem o padrão "just-in-time", com cache por pacote no turbo.
6. **Segurança básica:** sem segredos (varredura de padrões de chave em todos os arquivos commitados), env validado com zod, hardening do Electron e política de supply chain do pnpm.
7. **Contratos:** `docs/infra/env.md` está 1:1 com o `.env.example`, e o runbook foi publicado.
8. **Integração:** o `pnpm dev` sobe web e desktop juntos, o `pnpm build` faz web → desktop (`^build`) e o smoke prova as duas frentes juntas.
9. **Qualidade de código:** módulos puros testados (134 testes no desktop), sem código morto, sem TODO sem dono.

### Checklist da área (lead-infra §7): 6 itens aplicáveis, 5 ok e 1 parcial
- ok: zero segredo em código.
- ok: `pnpm install` + `turbo run lint typecheck test build` na raiz.
- ok: ambiente local sobe com um comando documentado (`pnpm dev`).
- ok: nada aplicado em ambiente real.
- ok: nenhum arquivo fora do escopo.
- parcial: `docs/infra/runbook.md`, `docs/infra/env.md` e `.env.example` foram atualizados, mas o `docs/infra/arquitetura.md` não foi criado. Ele não estava no briefing, e a topologia está no PLANO §7.
- Não se aplicam (sem nuvem, sem container, sem CI nesta tarefa): Terraform, autoscaling, Multi-AZ, backups, hadolint, Helm, actionlint, CDN, custos e observabilidade.

### Falhas encontradas na revisão
1. `turbo.json`: o `test` com `outputs: ["coverage/**"]` imprimia 5 WARNINGs a cada `verify`, porque ainda não há cobertura ligada.
2. `allowBuilds.electron: true` estava obsoleto: o Electron 45 não tem script de instalação (`scripts: {}`, confirmado no `package.json` instalado).
3. `apps/web/next.config.ts`: faltava `agentRules: false`. Sem isso, o `next dev` do Next 16 grava um `AGENTS.md` com instruções para agentes de IA no repositório. A opção foi confirmada em `next/dist/server/config-shared.d.ts` e na documentação embutida (`agentRules.md`).
4. Runbook §3 dizia `localhost` e "o desktop entra na O0-IN-01.2"; §4 e §10 estavam desatualizados.

## 3. Correções feitas pelo lead

| Arquivo | Correção | Motivo |
|---|---|---|
| `turbo.json` | `test.outputs: []` (o runbook §4 explica como voltar a `coverage/**`) | Saída do `verify` sem ruído |
| `pnpm-workspace.yaml` | `minimumReleaseAge: 4320`, `minimumReleaseAgeIgnoreMissingTime: false`, `trustPolicy: no-downgrade`, `trustLockfile: false`, `blockExoticSubdeps: true`, todos explícitos | Ajuste do techlead (REC-17 / SR-145). Os nomes e a semântica foram conferidos em pnpm.io/settings/dependency-resolution |
| `pnpm-workspace.yaml` | `trustPolicyExclude` com 2 versões exatas: TP-01 `semver@6.3.1` e TP-02 `eslint-import-resolver-typescript@3.10.1`, comentadas no YAML e justificadas no runbook §8.2 | `TRUST_DOWNGRADE` nos dois casos. O lead investigou: são backports de linhas de manutenção antigas, publicados depois de a linha nova ganhar proveniência. Não houve troca de mantenedor (`npm-cli-ops` e mantenedores do `import-js`) |
| `pnpm-workspace.yaml` | `typescript-eslint` 8.72.1 → **8.72.0** no catálogo | A 8.72.1 tem menos de 72 h |
| `pnpm-lock.yaml` | Re-resolvido do zero sob a política nova | Com 72 h, 17 entradas violavam a regra. Agora cada uma está um patch abaixo, sem nenhuma exceção de idade (lista em §4.3). Nada mais mudou (diff de 979 entradas) |
| `pnpm-workspace.yaml` | Removido `allowBuilds.electron` | Entrada morta numa allowlist de segurança |
| `apps/web/next.config.ts` | `agentRules: false`, com comentário | Mesmo vetor de injeção do `skills.dirs: []`. Evidência: depois de `pnpm dev`, `AGENTS.md` não existe |
| `docs/infra/runbook.md` | §2, §3, §4, §8.2 (reescrita: tabela da política e tabela de exceções com ID), §8.3, §8.4, §9 e §10 | Coerência com o estado final |

## 4. Evidências finais (rodadas pelo lead)

### 4.1 Instalação e verify
- `pnpm install --frozen-lockfile` → `✓ Lockfile passes supply-chain policies` e `Lockfile is up to date`, EXIT 0 (8 projetos no workspace).
- `TURBO_FORCE=true pnpm verify` → EXIT 0:
  - lint: 7/7 (prettier `--check` + ESLint `--max-warnings 0`), 1m18s a frio;
  - typecheck: 6/6;
  - test: 6/6, com 140 testes (desktop 134, web 2, core/hooks/db/office-engine 1 cada);
  - build: 2/2 (`apps/web/out` com `/` e `/_not-found`; `apps/desktop/dist/{main/index.mjs, preload/index.cjs, renderer-csp.json}`, com 4 documentos e 12 hashes de script inline).
- Teste negativo do SR-145: `pnpm --filter @escritorio/core add -D browserslist@4.29.5` → `ERR_PNPM_NO_MATURE_MATCHING_VERSION`, EXIT 1. Mesmo falhando, o pnpm escreveu uma entrada no catálogo do YAML; o lead restaurou os arquivos e confirmou que não sobrou nada.

### 4.2 Janela Electron
- **Produção** (`pnpm --filter @escritorio/desktop smoke`, rodado pelo lead): **22/22 PASS**.
  - URL `app://escritorio/`, título e h1 "Escritório", `lang="pt-BR"`, React hidratado.
  - `require`, `process` e `module` são `undefined` no renderer; o preload roda em sandbox e expõe só um marcador congelado.
  - CSP com `script-src 'self' 'sha256-…'`, sem `unsafe-eval` e sem `unsafe-inline`. `eval` → EvalError e `<script>` injetado não roda.
  - `window.open` → null; navegação e `fetch` externos bloqueados; permissões negadas.
  - 12 URLs de path traversal → 400/404, tanto pelo renderer quanto pelo main; DevTools fechado.
  - Screenshot em `docs/infra/evidencias/O0-IN-01-desktop-prod.png`, que o lead conferiu visualmente.
- **Dev** (`pnpm dev` na raiz, rodado pelo lead):
  - log com `Local: http://127.0.0.1:3417`, `Ready in 984ms`, `renderer is up`, `starting Electron with ESCRITORIO_RENDERER_URL=http://127.0.0.1:3417` e `GET / 200`; 4 processos `electron`;
  - **`Get-NetTCPConnection -LocalPort 3417 -State Listen` → só `127.0.0.1`** (SR-121);
  - depois do `taskkill /T`: 0 listeners, 0 electron, 0 node de dev.
- **`smoke:dev`** (com `next dev` rodando, pelo lead): 9/9 PASS. CSP de dev aplicada (`connect-src 'self' ws://127.0.0.1:3417`). Screenshot em `docs/infra/evidencias/O0-IN-01-desktop-dev.png`.
- Logs dos subs em `docs/infra/evidencias/O0-IN-01-{smoke-prod,smoke-dev,pnpm-dev}.txt`.

### 4.3 Lockfile re-resolvido (72 h)
Cada entrada desceu um patch:

| Pacote | Versão anterior | Versão nova |
|---|---|---|
| `typescript-eslint` + 10 `@typescript-eslint/*` | 8.72.1 | 8.72.0 |
| `browserslist` | 4.29.5 | 4.29.4 |
| `baseline-browser-mapping` | 2.11.33 | 2.11.32 |
| `magic-string` | 1.4.4 | 1.4.3 |
| `hono` | 4.13.14 | 4.13.13 |
| `ip-address` | 10.7.5 | 10.7.4 |
| `@napi-rs/wasm-runtime` | 1.2.6 | 1.2.5 |

### 4.4 Flags de segurança (conferidas no código)
- `apps/desktop/src/main/window.ts:26-38`:
  - `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`;
  - `nodeIntegrationInWorker: false`, `nodeIntegrationInSubFrames: false`;
  - `webSecurity: true`, `allowRunningInsecureContent: false`, `webviewTag: false`;
  - `experimentalFeatures: false`, `navigateOnDragDrop: false`;
  - `devTools` só em dev.
- `apps/desktop/src/main/security.ts`:
  - `will-navigate`, `will-frame-navigate` e `will-redirect` com allowlist de origem;
  - `setWindowOpenHandler` → `deny`; `will-attach-webview` bloqueado;
  - handlers de permissão, dispositivo e display-media negando tudo;
  - `onBeforeRequest` cancela http/https/ws/file fora da origem.
- `apps/desktop/src/main/index.ts`: `app.enableSandbox()`, `registerSchemesAsPrivileged` (só `standard`, `secure` e `supportFetchAPI`), single-instance lock e `Menu.setApplicationMenu(null)` em produção.

### 4.5 Módulos nativos (reproduzido pelo lead no sandbox do scratchpad)
- Node 24.22.0 (ABI 137): `better-sqlite3@13.0.3` → `select 1` = `{"ok":1}`.
- `ELECTRON_RUN_AS_NODE=1 electron.exe` 45.0.0 (Node 24.22.0, ABI 150): o **mesmo binário**, sem rebuild, → `{"ok":1}`. A versão 13 é Node-API.
- `node:sqlite` está disponível no Electron 45.
- Mecanismo no projeto:
  - `pnpm --filter @escritorio/desktop check:native` confere a ABI; hoje responde `better-sqlite3: not installed here, skipped`, EXIT 0;
  - `rebuild:native` é o caminho de exceção para módulos que não sejam Node-API: gera uma cópia em `apps/desktop/native/`, ignorada pelo git, carregada via `nativeBinding`, provada pelo sub 2.
  - Detalhes no runbook §11.6.

### 4.6 SR-146
Varredura de todos os `package.json`: 100 % das dependências `@escritorio/*` usam `workspace:*`, sem nenhuma versão literal.

## 5. Versões (verificadas com `npm view` na instalação, 2026-10-27)

| Pacote | Versão | Nota |
|---|---|---|
| Node / pnpm / git | 24.22.0 / 12.11.2 / 2.55.0 | Já instalados; `packageManager: pnpm@12.11.2`, `engines.node >=24` |
| next / eslint-config-next | 16.4.3 | latest |
| react / react-dom | 19.3.1 | latest |
| electron | 45.0.0 | latest (2026-10-21); Chromium 156, ABI 150 |
| tailwindcss / @tailwindcss/postcss | 4.3.3 | latest |
| turbo | 2.11.10 | latest; lê o lockfile 9.0 do pnpm 12 sem aviso |
| typescript | **6.0.3** | latest é 7.0.2 (port nativo, só API `unstable/*`); `typescript-eslint` exige `<6.1.0` |
| vitest / vite | 5.0.5 / 8.3.5 | latest |
| eslint | **9.39.5** | latest é 10.13.0; os plugins do `eslint-config-next` só vão até o 9 |
| typescript-eslint | **8.72.0** | latest é 8.72.1 (< 72 h) |
| prettier / eslint-config-prettier | 3.9.10 / 10.1.8 | latest |
| shadcn / lucide-react | 4.22.1 / 1.61.0 | as latest tinham < 24 h na instalação |
| tsdown | 0.23.2 | Build do main/preload (justificativa abaixo) |
| @electron/rebuild / playwright-core / zod | 4.2.1 / 1.64.1 / 4.6.7 | latest |

**Ferramenta de build do main/preload: tsdown.**
- Usa o mesmo `rolldown@1.2.15` que já vem com o Vite 8, então não traz binário novo nem script de instalação. `tsup` e `esbuild` exigiriam uma entrada nova no `allowBuilds`.
- É o sucessor mantido do tsup e tem watch por API.
- Gera o main em ESM e o preload em **um único arquivo CJS**, exigido pelo preload em sandbox.
- `onlyBundle` funciona como allowlist de supply chain: o build falha se um pacote não listado for embutido.

## 6. Contratos publicados/alterados
- `docs/infra/env.md` + `.env.example`: primeira variável do produto, `ESCRITORIO_RENDERER_URL` (só em dev, validada e ignorada no app empacotado).
- `docs/infra/runbook.md`:
  - pré-requisitos, instalar, dev, verify e onde fica cada coisa;
  - convenção `@escritorio/<pasta>` e passo a passo de pacote novo (para `contracts`, `design-tokens` e `brand-assets`);
  - políticas do pnpm (§8) e desktop (§11: dev/prod/smoke, flags, CSP, `app://`, nativos, pendências da O4).
- Scripts da raiz: `dev`, `lint`, `typecheck`, `test`, `build`, `verify`, `format`, `smoke` e `start:desktop`.
- O workspace aceita `packages/*`, comprovado com um pacote de teste criado e removido.

## 7. Pendências, riscos e dependências de outras áreas
- **Supply chain (lead-infra, onda 1):**
  - o threat model pede scripts de verificação que ainda não existem: `verify:supply-chain` (parse do YAML do SR-145, `skills.dirs`, lockfile sem git/tarball), checagem automática do SR-146 e o `docs/infra/dependencias.md` com fichas (SR-147);
  - hoje a política está configurada e verificada à mão (§4.1, §4.6);
  - recomendo uma tarefa curta O1-IN.
- **lead-backend:**
  - `onBeforeRequest` cancela todo http/https da `defaultSession` em produção. Um `net.fetch` do main pela sessão padrão será bloqueado, então use outra sessão ou o `fetch` do Node (o SDK no `utilityProcess` usa a rede do Node);
  - SC-13: em dev, confirmar o dono da porta 3417 antes de carregar continua aberto;
  - o preload não tem IPC; a API vem com o contrato da O0-BE-01;
  - `zod@4.6.7` já está no catálogo: os contratos devem usar `catalog:`.
- **lead-dados:**
  - use `better-sqlite3 >= 13` (Node-API, sem rebuild) e declare-o também em `dependencies` do `apps/desktop`, para o empacotamento;
  - rode `check:native`;
  - `node:sqlite` existe no Electron 45, como alternativa a avaliar no ADR-005 (decisão do techlead).
- **lead-frontend:**
  - não usar `next/script` inline, `eval` nem `dangerouslySetInnerHTML`;
  - PixiJS precisa de build sem `eval`, porque a CSP de produção bloqueia;
  - manter `agentRules: false`.
- **lead-qa:** o smoke de produção usa o userData real (`%APPDATA%\Escritorio`, só o perfil do Chromium). Isole-o antes de existir banco.
- **lead-seguranca (O3):** auditar `cn@0.5.0` (pacote do shadcn, nome antigo transferido) e as exceções TP-01/TP-02.
- **O4 (lead-infra):**
  - Electron Fuses;
  - `node-linker` do pnpm x electron-builder;
  - `npmRebuild: false`;
  - `asarUnpack` dos `.node`;
  - gate de patch e EOL do Electron 45, por volta de 2027-04-27 (REC-20).
- **Usuário:**
  - o pnpm 12 ignora `npm_config_store_dir`: o store efetivo é `%LOCALAPPDATA%\pnpm\store\v11`, não `X:\cache\pnpm-store`; mudar isso é config global;
  - a telemetria do Next e do turbo fica ligada por padrão; é possível desligar com variáveis de ambiente (`env.md`);
  - escopo `@escritorio` livre no npm (REC-19).
- **Riscos:**
  - ESLint 9.39.5 aparece como deprecated no install; migrar para o 10 quando os plugins do Next suportarem;
  - o lint type-aware leva cerca de 1m18 a frio;
  - o `Ctrl+C` do `pnpm dev` não foi testado por automação; o fechamento pela janela e o `taskkill /T` foram.

## 8. Commit
Commit local `chore: fundação do monorepo` na branch `main`, sem push (não há remoto). O commit inclui todo o escopo desta tarefa e
um retrato do `docs/techlead/**` (plano, ADRs, briefings e relatórios da infra). Ficam **fora**: `docs/seguranca/**` e
`docs/techlead/relatorios/O0-SE-01-lead-seguranca.md`, que são entregáveis de outro lead e entram no commit da onda.
O hash está no resumo enviado ao techlead.
