# Runbook — Escritório (desenvolvimento local)

Dono: lead-infra · Criado na tarefa O0-IN-01.1. O app é 100% local (Windows 11), sem nuvem nem deploy.

## 1. Pré-requisitos

| Ferramenta | Versão | Como instalar | Observação |
|---|---|---|---|
| Node.js | 24 (LTS) | fnm (`.node-version` na raiz contém `24`) | `engines.node` exige `>=24` |
| pnpm | 12.11.2 | winget (`pnpm.pnpm`) | Fixado em `packageManager` no `package.json` da raiz |
| Git | 2.4x+ | Git for Windows | `.gitattributes` normaliza tudo para LF |

**Nada é instalado globalmente.** Turborepo, TypeScript, ESLint, Prettier e Vitest vêm do `node_modules` do projeto
e rodam pelos scripts do `pnpm`. Não use `npm i -g`, `corepack enable` nem `turbo telemetry disable` (grava config global;
use a variável `TURBO_TELEMETRY_DISABLED=1`, ver `docs/infra/env.md`).

## 2. Instalar

```powershell
cd C:\Users\igord\Desktop\AGENTES\escritorio
pnpm install                    # primeira vez ou após mudar dependências
pnpm install --frozen-lockfile  # reprodutível: falha se o lockfile não bate com os package.json
```

O install **falha de propósito** quando:
- uma dependência nova tem script de instalação ainda não revisado (`ERR_PNPM_IGNORED_BUILDS`) → ver §8.3;
- a única versão que atende a um range foi publicada há menos de 72 h (`minimumReleaseAge`) → ver §8.2;
- um pacote tem evidência de confiança menor que a de versões anteriores (`trustPolicy: no-downgrade`) → ver §8.2.

## 3. Rodar em desenvolvimento

```powershell
pnpm dev
```

- Sobe o Next.js em **http://127.0.0.1:3417** (`next dev --hostname 127.0.0.1 --port 3417`: bind só no loopback, SR-121;
  porta fixa, o Electron em dev aponta para ela). Use `127.0.0.1`, não `localhost` (no Windows `localhost` pode resolver para `::1`).
- `pnpm dev` = `turbo run dev`: o `apps/web` (`next dev`) e o `apps/desktop` (watch do main/preload + Electron, ver §11.1) sobem juntos.
- Para parar: `Ctrl+C` no terminal. Se a porta ficar presa, veja §10.

## 4. Verificar

| Comando | O que faz |
|---|---|
| `pnpm verify` | `lint` → `typecheck` → `test` → `build`, **em sequência**, parando no primeiro erro. É o gate de toda tarefa. |
| `pnpm lint` | `prettier --check .` (respeita `.prettierignore`) e depois `turbo run lint` (ESLint `--max-warnings 0` em cada pacote) |
| `pnpm typecheck` | `turbo run typecheck` (`tsc --noEmit`; no web, `next typegen && tsc --noEmit`) |
| `pnpm test` | `turbo run test` (Vitest por pacote, cache por pacote) |
| `pnpm build` | `turbo run build` (`apps/web` → `apps/web/out/`; `apps/desktop` → `apps/desktop/dist/`, depois do web) |
| `pnpm format` | `prettier --write .` |
| `pnpm exec vitest` | Todos os testes de uma vez pelo `vitest.config.ts` da raiz (`test.projects`), útil no editor/watch |

Dicas:
- Filtrar um pacote: `pnpm turbo run test --filter=@escritorio/core`.
- Ignorar cache: `pnpm turbo run build --force`. O cache local fica em `.turbo/` (ignorado pelo git).
- A tarefa `test` declara `outputs: []` porque a cobertura ainda não está ligada (com `coverage/**` declarado e sem
  arquivos gerados, o turbo imprime um WARNING por pacote a cada execução). Quem ligar a cobertura (lead-qa) troca para
  `outputs: ["coverage/**"]` no `turbo.json`.

## 5. Onde fica cada coisa

```
escritorio/
├─ apps/
│  ├─ web/               # @escritorio/web — Next.js 16 App Router, export estático (out/), Tailwind 4, shadcn/ui
│  └─ desktop/           # @escritorio/desktop — Electron (O0-IN-01.2)
├─ packages/
│  ├─ config/            # @escritorio/config — presets de tsconfig, ESLint e Prettier (lead-infra)
│  ├─ core/              # @escritorio/core — domínio puro (lead-backend)
│  ├─ hooks/             # @escritorio/hooks — scripts de hook (lead-backend)
│  ├─ db/                # @escritorio/db — SQLite/Drizzle (lead-dados)
│  └─ office-engine/     # @escritorio/office-engine — motor isométrico PixiJS (lead-frontend)
├─ docs/                 # documentação por área (não formatada pelo Prettier)
├─ package.json          # scripts da raiz, packageManager, engines
├─ pnpm-workspace.yaml   # globs do workspace, políticas do pnpm, catálogo de versões
├─ turbo.json            # grafo de tarefas e cache
├─ vitest.config.ts      # projetos do Vitest (editor)
└─ prettier.config.mjs   # reexporta @escritorio/config/prettier
```

Ownership completo: `docs/techlead/PLANO.md` §9.

## 6. Convenção de nomes de pacotes

- Nome npm = `@escritorio/<nome-da-pasta>`, sempre `"private": true` e `"type": "module"`.
- Pacotes previstos pelos próximos leads: `@escritorio/contracts`, `@escritorio/design-tokens`, `@escritorio/brand-assets`.
  O glob `packages/*` do `pnpm-workspace.yaml` já os aceita sem mudança de configuração.
- Dependência entre pacotes internos: `"@escritorio/core": "workspace:*"`.

## 7. Criar um pacote novo (passo a passo)

1. Copie o esqueleto de um pacote vazio do mesmo ambiente:
   - Node (main do Electron, hooks, banco, domínio, contratos): copie `packages/core`.
   - Navegador sem framework: copie `packages/office-engine`.
   ```powershell
   # exemplo para @escritorio/contracts (não copie node_modules nem .turbo)
   New-Item -ItemType Directory packages\contracts\src | Out-Null
   Copy-Item packages\core\package.json, packages\core\tsconfig.json, packages\core\eslint.config.mjs packages\contracts\
   Copy-Item packages\core\src\* packages\contracts\src\
   ```
2. Em `packages/<nome>/package.json`, troque `"name"` para `@escritorio/<nome>`. Mantenha `private`, `type: "module"`,
   `exports` → `./src/index.ts` e os scripts `lint`, `typecheck`, `test`.
3. Confira o `tsconfig.json` (estende `@escritorio/config/tsconfig/node.json` ou `dom.json`, `include: ["src"]`)
   e o `eslint.config.mjs` (`node(import.meta.dirname)` ou `browser(import.meta.dirname)`).
4. Dependências: use `"catalog:"` para o que já está no catálogo (`eslint`, `typescript`, `vitest`, `@types/node`...).
   Para uma dependência nova, `pnpm --filter @escritorio/<nome> add <pacote>` (grava versão exata, ver §8).
5. Ajuste o teste trivial `src/index.test.ts` com o nome do pacote.
6. Rode `pnpm install` e depois `pnpm verify`. O turbo descobre o pacote sozinho.
7. Se o `apps/web` for importar o pacote, adicione o nome em `transpilePackages` no `apps/web/next.config.ts`
   e `"@escritorio/<nome>": "workspace:*"` nas dependências do web.

### Pacotes internos "just-in-time"

Os pacotes não têm etapa de build: `exports` aponta para o `.ts` e quem importa compila (Next via `transpilePackages`,
Vitest/Vite nativamente, o bundler do Electron). Consequências: não há `dist/` para publicar, o typecheck de quem consome
também checa o código importado (por isso todos estendem o mesmo `base.json`) e mudança num pacote invalida o cache de
lint/typecheck/test de quem depende dele (tarefa `transit` no `turbo.json`). Se um pacote precisar ser executado direto pelo
Node sem bundler (ex.: script de hook), ele ganha um `build` próprio — decisão do dono do pacote, registrada no relatório.

## 8. Políticas do pnpm 12

No pnpm 12, o `.npmrc` só vale para registry/auth/TLS/proxy; **todas as outras opções ficam no `pnpm-workspace.yaml`**.
Por isso o projeto **não tem `.npmrc`**.

### 8.1 Versões exatas e catálogo
- `saveExact: true`: `pnpm add` grava `1.2.3`, sem `^`/`~`.
- `catalog:` no `pnpm-workspace.yaml` é a fonte única das versões (sempre exatas). Os `package.json` usam `"catalog:"`.
  Atualizar uma ferramenta = mudar uma linha no catálogo + `pnpm install` + `pnpm verify`.
- `catalogMode: prefer`: ao adicionar uma dependência que já está no catálogo, o pnpm usa a versão do catálogo.
- **`pnpm add` grava no catálogo da raiz:** com `catalogMode: prefer`, uma dependência nova pode ser gravada como entrada nova
  do `catalog:` do `pnpm-workspace.yaml` da raiz, e não só no `package.json` do pacote. Depois de `pnpm add`, revise o diff do
  `pnpm-workspace.yaml` antes de seguir.

### 8.2 Política de supply chain do install (SR-145, REC-17)

Todos os valores estão **explícitos** no `pnpm-workspace.yaml`, mesmo quando iguais ao padrão do pnpm, para que uma mudança de
padrão numa versão futura do pnpm não enfraqueça a política sem ninguém ver.

| Opção | Valor | Efeito |
|---|---|---|
| `minimumReleaseAge` | `4320` (72 h) | Só instala versões publicadas há pelo menos 3 dias, diretas e transitivas. Por estar explícito, `minimumReleaseAgeStrict` fica `true`: se só uma versão nova demais atende ao range, o install **falha** em vez de cair silenciosamente para outra. |
| `minimumReleaseAgeIgnoreMissingTime` | `false` | Versão sem data de publicação nos metadados do registro → a resolução falha (o padrão `true` instalaria). |
| `trustPolicy` | `no-downgrade` | Falha se a evidência de confiança de uma versão (proveniência, trusted publishing) for menor que a de versões publicadas antes dela (sinal de conta de mantenedor tomada). |
| `trustLockfile` | `false` | O install sempre refaz a verificação de supply chain do lockfile ("Lockfile passes supply-chain policies"). |
| `blockExoticSubdeps` | `true` | Só dependências diretas podem vir de git/tarball; transitivas, só do registro. |
| `strictDepBuilds` + `allowBuilds` | `true` + lista | §8.3. `dangerouslyAllowAllBuilds` é proibido. |
| `skills.dirs` | `[]` | §8.4. |

**Impacto prático:** uma versão publicada hoje só entra daqui a 3 dias. Ao subir a janela de 24 h para 72 h (O0-IN-01, a pedido
do techlead), 17 entradas do lockfile violavam a regra (todas publicadas entre 2026-10-25 e 2026-10-26). O lockfile foi re-resolvido
do zero e cada uma desceu **um patch**, sem nenhuma exceção de idade: `typescript-eslint` e os 10 `@typescript-eslint/*`
8.72.1 → 8.72.0 (fixado no catálogo), `browserslist` 4.29.5 → 4.29.4, `baseline-browser-mapping` 2.11.33 → 2.11.32,
`magic-string` 1.4.4 → 1.4.3, `hono` 4.13.14 → 4.13.13, `ip-address` 10.7.5 → 10.7.4, `@napi-rs/wasm-runtime` 1.2.6 → 1.2.5.

**Exceções** (só por versão exata, `pacote@x.y.z`, cada uma com ID, comentário no YAML e linha nesta tabela; revisão pelo lead-seguranca):

| ID | Opção | Entrada | Justificativa | Revisar quando |
|---|---|---|---|---|
| TP-01 | `trustPolicyExclude` | `semver@6.3.1` | Falso positivo da regra "por data de publicação": é o backport da correção de ReDoS (CVE-2022-25883) para a linha 6.x, publicado em 2023-07-10 pela conta `npm-cli-ops`, três dias depois de a linha 7.5.x ganhar proveniência. Linha de manutenção antiga, não troca de mantenedor. Chega via plugins de ESLint/Babel (`semver@^6`). | Quando nenhuma dependência pedir `semver@^6` |
| TP-02 | `trustPolicyExclude` | `eslint-import-resolver-typescript@3.10.1` | Mesmo padrão: release de manutenção da linha 3.x (2025-04-21, mantenedores do `import-js`) publicada depois de a linha 4.x ganhar proveniência. Chega via `eslint-config-next@16.4.3` (`^3.5.2`), sem alternativa na faixa. | Quando o `eslint-config-next` subir para a 4.x |

Nenhuma exceção de `minimumReleaseAgeExclude` existe hoje. Para uma correção de segurança urgente: `minimumReleaseAgeExclude:
['pacote@x.y.z']`, com ID `MRA-NN` nesta tabela, comentário no YAML e aprovação do lead-seguranca; remova quando a versão passar de 72 h.

**Mecanismos que alteram a instalação** (`pnpmfile`, `globalPnpmfile`, `packageExtensions`, `patchedDependencies`): nenhum existe hoje.
Um arquivo `.pnpmfile.*` / `pnpmfile.*` na raiz é proibido, sem exceção (código executado pelo pnpm na instalação). Cada uma das
quatro chaves só entra no `pnpm-workspace.yaml` com uma linha nesta tabela (ID `PM-NN`, mesmo ID em comentário no YAML),
justificativa e revisão do lead-seguranca.

| ID | Mecanismo | Justificativa | Revisar quando |
|---|---|---|---|

### 8.3 Scripts de instalação aprovados (`allowBuilds`)

O pnpm 12 bloqueia scripts de instalação por padrão, e `strictDepBuilds: true` faz o install falhar diante de um pacote não revisado.
Nunca use `dangerouslyAllowAllBuilds`.

| Pacote | Decisão | Justificativa |
|---|---|---|
| `unrs-resolver` | negado | O `postinstall` (`napi-postinstall`) só confere o binário nativo e o baixa se faltar. O binário já vem como dependência opcional (`@unrs/resolver-binding-win32-x64-msvc`). Usado pelo `eslint-config-next` via `eslint-import-resolver-typescript`; o lint funciona sem o script. |

Outros pacotes nativos do projeto (`@next/swc-*`, `@tailwindcss/oxide-*`, `lightningcss-*`, `@rolldown/binding-*`,
`@img/sharp-*`) chegam como dependências opcionais por plataforma e **não** têm script de instalação.
O `electron` 45 também **não** tem script de instalação: o binário é baixado no primeiro uso, com checksum conferido (§11.8).
Por isso ele não está no `allowBuilds` (uma entrada para pacote sem script seria só ruído na allowlist).

Para revisar um pacote novo: `pnpm permissions list` mostra o que aguarda decisão. Leia o script no
`node_modules/.pnpm/<pacote>/node_modules/<pacote>/package.json`, decida e registre aqui (`true`/`false` no `allowBuilds`).

### 8.4 Agent skills de dependências
O pnpm 12 pode ligar `skills/<nome>/SKILL.md` publicados por dependências em `.claude/skills`. Este projeto observa e controla
agentes do Claude Code, então instruções de terceiros entrando no contexto dos agentes são um vetor de injeção: o recurso está
**desligado** (`skills.dirs: []`).

Pelo mesmo motivo, o `apps/web/next.config.ts` tem `agentRules: false`. Sem isso, o `next dev` do Next 16 detecta o agente e
grava um `AGENTS.md` com instruções dentro do repositório.

### 8.5 Store do pnpm
O pnpm 12.11.2 **não lê** a variável `npm_config_store_dir` (que aponta para `X:\cache\pnpm-store`): o store efetivo é
`C:\Users\igord\AppData\Local\pnpm\store\v11` (`pnpm store path`). Como o projeto também está em `C:`, isso permite hard links
(com store em outro volume o pnpm copiaria os arquivos). Mudar o local do store é decisão do usuário (config global), não do projeto.

### 8.6 Verificação automática de supply chain

`scripts/verify-supply-chain.mjs` confere que a política das §8.2 a §8.4 continua de pé. Ele só **lê** arquivos e não redefine
nenhum valor. Roda como primeira etapa do `pnpm verify`.

```bash
pnpm verify:supply-chain                                   # repositório atual
node scripts/verify-supply-chain.mjs --root <dir>          # contra uma cópia (é o que os testes fazem)
pnpm test:scripts                                          # testes do script (node:test), em diretórios temporários
```

A saída tem uma linha por checagem (`PASS` ou `FAIL` + motivo). O código de saída é `0` quando tudo passa e `1` quando
qualquer checagem falha ou um arquivo não pode ser lido.

| Checagem | Requisito | Falha quando |
|---|---|---|
| `pnpm-workspace.yaml` legível | SR-145 | O YAML usa construção fora do subconjunto lido pelo script: âncora, alias, tag, merge `<<`, bloco `\|`/`>`, escalar multilinha, chave duplicada, tab na indentação. Na dúvida, o script falha, não passa. |
| Grafia das chaves | SR-145 | Uma chave da política aparece com outra grafia (`dangerously-allow-all-builds`, `trust_lockfile`...). |
| `strictDepBuilds` | SR-145, SC-02 | Diferente de `true` ou ausente. |
| `dangerouslyAllowAllBuilds` | SR-145, SC-02 | Presente com valor diferente de `false`. |
| `minimumReleaseAge` | SR-145, SC-03 | Ausente, não inteiro (`'4320'`, `04320`) ou menor que `4320`. |
| `minimumReleaseAgeIgnoreMissingTime` | SR-145, SC-03 | Diferente de `false` ou ausente. |
| `minimumReleaseAgeStrict` | SR-145, SC-03 | Presente com valor diferente de `true` (com `false`, o pnpm cai para uma versão nova demais sem avisar). |
| `trustPolicy` | SR-145, SC-03 | Diferente de `no-downgrade` ou ausente. |
| `trustPolicyIgnoreAfter` | SR-145, SC-03 | Presente: ele desliga a trust policy para pacotes mais antigos que N minutos. |
| `trustLockfile` | SR-145 | Diferente de `false` ou ausente. |
| `blockExoticSubdeps` | SR-145, SC-06 | Diferente de `true` ou ausente. |
| `skills.dirs` | SR-145, SC-17 | `skills` ausente ou `dirs` diferente de lista vazia. |
| `packages` (globs) | SR-146 | Ausente ou com um glob que inclui `tests/fixtures` (ex.: `tests/*`). |
| `allowBuilds` | SR-145, SC-02 | Valor diferente de `true`/`false`; chave sem linha na tabela da §8.3; decisão da tabela (`aprovado`/`negado`) diferente do valor no YAML; justificativa vazia. |
| `trustPolicyExclude` | SR-145 | Entrada que não é versão exata `nome@x.y.z` (faixa, `\|\|`, padrão, só o nome); sem linha `TP-NN` na tabela de exceções da §8.2 (colunas ID, Opção, Entrada); ID repetido; ID sem comentário no YAML. |
| `minimumReleaseAgeExclude` | SR-145 | As mesmas regras, com ID `MRA-NN`. |
| Variáveis de ambiente | SR-145 | Uma variável `npm_config_*`/`pnpm_config_*` sobrescreve uma chave da política com valor mais fraco (ex.: `pnpm_config_trust_lockfile=true`). |
| `.npmrc` | §8 | Existe `.npmrc` na raiz. |
| Lockfile | SC-06 | Alguma `resolution` não é só `{integrity: ...}` (tarball, git, diretório); chave de pacote ou versão de importer que não é versão do registro; specifier `git+`/`github:`/`https:`/`file:`/`link:`/atalho `usuario/repo` numa dependência externa. Também há uma varredura textual das linhas `resolution:`, independente do parser. |
| `package.json` internos | SR-146, SC-04 | Em `package.json` da raiz, dos globs do workspace e de `apps/*` e `packages/*` (sem `node_modules`, `.next` e `tests/fixtures`): dependência `@escritorio/*` (ou alias `npm:@escritorio/...`) em `dependencies`, `devDependencies`, `peerDependencies`, `optionalDependencies`, `overrides`, `resolutions` ou `pnpm.overrides` que não começa com `workspace:`. `catalog:` vale só se a entrada do catálogo começar com `workspace:`. As entradas `@escritorio/*` do catálogo e de `overrides` do `pnpm-workspace.yaml` seguem a mesma regra. |
| Lockfile internos | SR-146, SC-04 | Uma dependência `@escritorio/*` de um importer não resolve para `link:`. |
| Fichas | SR-147, SC-05 | Uma dependência direta externa dos importers do lockfile (`dependencies`, `devDependencies`, `optionalDependencies`, `configDependencies`) não tem título `` ## `<nome>` `` em `docs/infra/dependencias.md`, ou o arquivo não existe. O próprio pnpm (`packageManagerDependencies`) fica de fora: ele é fixado pelo campo `packageManager`. |

**Por que o script tem um parser de YAML próprio** (`scripts/lib/mini-yaml.mjs`): uma biblioteca seria dependência nova (com
ficha e superfície de supply chain no próprio gate). O parser lê só o subconjunto que o pnpm grava e que o `pnpm-workspace.yaml`
usa, e falha em qualquer outra construção. Ele foi conferido contra o `js-yaml` com o `pnpm-lock.yaml` e o `pnpm-workspace.yaml`
reais (resultado idêntico).

**Quando uma checagem falhar:** corrija a causa (volte o valor da política, escreva a ficha, registre a exceção com ID nesta
seção 8). Nunca afrouxe o script para fazer o `verify` passar. Mudar um valor da política exige revisão do lead-seguranca.

**Limites conhecidos:** o script não lê a configuração global do pnpm do usuário (`pnpm config list` fora do projeto) nem o
`pnpmfile`. Ele também não substitui o install: as checagens de idade e de confiança de cada versão são feitas pelo próprio pnpm
no `pnpm install`.

## 9. Versões e justificativas

Fonte da verdade: catálogo do `pnpm-workspace.yaml`. Desvios da "estável mais nova":

| Ferramenta | Usada | Mais nova | Motivo |
|---|---|---|---|
| TypeScript | 6.0.3 | 7.0.2 | `typescript-eslint@8.72.x` exige `typescript >=4.8.4 <6.1.0`; o TS 7 (port nativo) só exporta API `unstable/*`. |
| typescript-eslint | 8.72.0 | 8.72.1 | `minimumReleaseAge` de 72 h (a 8.72.1 é de 2026-10-26). |
| ESLint | 9.39.5 | 10.13.0 | `eslint-config-next@16.4.3` depende de `eslint-plugin-react`, `-import` e `-jsx-a11y`, que só declaram suporte até ESLint 9. O npm marca o 9.39.5 como deprecated (aviso no install); migrar para o 10 quando os plugins do Next suportarem. |
| `@types/node` | 24.19.2 | 26.x | Tipos acompanham o runtime: Node 24. |
| shadcn (CLI) | 4.22.1 | 4.23.0 | `minimumReleaseAge` (4.23.0 tinha menos de 24 h). |
| lucide-react | 1.61.0 | 1.62.0 | idem. |
| electron | 45.0.0 | 45.0.0 | Estável atual (publicada em 2026-10-21). Embute Node 24.22.0 (`NODE_MODULE_VERSION` 150), Chromium 156, V8 15.6. |
| tsdown | 0.23.2 | 0.23.2 | Build do main/preload do desktop (§11.2). Usa o mesmo `rolldown@1.2.15` do Vite 8 (sem binário novo). |
| @electron/rebuild | 4.2.1 | 4.2.1 | Só para o caminho de exceção de módulos nativos (§11.6). Traz `node-gyp@12.4.0`. |
| playwright-core | 1.64.1 | 1.64.1 (1.65.0 só em alpha) | Smoke do desktop via `_electron`, sem baixar navegadores. |
| zod | 4.6.7 | 4.6.7 | Validação do ambiente no boot do main (`apps/desktop/src/main/env.ts`). |

## 10. Solução de problemas

| Sintoma | Causa provável | O que fazer |
|---|---|---|
| `EADDRINUSE :3417` no `pnpm dev` | Outro `next dev` ficou rodando | `Get-NetTCPConnection -LocalPort 3417 -State Listen` mostra o PID; encerre esse processo (`Stop-Process -Id <PID>`). |
| `ERR_PNPM_IGNORED_BUILDS` | Dependência nova com script de instalação | §8.3 |
| `MINIMUM_RELEASE_AGE_VIOLATION` | Versão pedida tem menos de 72 h | Use a versão anterior ou espere; exceção só via §8.2 |
| `TRUST_DOWNGRADE` | Versão com menos evidência de confiança que as anteriores | Investigue (mantenedor, data, proveniência); exceção só via §8.2 |
| `prettier --check` falha no `pnpm lint` | Arquivo fora do padrão | `pnpm format` e revise o diff |
| ESLint: "was not found by the project service" | Arquivo `.ts` fora do `include` do `tsconfig.json` do pacote | Inclua o arquivo/pasta no `include` |
| Cache do turbo "acerta errado" | Variável de ambiente não declarada | Declare no `turbo.json` (`globalEnv`/`env`), ver `docs/infra/env.md` |

## 11. Desktop (Electron)

Preenchida na O0-IN-01.2. Pacote `@escritorio/desktop` (`apps/desktop`). Donos: `src/main/**`, `src/preload/**` e
`src/session-host/**` passam ao lead-backend; `package.json` (scripts), `tsdown.config.ts`, `scripts/**` e `build/**` ficam com infra.

### 11.1 Como rodar

| Comando (na raiz, salvo indicação) | O que faz |
|---|---|
| `pnpm dev` | `turbo run dev`: sobe o `next dev` (127.0.0.1:3417) **e** a tarefa `dev` do desktop, que compila main/preload em watch, espera o renderer responder e abre o Electron com `ESCRITORIO_RENDERER_URL=http://127.0.0.1:3417`. Mudou `src/main` ou `src/preload` → rebuild e o Electron reinicia sozinho; mudou `apps/web` → HMR do Next. Fechar a janela encerra o Electron e a tarefa do desktop (o Next continua); `Ctrl+C` encerra tudo. |
| `pnpm start:desktop` | `pnpm build` + abre o app em **modo produção** (`app://escritorio/`), sem empacotar. |
| `pnpm --filter @escritorio/desktop start` | Só abre o modo produção (exige `apps/web/out` e `apps/desktop/dist` já construídos). Remove `ESCRITORIO_RENDERER_URL` do ambiente. |
| `pnpm smoke` | `pnpm build` + smoke de produção com Playwright (`_electron`). Abre janela de verdade: **fora do `pnpm verify`**. |
| `pnpm --filter @escritorio/desktop smoke:dev` | Smoke do modo dev. Exige o `next dev` rodando (`pnpm --filter @escritorio/web dev`). |
| `pnpm --filter @escritorio/desktop check:native` / `rebuild:native` | Módulos nativos (§11.6). |
| `pnpm --filter @escritorio/desktop exec install-electron` | Baixa o binário do Electron antes do primeiro uso (ver 11.8). |

O desktop participa de `pnpm lint`, `typecheck` (`tsc` do `src` e, separado, do `scripts/`), `test` (Vitest, só módulos puros, sem
Electron) e `build` (tsdown → `apps/desktop/dist/` e depois `scripts/csp-manifest.ts` → `dist/renderer-csp.json`; o desktop
declara `@escritorio/web` como devDependency só para o turbo construir o export antes, via `^build`). Os scripts em `scripts/*.ts`
rodam direto no Node 24 (type stripping nativo, sem `tsx`). Por isso **todo** import relativo do desktop (inclusive em `src/`) leva
a extensão `.ts` (`allowImportingTsExtensions` + `erasableSyntaxOnly` no `tsconfig.json`): o mesmo módulo roda no tsdown, no
Vitest e no Node puro (o `scripts/csp-manifest.ts` do build reusa `src/main/csp-manifest.ts`). Sem `enum`, `namespace` nem parameter properties.

O smoke de produção confere e imprime: URL `app://`, título, `<h1>`, `lang="pt-BR"`, ausência de `require`/`process`/`module` no
renderer, hidratação do React, preload rodando isolado, CSP do documento (sem `unsafe-*` em `script-src`, com hashes), nenhuma
violação de CSP no carregamento, Trusted Types em report-only (header presente, relatos listados), `eval` bloqueado (EvalError + evento `securitypolicyviolation`), `<script>` inline injetado sem
executar, `window.open` → `null` sem janela nova, navegação e `fetch` para `https://example.com` bloqueados, permissões negadas,
12 URLs de path traversal (pelo renderer e pelo `net.fetch` do main) sem vazar arquivo, DevTools impossível de abrir, página 404 do
export sem violação, e o log `[security] blocked ...` do main (22 verificações). O smoke de dev confere URL, título, `<h1>`, `lang`,
globais do Node, hidratação, nenhuma violação **aplicada** de CSP e a CSP de dev (9 verificações). Screenshots em
`docs/infra/evidencias/O0-IN-01-desktop-{prod,dev}.png`; saídas em `O0-IN-01-smoke-{prod,dev}.txt`.

### 11.2 Build (tsdown)

`apps/desktop/tsdown.config.ts` gera dois bundles com sourcemap:

| Bundle | Saída | Formato | Externos | Embutidos |
|---|---|---|---|---|
| main | `dist/main/index.mjs` (+ `.map`) | ESM (Node 24) | `electron`, módulos nativos (`NATIVE_MODULES`) | `@escritorio/*` (fonte TS, sempre — `alwaysBundle`), `zod` |
| preload | `dist/preload/index.cjs` (+ `.map`) | **CommonJS, um arquivo** | `electron` | idem |

- `deps.onlyBundle` é uma allowlist: se um pacote do `node_modules` fora da lista for embutido, o build **falha**. Dependência nova
  do main → acrescente em `BUNDLED_PACKAGES` (embutir) ou em `NATIVE_MODULES` (externo) conscientemente.
- `dependencies` do `package.json` do desktop = só o que precisa existir em `node_modules` em runtime (os módulos nativos). Todo o
  resto é `devDependencies` e vai embutido no bundle (o empacotador não precisa copiar `node_modules` de JS puro).
- Preload em CJS porque o preload com `sandbox: true` não carrega ESM nem faz `require` de módulos arbitrários (só `electron` e poucos
  módulos internos). Main em ESM: o monorepo é `type: module`, os pacotes internos são ESM, e o Electron 45 carrega main ESM; nada é
  feito com top-level await antes do `ready`, que é a ressalva da doc do Electron para ESM.
- Sourcemaps: em dev o `scripts/dev.ts` passa `NODE_OPTIONS=--enable-source-maps` ao Electron, e o stack trace aponta `src/**/*.ts`.

### 11.3 Flags de segurança (checklist "Security" do Electron 45)

| Item | Onde |
|---|---|
| `contextIsolation`, `sandbox`, `nodeIntegration*: false`, `webSecurity`, `allowRunningInsecureContent: false`, `webviewTag: false`, `experimentalFeatures: false`, `navigateOnDragDrop: false`, `devTools` só em dev | `src/main/window.ts` (`webPreferences` explícitas) |
| `app.enableSandbox()` e `registerSchemesAsPrivileged` antes do `ready`; instância única; sair quando a última janela fecha; sem menu em produção | `src/main/index.ts` |
| Navegação/redirect (`will-navigate`, `will-frame-navigate`, `will-redirect`) só na origem do renderer; `setWindowOpenHandler` → `deny`; `will-attach-webview` bloqueado — tudo via `web-contents-created` | `src/main/security.ts` + `src/main/navigation.ts` |
| Permissões: `setPermissionRequestHandler`, `setPermissionCheckHandler`, `setDevicePermissionHandler` e `setDisplayMediaRequestHandler` negam tudo | `src/main/security.ts` |
| `webRequest.onBeforeRequest` cancela http/https/ws/wss/file fora do renderer (produção: tudo; dev: só o `next dev`) | `src/main/security.ts` + `src/main/request-policy.ts` |
| Nunca carrega `file://`; `shell.openExternal` não é usado (lead-backend implementa com allowlist) | — |
| Preload sem canal IPC; expõe só `window.escritorioShell = { preload: 'escritorio', version: 1 }` congelado (prova de que o preload rodou isolado) | `src/preload/index.ts` |

Para liberar algo (uma permissão, uma origem externa), mude o módulo puro correspondente **com teste** e registre o motivo.

### 11.4 CSP

Montada num único módulo puro, `src/main/csp.ts` (testes em `csp.test.ts`).

- **Produção** (`app://`): `default-src 'self'; script-src 'self' <hashes>; style-src 'self' <hashes>; [style-src-attr 'unsafe-hashes' <hashes>];
  connect-src 'self'; img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' blob:; worker-src 'self' blob:; manifest-src 'self';
  object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'; frame-ancestors 'none'; script-src-attr 'none'`.
  Sem `'unsafe-eval'` e sem `'unsafe-inline'` em lugar nenhum.
- **Hashes gerados no build** (ADR-009, REC-16): o export do App Router injeta `<script>` inline (bootstrap do Turbopack e o payload
  RSC `self.__next_f.push(...)`). O passo `node scripts/csp-manifest.ts` do `build` lê todo `apps/web/out/**/*.html` e grava
  `apps/desktop/dist/renderer-csp.json` (`src/main/csp-manifest.ts` + `src/main/inline-hashes.ts`): para cada documento, os hashes
  SHA-256 dos scripts inline, dos `<style>` e dos atributos `style="..."`. O handler do protocolo entrega a cada HTML **só** os hashes
  do manifesto; HTML fora do manifesto recebe a política base (inline bloqueado). Por que no build e não ao servir: empacotado, o
  manifesto fica dentro do asar (coberto pela validação de integridade da O4), enquanto `resources/renderer` fica fora; um `<script>`
  inline acrescentado depois do build continua bloqueado. O handler também calcula os hashes do HTML que serve **só para avisar**
  (`[csp] ... differs from the CSP manifest`) quando o manifesto está velho (ex.: web reconstruído sem o desktop), nunca para liberar.
  Sem manifesto válido o app não abre ("Run pnpm build").
- `style-src-attr 'unsafe-hashes'` só aparece quando o documento tem atributos `style` (hoje só o `404.html` padrão do Next) e só com
  os hashes exatos deles (CSP nível 3). Atributos `style` que o React escreve **no cliente** usam CSSOM e não passam pela CSP.
  **Não foi preciso `'unsafe-inline'` em `style-src`.**
- Entrega: a CSP sai no header da própria `Response` do `protocol.handle` (toda resposta: HTML com hashes, o resto com a política
  base — vale para workers). Testado no Electron 45: `session.webRequest.onHeadersReceived` **também** alcança respostas de `app://`
  (experimento: inline bloqueado só com a CSP injetada por webRequest), mas o webRequest não vê o corpo, então não serviria para hashes.
- **Trusted Types em report-only** (ADR-009, REC-16): header `Content-Security-Policy-Report-Only: require-trusted-types-for 'script'`
  em toda resposta (produção e dev). Nada é bloqueado; os relatos aparecem no console e o smoke os lista. Hoje: zero relatos no
  carregamento de produção; em dev o runtime do Next relata `eval` e `HTMLScriptElement src` (esperado). Ligar o modo aplicado é
  decisão futura (lead-seguranca + lead-frontend), depois de zerar os relatos de produção.
- PixiJS (lead-frontend): usar o build sem `eval` (`pixi.js/unsafe-eval`, ADR-009 REC-16), senão a cena quebra em produção.
- **Dev** (`next dev`): `script-src 'self' 'unsafe-eval' 'unsafe-inline'`, `style-src 'self' 'unsafe-inline'`, `connect-src 'self' ws://127.0.0.1:3417`,
  o resto igual. Aplicada por `webRequest.onHeadersReceived` **só** nas respostas da origem do dev (substitui qualquer CSP do Next).
- Regras para o frontend manter a CSP estrita: não usar `next/script` com código inline nem `dangerouslySetInnerHTML` com `<script>`;
  scripts sempre de arquivo; nada de `eval`/`new Function` (bibliotecas que precisam disso não funcionam em produção).
- Atualizar a CSP: edite `csp.ts`, ajuste `csp.test.ts`, rode `pnpm verify` e `pnpm smoke`. O manifesto nunca é editado à mão.

### 11.5 Protocolo `app://`

- Esquema `app`, host fixo `escritorio` (`src/main/app-protocol.ts`). A origem `app://escritorio` é a chave do localStorage/IndexedDB:
  **não mude**. Privilégios: `standard` (URLs com host e caminho, `/_next/...` resolve, armazenamento funciona), `secure` (contexto seguro:
  `crypto.subtle`, `randomUUID`), `supportFetchAPI` (o App Router busca o payload RSC `*.txt` com `fetch`). Desligados: `bypassCSP`,
  `allowServiceWorkers`, `corsEnabled`, `stream` (ligar quando houver vídeo/áudio com seek), `codeCache`, `allowExtensions`.
- Handler: `src/main/protocol-handler.ts` (não importa `electron`; testado com Vitest num diretório temporário). Outro host → 404;
  método ≠ GET/HEAD → 405; caminho inválido → 400; arquivo inexistente → 404 com o `404.html` do export.
- Resolução de caminho: `src/main/resolve-app-path.ts` (função pura, 25+ casos de traversal nos testes). `/` → `index.html`,
  `/rota/` e `/rota` → `rota/index.html`; cada segmento é decodificado uma vez e recusado se tiver `/`, `\`, `:`, NUL/controle, for
  `.`/`..`, nome de dispositivo do Windows (`CON`, `NUL.txt`...) ou terminar em ponto/espaço. O handler ainda confere com `realpath`
  que o arquivo real está dentro da raiz (junction/symlink para fora → 404).
- Headers: `Content-Type` por extensão (`src/main/mime.ts`), `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`,
  `Cross-Origin-Opener-Policy`/`Cross-Origin-Resource-Policy: same-origin`, `Cache-Control: no-cache`, CSP.
- Raiz do export (`src/main/paths.ts`): sem empacotar → `apps/web/out` (resolvido de `app.getAppPath()` = `apps/desktop`);
  empacotado → `process.resourcesPath/renderer` (a O4 configura o electron-builder para copiar `apps/web/out` para lá).
  Sem `index.html` na raiz, o app encerra com "Run pnpm build".

### 11.6 Módulos nativos (Node 24 + Electron 45 ao mesmo tempo)

**Situação atual: `better-sqlite3` 13.x não precisa de rebuild.** A partir da 13 ele é **Node-API** (`node-addon-api`, `NAPI_VERSION=10`)
e o pacote já traz um binário por plataforma em `prebuilds/` (sem script de instalação, sem download). O **mesmo** arquivo carrega no
Node 24 (ABI 137) e no Electron 45 (ABI 150), porque Node-API não depende de `NODE_MODULE_VERSION`. Provado em sandbox, inclusive com
o Node gravando e o Electron lendo o mesmo banco WAL ao mesmo tempo. Consequências para o lead-dados:

1. Use `better-sqlite3` **>= 13** (a 12.x é presa ao ABI do V8 e **nem compila** contra os headers do Electron 45 — V8 15.6 removeu APIs que ela usa).
2. `packages/db` declara `better-sqlite3` normalmente; o Vitest no Node usa o binário do `node_modules`.
3. `apps/desktop/package.json` também declara `better-sqlite3` em **`dependencies`** (é externo no bundle e precisa existir em runtime).
   Adicione-o pelo catálogo, rode `pnpm install` e depois `pnpm --filter @escritorio/desktop check:native`.

O que rodar e quando:

| Quando | Comando | Esperado |
|---|---|---|
| Depois de `pnpm install`, ao adicionar/atualizar um módulo nativo ou trocar a versão do Electron | `pnpm --filter @escritorio/desktop check:native` | `=> shared` para cada módulo (mesmo binário no Node e no Electron), exit 0 |
| Se o check falhar para um módulo (ABI do V8) | `pnpm --filter @escritorio/desktop rebuild:native` | Gera a cópia para o Electron em `apps/desktop/native/` e prova que ela carrega |

Caminho de exceção (módulo preso ao ABI do V8 — **não** é o caso do better-sqlite3 13): o script copia o pacote para um diretório
temporário curto (`%TEMP%\esc-native-*`, o MSBuild ainda falha com caminhos > 260 caracteres), recompila lá com `@electron/rebuild`
contra os headers do Electron instalado e guarda **só o `.node`** em `apps/desktop/native/<módulo>/electron-<abi>-win32-x64/`,
com `apps/desktop/native/manifest.json` (ignorado pelo git; é por máquina/ABI). O `node_modules` não é tocado, então o Vitest
continua no Node. O runtime do Electron carrega a cópia explicitamente — para o better-sqlite3, com a opção `nativeBinding`:

```ts
// apps/desktop/src/main (lead-backend), só se o manifest disser mode: 'electron-copy'
const manifest = JSON.parse(readFileSync(path.join(nativeDir, 'manifest.json'), 'utf8'));
const entry = manifest.modules['better-sqlite3'];
const nativeBinding = entry?.mode === 'electron-copy' ? path.join(nativeDir, entry.binding) : undefined;
const db = new Database(file, nativeBinding ? { nativeBinding } : {}); // packages/db aceita `nativeBinding?` opcional
```

Esse caminho foi provado com `--force-build` (compilação local do better-sqlite3 13 com VS BuildTools 18, ~25 s): a cópia carrega no
Electron, o binário do `node_modules` continua carregando no Node. Lista de módulos: `NATIVE_MODULES` em `scripts/rebuild-native.ts`
**e** em `tsdown.config.ts` (externos). Ao trocar a versão do Electron: atualize o catálogo, `pnpm install`, `check:native`
(e `rebuild:native` se houver módulo de exceção), `pnpm verify`, `pnpm smoke`.

Implicações para a O4 (empacotamento): com módulos Node-API, **desligue o rebuild do electron-builder** (`npmRebuild: false`) — ele
recompilaria o `better-sqlite3` à toa (o pacote tem `binding.gyp`). Os `.node` não carregam de dentro do asar: manter `asarUnpack`
para `**/*.node` (o electron-builder já faz "smart unpack", conferir). Se algum dia houver cópia de exceção, ela vai como
`extraResources` (`native/`) e o caminho em runtime passa a ser `process.resourcesPath/native`.

Informação para o techlead: o Node 24.22.0 embutido no Electron 45 tem **`node:sqlite` disponível** (SQLite 3.53.4), no main e com
`ELECTRON_RUN_AS_NODE` (`DatabaseSync` executou `select 1`). Fica como alternativa sem módulo nativo, se um dia for conveniente.

### 11.7 Artefatos

| Caminho | O que é | Git |
|---|---|---|
| `apps/desktop/dist/main/index.mjs(.map)`, `dist/preload/index.cjs(.map)` | Bundles | ignorado (`dist/`) |
| `apps/desktop/dist/renderer-csp.json` | Manifesto de hashes da CSP (gerado no build) | ignorado (`dist/`) |
| `apps/web/out/` | Export estático servido pelo `app://` | ignorado (`out/`) |
| `apps/desktop/native/` | Cópias de módulos nativos para o Electron + `manifest.json` (só no caminho de exceção) | ignorado |
| `apps/desktop/node_modules/electron/dist/` | Binário do Electron (baixado no primeiro uso) | ignorado |
| `%APPDATA%\Escritorio`, `%APPDATA%\Escritorio-dev` | userData do Electron/Chromium (perfil, localStorage) em produção e dev. O banco **não** fica aqui: o ADR-009 (REC-15) o põe em `%LOCALAPPDATA%\Escritorio\` (lead-dados) | fora do repo |
| `docs/infra/evidencias/O0-IN-01-desktop-*.png`, `O0-IN-01-pnpm-dev.txt`, `O0-IN-01-smoke-prod.txt` | Evidências da O0-IN-01.2 | versionado |

### 11.8 Problemas comuns

| Sintoma | Causa provável | O que fazer |
|---|---|---|
| "Downloading Electron binary..." no primeiro `dev`/`start`/`smoke` | O Electron 45 **não tem mais postinstall**: o binário é baixado no primeiro `require('electron')` (checksums conferidos pelo `checksums.json` do pacote; cache em `%LOCALAPPDATA%\electron\Cache`) | Normal. Para baixar antes: `pnpm --filter @escritorio/desktop exec install-electron` |
| `[dev] waiting for the renderer...` sem fim | `next dev` não subiu (porta presa, erro de build) | Veja o log do `@escritorio/web:dev`; porta presa → §10 |
| App abre e fecha na hora, sem janela | Outra instância rodando (lock de instância única por userData) | Feche a outra janela (o dev usa `Escritorio-dev`, então não disputa com o app instalado) |
| `Invalid environment ... ESCRITORIO_RENDERER_URL ... not allowed` | Variável com host/porta/caminho fora da regra | `docs/infra/env.md`; para produção, apague a variável |
| `Renderer not found at ...apps\web\out` | Export não construído | `pnpm build` na raiz |
| `CSP manifest missing or invalid` ou `[csp] ... differs from the CSP manifest` | Web reconstruído sem o desktop, ou build antigo | `pnpm build` na raiz (constrói os dois, na ordem) |
| Tela em branco + erro de CSP no console | Código inline novo no renderer (ex.: `next/script` inline) ou lib que usa `eval` | §11.4: mover o script para arquivo; não relaxe a CSP de produção |
| `was compiled against a different Node.js version using NODE_MODULE_VERSION ...` | Módulo nativo preso ao ABI do V8 | §11.6: `check:native` / `rebuild:native`, ou trocar por versão Node-API |
| `MSB6003 ... PathTooLongException` ao compilar nativo | Caminho > 260 caracteres | O script já compila em `%TEMP%`; se o projeto estiver num caminho muito longo, mova-o |
| `pnpm dev` cria `apps/web/AGENTS.md` | O `next dev` 16.4 grava regras para agentes de IA (aviso "Set `agentRules: false`") | Pendência do lead-frontend: `agentRules: false` no `next.config.ts` (ver relatório O0-IN-01.2) |

### 11.9 Pendências para a O4 (empacotamento)

- **Electron Fuses** (`@electron/fuses` no build): `RunAsNode` off, `EnableNodeOptionsEnvironmentVariable` off,
  `EnableNodeCliInspectArguments` off, `EnableEmbeddedAsarIntegrityValidation` on, `OnlyLoadAppFromAsar` on,
  `EnableCookieEncryption` on, `GrantFileProtocolExtraPrivileges` off. Atenção: com `EnableNodeCliInspectArguments` off o Playwright
  (`_electron` usa `--inspect=0`) não controla o app empacotado; o smoke continua no app sem empacotar, ou num build de teste sem esse fuse.
- **pnpm × electron-builder**: o `node-linker` padrão do pnpm (isolado, com symlinks) e a coleta de dependências do electron-builder
  precisam ser validados (alternativas: `node-linker: hoisted` só para o pacote do desktop, ou o coletor pnpm do electron-builder).
  Como o main é um bundle, só os módulos nativos precisam ir em `node_modules` do app.
- `npmRebuild: false`, `asarUnpack` dos `.node`, `extraResources` de `apps/web/out` → `renderer/` (§11.5, §11.6).
- Ícone, NSIS, assinatura e `productName` "Escritório" no instalador (o `productName` do `package.json` é `Escritorio`, sem acento,
  e estável para o nome do userData).
- ADR-009 (REC-20): aviso de fim de suporte do Electron embutido no build e rotina mensal de atualização/rebuild.
