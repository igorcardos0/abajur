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
| `pnpm verify` | `node scripts/verify-supply-chain.mjs --effective` → **`pnpm install --frozen-lockfile`** (SR-144: `package.json` mudado sem o lockfile falha; rode sob a trava de `_regras-paralelo.md` §1 quando houver outros agentes) → `lint` → `typecheck` → `test` → `build`, **em sequência**, parando no primeiro erro (§8.6: a política efetiva do pnpm entra desde a O2-IN-05.1). É o gate de toda tarefa. |
| `pnpm verify:supply-chain` / `pnpm verify:supply-chain:effective` | Só a verificação de supply chain (§8.6), sem e com a política efetiva lida do pnpm. O `verify` roda a segunda. |
| `pnpm verify:security` | SR-148/SEC-031: `pnpm audit --json` da árvore **completa** (o Electron e as ferramentas de build são devDependencies; o `--prod` não os vê) e `--prod`, mais `osv-scanner scan source -r .` com `docs/seguranca/scanners/osv-scanner.toml`. ALTA/CRITICA sem exceção válida reprova (exceção: id, `ignoreUntil` ≤ 90 dias, `NAO_ALCANCAVEL`/`SO_DEV`/`SEM_CORRECAO` + SEC-NNN; `SO_DEV` é recusado se o advisory alcança produção). Precisa de rede. Sem OSV-Scanner instalado o gate falha; `--skip-osv` registra `NAO_VERIFICADO` (o SR-148 não fica cumprido). **Fora do `pnpm verify`** (rede e ferramenta externa): rode antes de cada release e na O4. |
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

**Mecanismos que alteram a instalação** (`pnpmfile`, `globalPnpmfile`, `packageExtensions`, `patchedDependencies`,
`configDependencies`, `overrides`, `auditConfig`, `permissions`): nenhum existe hoje. Um arquivo `.pnpmfile.*` / `pnpmfile.*` na
raiz é proibido, sem exceção (código executado pelo pnpm na instalação). Cada uma dessas chaves só entra no `pnpm-workspace.yaml`
com uma linha nesta tabela (ID `PM-NN`, mesmo ID em comentário no YAML), justificativa e revisão do lead-seguranca. Além da linha:

- `permissions` (pnpm 12.11, escrito pelo `pnpm permissions approve`): libera scripts de build **e** skills de dependências, e
  ganha do `allowBuilds` quando os dois citam o mesmo pacote. Cada entrada nomeia **um** pacote (`nome` ou `nome@x.y.z`; nunca
  `"*"` nem padrão), só pode ter `build` (e `skills: false`), e o `build` precisa da linha do pacote na §8.3 com a mesma decisão.
  `skills: true` é proibido (§8.4). Prefira sempre o `allowBuilds`.
- `overrides`: só versão exata `x.y.z`. Alias `npm:outro@...`, faixa, `-` e `$ref` são proibidos (trocariam uma transitiva por um
  pacote sem ficha). `overrides`/`resolutions` em `package.json` são proibidos.
- `auditConfig`: cada GHSA/CVE ignorado também precisa da justificativa do `osv-scanner.toml` (SR-148).

| ID | Mecanismo | Justificativa | Revisar quando |
|---|---|---|---|

**Registro de pacotes:** só `https://registry.npmjs.org/`. `registry` no YAML só pode ter esse valor; `registries` (mapa por escopo,
inclusive `"@"`, que redireciona **todos** os pacotes) e `@escopo:registry` são proibidos, no YAML e em variáveis
`npm_config_*`/`pnpm_config_*`.

**Versão do pnpm:** `packageManager` da raiz é exatamente `pnpm@<versão da §1>` (pode ter `+sha512.<hash>`); outros `package.json`
repetem o mesmo valor ou não têm o campo. `devEngines` nunca usa `onFail: download` (baixaria e rodaria outro pnpm ou Node) e, para
`packageManager`, cita o mesmo pnpm com `onFail` ausente ou `error`.

**Arquivos de configuração fora da raiz:** o pnpm usa como raiz o `pnpm-workspace.yaml` mais próximo acima do diretório atual. Um
`pnpm-workspace.yaml` dentro de um pacote vira uma raiz nova **sem nenhuma** desta política (e com `verifyDepsBeforeRun` de volta a
`install`). Por isso `pnpm-workspace.y(a)ml`, `.npmrc` e `pnpmfile` são proibidos em qualquer pasta fora da raiz (só as pastas de nome literal
`node_modules` e `.git` ficam fora da varredura; `Node_Modules` ou a grafia em largura total são pastas comuns, SEC-048). A única exceção é um spike isolado em `tests/fixtures/` (fora do workspace), com linha `WS-NN`
abaixo e um arquivo que passa nas mesmas checagens da raiz (`packages: []`):

| ID | Arquivo | Justificativa | Revisar quando |
|---|---|---|---|
| WS-01 | `tests/fixtures/spike/observe-sea/pnpm-workspace.yaml` | Spike do SEA (O0): pasta isolada com `postject`, fora do workspace. O arquivo existe para que um `pnpm` rodado nela não suba até a raiz, e repete a política de supply chain da §8.2. | Quando o spike for removido |
| WS-02 | `tests/fixtures/spike/sdk/pnpm-workspace.yaml` | Spike do Agent SDK (O0-BE-01.2): pasta isolada com `@anthropic-ai/claude-agent-sdk` e `zod`, fora do workspace. Mesmo motivo, mesma política. | Quando o spike for removido |

### 8.3 Scripts de instalação aprovados (`allowBuilds`)

O pnpm 12 bloqueia scripts de instalação por padrão, e `strictDepBuilds: true` faz o install falhar diante de um pacote não revisado.
Nunca use `dangerouslyAllowAllBuilds`.

| Pacote | Decisão | Justificativa |
|---|---|---|
| `unrs-resolver` | negado | O `postinstall` (`napi-postinstall`) só confere o binário nativo e o baixa se faltar. O binário já vem como dependência opcional (`@unrs/resolver-binding-win32-x64-msvc`). Usado pelo `eslint-config-next` via `eslint-import-resolver-typescript`; o lint funciona sem o script. |
| `electron-winstaller` | negado | O script `install` (`script/select-7z-arch.js`) só escolhe o 7-Zip do alvo Squirrel.Windows. Chega como peer obrigatório (`electron-builder-squirrel-windows`) do `app-builder-lib`; o app usa só o alvo NSIS, então o Squirrel nunca roda. |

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
nenhum valor. Roda como primeira etapa do `pnpm verify`, **já com `--effective`** desde a O2-IN-05.1 (recomendação da O3-IN-CORR-01; custo cerca de 0,7 s; resultado em `docs/infra/evidencias/O2-IN-05-verify-supply-chain-effective.txt`: 34 checagens, todas PASS).

```bash
pnpm verify:supply-chain                                   # repositório atual, só as checagens estáticas
pnpm verify:supply-chain:effective                         # atalho de `node scripts/verify-supply-chain.mjs --effective` (o que o `pnpm verify` roda)
node scripts/verify-supply-chain.mjs --effective           # + política efetiva lida do próprio pnpm (recomendado)
node scripts/verify-supply-chain.mjs --root <dir>          # contra uma cópia (é o que os testes fazem)
pnpm test:scripts                                          # testes do script (node:test), em diretórios temporários
```

Com `--effective`, depois que **todas** as checagens estáticas passam, o script pergunta ao pnpm instalado o que ele aplica de fato
(`pnpm --version` e `pnpm config list --json`, só leitura, sem janela) na raiz e em cada pacote do workspace. Isso pega o que o
script não lê: configuração global do usuário, variáveis de ambiente novas, e qualquer diferença entre o que o script entende e o
que o pnpm entende. Se alguma checagem estática falhar, o pnpm não roda (a checagem efetiva sai como FAIL "não executada").

A saída tem uma linha por checagem (`PASS` ou `FAIL` + motivo). O código de saída é `0` quando tudo passa e `1` quando
qualquer checagem falha ou um arquivo não pode ser lido.

| Checagem | Requisito | Falha quando |
|---|---|---|
| `pnpm-workspace.yaml` legível | SR-145 | O YAML usa construção fora do subconjunto lido pelo script: âncora, alias, tag, merge `<<`, bloco `\|`/`>`, escalar multilinha, chave duplicada, tab na indentação, quebra de linha isolada (CR, U+0085, U+2028/9), caractere invisível ou espaço não ASCII em qualquer lugar (U+FEFF fora do início, U+00A0, U+200B, U+3000, controles bidi...), chave fora de ASCII imprimível (homóglifo, escape). Na dúvida, o script falha, não passa. |
| Grafia das chaves | SR-145 | Uma chave da política aparece com outra grafia (`dangerously-allow-all-builds`, `trust_lockfile`, largura total...; comparação com NFKC). |
| Chaves de topo (allowlist) | SR-145 | Uma chave de topo fora da lista revisada (`TOP_LEVEL_KEYS` no script). Uma opção nova do pnpm nunca entra em silêncio: para incluir, acrescente a chave na lista **com revisão do lead-seguranca** (e, se ela mexer na instalação, em `MECHANISM_KEYS`, com PM-NN). |
| `verifyDepsBeforeRun` | SR-145, SEC-047 | Ausente ou diferente de `warn`, `error` ou `false` (o padrão do pnpm e `install` disparam um `pnpm install` implícito num `pnpm run`, fora da trava de `_regras-paralelo.md` §1); vale também no `--effective` (raiz e pacotes), nas variáveis `pnpm_config_verify_deps_before_run` e no campo `pnpm` do `package.json`. |
| `verify` com lockfile congelado | SR-144, SC-01, **SEC-059** | O script `verify` da raiz não roda `pnpm install --frozen-lockfile`, ou o desfaz. **SEC-059 (corrigido pelo lead-infra):** a única instalação do `verify` tem de ser **exatamente** `pnpm install --frozen-lockfile`, encadeada só com `&&` — o gate recusa `||`, `;`, `|`, `&`, subshell, `--config.*` e qualquer outro `pnpm install/add/update/...`. |
| `registry` / `registries` | SR-145, SC-06 | `registry` diferente de `https://registry.npmjs.org/`; `registries` presente. |
| `permissions` | SR-145, SC-02, SC-17 | Seletor `"*"` ou padrão; `skills` diferente de `false`; chave que não seja `build`/`skills`; `build` sem linha na §8.3, com decisão diferente, ou contradizendo o `allowBuilds`. Exige também PM-NN (mecanismos). |
| `overrides` | SR-145, SR-147 | Valor que não é versão exata `x.y.z` (alias `npm:`, faixa, `-`, `$`). Exige também PM-NN. |
| `catalog` | §8.1 | Entrada de catálogo que não é versão exata nem `workspace:`. |
| Configuração aninhada | SR-144, SR-145 | `pnpm-workspace.y(a)ml`, `.npmrc` ou `pnpmfile` em qualquer pasta fora da raiz (fora `node_modules` e `.git`), `pnpm-workspace.yml` na raiz, ou link para diretório (não seguido). Exceção: `WS-NN` da §8.2, só em `tests/fixtures/`, com o arquivo passando nas mesmas checagens. |
| `packageManager` / `devEngines` | SR-145 | `packageManager` da raiz diferente de `pnpm@<versão da §1>`; outro `package.json` com valor diferente; `devEngines.*.onFail: download`; `devEngines.packageManager` com outro nome/versão ou `onFail` diferente de `error`; `packageManagerDependencies` do lockfile com outra versão. |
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
| Variáveis de ambiente | SR-145 | Uma variável `npm_config_*`/`pnpm_config_*` sobrescreve uma chave da política com valor mais fraco (ex.: `pnpm_config_trust_lockfile=true`), aponta outro registro (`pnpm_config_registry`, `*_registries`, `*_@escopo:registry`), define `permissions`/`overrides`/`auditConfig`/`packageManager*`/`pmOnFail`/`devEngines`, ou aponta outro arquivo rc (`userconfig`, `globalconfig`, `npmrc_auth_file`). |
| `.npmrc` | §8 | Existe `.npmrc` na raiz. |
| `package.json`: `resolutions`/`overrides` | SR-145 | Algum `package.json` do workspace tem `resolutions` ou `overrides` (o pnpm lê `resolutions` como overrides). Também falha qualquer chave da política no campo `pnpm`. |
| Política efetiva (`--effective`) | SR-145 | `pnpm --version` diferente da §1; `pnpm config list --json` na raiz com valor fora da política, registro diferente do oficial (ou outro registro servindo o escopo `"@"`), mecanismo ativo que não está no YAML; ou um pacote do workspace com configuração efetiva diferente da raiz. |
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

**Limites conhecidos:** sem `--effective`, o script não lê a configuração global do pnpm do usuário (`~/.npmrc`, config global);
com `--effective`, ela entra pelo que o `pnpm config list` mostra. O script não lê o conteúdo de um `pnpmfile` (ele é proibido).
Links para diretório fora de `node_modules` não são seguidos (e por isso falham). Ele também não substitui o install: as
checagens de idade e de confiança de cada versão são feitas pelo próprio pnpm no `pnpm install`.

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
| electron | 45.0.0 | 45.1.0 | A 45.0.0 foi publicada em 2026-10-21 e embute Node 24.22.0 (`NODE_MODULE_VERSION` 150), Chromium 156, V8 15.6. **SEC-031:** a 45.1.0 saiu em 2026-10-27T19:56Z e só passa da janela de 72 h do `minimumReleaseAge` em **2026-10-30**: **não force** (nada de `minimumReleaseAgeExclude`). Em 2026-10-30, ou depois: subir o catálogo para a 45.1.0 (ou o último patch da 45.x com 72 h), `pnpm install` sob a trava, `pnpm rebuild:native`/`check:native` (a ABI 150 deve seguir igual), `pnpm verify` e `pnpm smoke`. O gate de versão do `dist` é o SR-151 (O4). |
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
| `pnpm smoke` | `pnpm build` + smoke do **app real** em modo produção com Playwright (`_electron`): preload, ingestor, controle e host do SDK (§12.6). **Janela sempre oculta** (`ESCRITORIO_TEST_HIDE_WINDOW=1`) e **tudo isolado** numa pasta temporária (`ESCRITORIO_USER_DATA_DIR`, `LOCALAPPDATA`, `CLAUDE_CONFIG_DIR`, `ESCRITORIO_CLAUDE_SETTINGS_PATH`), mas sobe um Electron de verdade: **fora do `pnpm verify`**. |
| `pnpm smoke:visible` (ou `ESCRITORIO_SMOKE_VISIBLE=1 pnpm smoke`) | Mesma execução e mesmo isolamento, mas com a janela **visível**; grava `docs/infra/evidencias/O2-IN-05-app-visivel.png`. Só rode com a máquina livre. `pnpm --filter @escritorio/desktop smoke --dry-run [--visible]` mostra o plano e o isolamento sem iniciar nada. |
| `pnpm --filter @escritorio/desktop stage:hooks` | Monta `apps/desktop/release/resources/hooks/` para o empacotador (§12.8). Não compila nada. |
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

> Atualizado na O2-IN-04.1 e na O2-IN-05.1: o build agora também gera `control-server.mjs`, o host do SDK, o worker do ingestor (entrada fixa), `dist/migrations/` e **confere os bundles** (`scripts/check-bundles.ts`: o preload só faz `require("electron")`, o worker só importa `node:*`, `better-sqlite3` e `./chunks/*`). Entradas, saídas e decisões completas no **§12**; a tabela abaixo é a do desenho original (main e preload).

`apps/desktop/tsdown.config.ts` gera os bundles abaixo. **Build de release × build de dev (SEC-030/SR-136):** `pnpm build` é de release (o que o empacotador usa): sem source map, sem `sourceMappingURL`, e o suporte a dev (a origem `http://127.0.0.1:3417` e a CSP de desenvolvimento) é **removido** do código (`define __ESCRITORIO_DEV_BUILD__=false` + `minify: 'dce-only'`, lido em `src/main/build-mode.ts`). O `check-bundles` falha o build se achar `.map`, `sourceMappingURL=`, `'unsafe-eval'` ou `127.0.0.1:3417` no `dist/`. O build de dev (`pnpm dev` em watch, `pnpm --filter @escritorio/desktop build:dev`, e o `smoke:dev`, que o roda antes) liga `ESCRITORIO_DEV_BUILD=1`: tem source map e carrega o `next dev`; **não empacote** um `dist/` de dev (`check-bundles --dev` só pula a higiene). Em um build de release, `ESCRITORIO_RENDERER_URL` é ignorada com aviso. Seguem abertos para a O4: renderer dentro do ASAR com integridade (SR-135).

Bundles:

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
| Permissões: `setPermissionRequestHandler`, `setPermissionCheckHandler`, `setDevicePermissionHandler` e `setDisplayMediaRequestHandler` negam tudo; `setBluetoothPairingHandler` cancela; os seletores `select-hid-device`, `select-serial-port`, `select-usb-device` (sessão) e `select-bluetooth-device` (WebContents) cancelam; `setSpellCheckerEnabled(false)`. **Toda sessão** (`app.on('session-created')` em `index.ts`, idempotente por sessão), não só a padrão (SEC-025, SR-082/SR-085) | `src/main/security.ts` |
| `webRequest.onBeforeRequest` com filtro `<all_urls>` (qualquer esquema) e a decisão em `isAllowedRequest`: libera `app://escritorio`, `data:`, `blob:` da própria origem e, em dev, `devtools:` e o `next dev`; cancela o resto, inclusive `ftp:` e `chrome-extension:` (SEC-025). Um `net.fetch` do main para outro host também é cancelado (`ERR_BLOCKED_BY_CLIENT`) | `src/main/security.ts` + `src/main/request-policy.ts` |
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
- **SEC-026 / SR-083:** só se serve extensão da tabela de `mime.ts` (a própria allowlist: `.html .js .mjs .css .json .txt .svg` e imagens, fontes, áudio/vídeo, `.wasm`, `.webmanifest`). `.exe`, `.db`, `.map`, `.bat` e arquivo sem extensão → 400 antes de tocar o disco; nome começando por ponto (`.env`, `.git`) → 400; `%` restante depois da decodificação única (`%252e`) → 400. O handler só responde à própria página: `Sec-Fetch-Site` diferente de `same-origin`/`none` ou `Origin` diferente de `app://escritorio` → 403 (o `initiatorOrigin` do SR-083; o `protocol.handle` do Electron entrega um `Request` padrão, então o iniciador vem desses cabeçalhos).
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
| `apps/desktop/release/resources/hooks/` | Executáveis dos hooks + `manifest.json` para o empacotador (`stage:hooks`, §12.8) | ignorado (`release/`) |
| `docs/infra/evidencias/O2-IN-05-*.{txt,png}` | Evidências da O2-IN-05.1 (smoke do app real, `check:native`, `verify --effective`) | versionado |
| `apps/desktop/node_modules/electron/dist/` | Binário do Electron (baixado no primeiro uso) | ignorado |
| `%APPDATA%\Escritorio`, `%APPDATA%\Escritorio-dev` | userData do Electron/Chromium (perfil, localStorage) em produção e dev. O banco **não** fica aqui: o ADR-009 (REC-15) o põe em `%LOCALAPPDATA%\Escritorio\` (lead-dados) | fora do repo |
| `docs/infra/evidencias/O0-IN-01-desktop-*.png`, `O0-IN-01-pnpm-dev.txt`, `O0-IN-01-smoke-prod.txt` | Evidências da O0-IN-01.2 | versionado |

### 11.8 Problemas comuns

| Sintoma | Causa provável | O que fazer |
|---|---|---|
| "Downloading Electron binary..." no primeiro `dev`/`start`/`smoke` | O Electron 45 **não tem mais postinstall**: o binário é baixado no primeiro `require('electron')` (checksums conferidos pelo `checksums.json` do pacote; cache em `%LOCALAPPDATA%\electron\Cache`) | Normal. Para baixar antes: `pnpm --filter @escritorio/desktop exec install-electron` |
| `servidor de dev não reconhecido na porta 3417: ...` e a janela não abre | SEC-037/SR-080: o `dev.ts` confere pelo PID que quem escuta na 3417 é o `next dev` **desta** árvore do `pnpm dev` (Windows: `Get-NetTCPConnection` + `Win32_Process`, ancestral comum `turbo`/`pnpm`/`node`). Outro processo, outra conta, WSL ou um `next dev` de outro terminal falha de propósito | Encerre o dono da porta (§10) e rode `pnpm dev` na raiz; não suba o Next e o desktop em terminais separados |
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

> **Resolvido na O4-IN-02** (ver §14 e §12.9/§12.11). O instalador NSIS por usuário existe nos dois sabores (release e
> teste GT-18), com os fuses do SR-134, **o renderer dentro do `app.asar`** (não mais em `extraResources`), integridade
> do asar ligada e os hooks preparados no mesmo job. O build de teste (GT-18) tem o fuse `EnableNodeCliInspectArguments`
> ligado, então o Playwright **controla** o app empacotado de teste; o de release continua sem esse fuse. Os itens abaixo
> ficam como registro do desenho original.

- **Electron Fuses** (`@electron/fuses` no build): `RunAsNode` off, `EnableNodeOptionsEnvironmentVariable` off,
  `EnableNodeCliInspectArguments` off, `EnableEmbeddedAsarIntegrityValidation` on, `OnlyLoadAppFromAsar` on,
  `EnableCookieEncryption` on, `GrantFileProtocolExtraPrivileges` off. Atenção: com `EnableNodeCliInspectArguments` off o Playwright
  (`_electron` usa `--inspect=0`) não controla o app empacotado; o smoke continua no app sem empacotar, ou num build de teste sem esse fuse.
- **pnpm × electron-builder**: o `node-linker` padrão do pnpm (isolado, com symlinks) e a coleta de dependências do electron-builder
  precisam ser validados (alternativas: `node-linker: hoisted` só para o pacote do desktop, ou o coletor pnpm do electron-builder).
  Como o main é um bundle, só os módulos nativos precisam ir em `node_modules` do app.
- ~~`extraResources` de `apps/web/out` → `renderer/`~~ **Mudou na O4-IN-02 (SEC-030/SR-135):** o renderer vai **dentro**
  do `app.asar` (`renderer/`), coberto pela validação de integridade; `resolveRendererRoot` empacotado devolve
  `<appPath>/renderer` e **não** existe mais `resources\renderer`. `npmRebuild: false` e `asarUnpack` dos `.node`
  continuam (§11.6, §12.9).
- Ícone, NSIS, `productName` **"Abajur"** (código "Escritorio") no instalador — **sem assinatura** (premissa do usuário).
- ADR-009 (REC-20): aviso de fim de suporte do Electron embutido no build e rotina mensal de atualização/rebuild.
- **O2-IN-05.1:** o que vai para o asar, para `asarUnpack` e para `extraResources` está na tabela do §12.9; o **AppUserModelID** `app.escritorio.desktop` (§12.10) tem de ser o `appId` do instalador; e o `install` dos hooks grava na pasta `<resources>\hooks`, que é só leitura em `Program Files`/MSIX: decisão pedida no §12.11.

### 11.10 Dados do usuário: desinstalação e "apagar projeto" (pedido O3-CORR-1-dados §3)

Tudo o que o app grava de pessoal fica em `%LOCALAPPDATA%\Escritorio\` (banco, estado do controle, transcripts, logs), em
`%USERPROFILE%\.abajur\` (USO-01: `spool\`, `control\` com `ctl.key` e `ctl.key.sealed`, e `diag\` dos hooks) e em
`%APPDATA%\Escritorio` (perfil do Chromium). Os três são **dados pessoais**: o instalador (O4) nunca os apaga
sozinho numa atualização, e a desinstalação pergunta antes de apagá-los.

| Item | Caminho | Quando é removido |
|---|---|---|
| Banco SQLite | `%LOCALAPPDATA%\Escritorio\escritorio.db`, mais `-wal` e `-shm` | Desinstalação com "remover meus dados"; "apagar projeto" apaga só as linhas do projeto (com `secure_delete`, `incremental_vacuum` e `wal_checkpoint(TRUNCATE)`) |
| **Backups de migration** | `%LOCALAPPDATA%\Escritorio\escritorio.db.bak-v<versão>-<data>` (no máximo 3, ao lado do banco) | **Junto com o banco**, na desinstalação com remoção de dados, e **também** em "apagar projeto" (`packages/db/src/repos/delete-project.ts` remove `<db>.bak-v*`; senão o texto antigo sobrevive no backup) |
| Estado do controle, transcripts, logs, backups do `settings.json` | subpastas de `%LOCALAPPDATA%\Escritorio\` | Desinstalação com "remover meus dados" |
| **Spool, chave do controle e diagnóstico dos hooks** (USO-01) | `%USERPROFILE%\.abajur\{spool,control,diag}` (sem `*.db`) | Desinstalação com "remover meus dados"; sem apagar dados a pasta é preservada. A guarda recusa nome diferente de `.abajur` e pasta que seja junction/symlink (a pasta é pulada, as outras duas continuam) |
| Perfil do Chromium | `%APPDATA%\Escritorio` | Desinstalação com "remover meus dados" |

Regra para o script de desinstalação (NSIS, O4): apagar `escritorio.db*` com o glob `escritorio.db.bak-v*` incluído, nunca só
`escritorio.db`, e conferir depois que `%LOCALAPPDATA%\Escritorio\` não tem mais `*.db`, `*.db-wal`, `*.db-shm` nem `*.bak-v*`. Os
hooks instalados no `settings.json` do Claude Code são removidos pelo desinstalador dos hooks (`@escritorio/hooks`), não por esta
limpeza. Os smokes e testes não tocam nessas pastas (rodam isolados, §12.6).

**O que o desinstalador faz de fato (O4-IN-02, `apps/desktop/build/installer.nsh`), provado por `smoke:installed`:**
numa **atualização** (`/KEEP_APP_DATA` / `--updated`) não mexe em hooks nem em dados. Numa **desinstalação real**, antes
de remover qualquer arquivo, roda `<app>.exe --escritorio-uninstall-hooks` (remove **só** as entradas do app do
`settings.json`, com backup datado em `%LOCALAPPDATA%\Escritorio\backups`; o hook de terceiros fica intacto). Depois,
só com confirmação, apaga os dados: na produção, **nunca** no `/S` (só no MessageBox interativo, padrão NÃO); no build
de teste, só com `/S --escritorio-test-delete-data` e `ESCRITORIO_TEST_UNINSTALL_DATA_ROOT` dentro de `%TEMP%`. A função
de apagar é a **mesma** nos dois sabores; muda só de onde vêm as raízes (produção: `LOCALAPPDATA`/`APPDATA`; teste: a
raiz de teste em `%TEMP%`) e a confirmação. Guardas: o build de teste aborta (saída 3) se `CLAUDE_CONFIG_DIR`/`LOCALAPPDATA`
não estiverem em `%TEMP%`, e recusa qualquer raiz que não termine em `\Escritorio`. Códigos de saída no §14.5. Atalhos
(área de trabalho e menu Iniciar) e a chave de desinstalação em HKCU são removidos pela remoção padrão do template NSIS.

## 12. Build do desktop com os workers da onda 2 (O2-IN-04.1 e O2-IN-05.1)

Atualiza o §11.2 (que descreve só `main` e `preload`) e o §11.6 (a regra de `dependencies`). Donos: `tsdown.config.ts`, `scripts/**` e a documentação são da infra; os arquivos de entrada dos workers são de cada lead de backend.

### 12.1 Entradas e saídas (`pnpm --filter @escritorio/desktop build`)

O `build` roda `tsdown && node scripts/check-bundles.ts && node scripts/csp-manifest.ts && node scripts/copy-migrations.ts` (cerca de 1 a 3 s). O `tsdown.config.ts` tem **três** configs, cada uma com o seu `outDir`, então o `clean: true` de uma nunca apaga a saída de outra.

| Config | Entrada (fonte) | Saída | Quem a carrega |
|---|---|---|---|
| `main` | `src/main/index.ts` | `dist/main/index.mjs` | Electron (`main` do `package.json`) |
| `main` | `src/main/control/host/utility-entry.ts` | `dist/main/control-server.mjs` | `utilityProcess.fork` em `control/index.ts` (`CONTROL_ENTRY_FILE`) |
| `main` | `src/main/ingest/worker/entry.ts` (**entrada fixa**: sem o arquivo o build falha) | `dist/main/ingest-worker.mjs` | `worker_thread` do ingestor (O2-BE-03c); `INGEST_WORKER_FILE` em `ipc/runtime-electron.ts` |
| `main` (compartilhado) | código comum às entradas (zod, contratos, protocolo do pipe) | `dist/main/chunks/*.mjs` | `import` relativo das três saídas acima |
| `session-host` | `src/session-host/worker/entry.ts` | `dist/session-host/index.mjs` | `defaultWorkerPath` em `session-host-bridge.ts` |
| `preload` | `src/preload/index.ts` | `dist/preload/index.cjs` | `BrowserWindow` |
| (script) | `apps/web/out/**/*.html` | `dist/renderer-csp.json` | protocolo `app://` |
| (script) | os bundles acima | relatório `PASS`/`FAIL` por bundle (código de saída 1 se algum falhar) | `scripts/check-bundles.ts` (§12.1, lista de cada bundle em `scripts/lib/bundle-checks.ts`) |
| (script) | `packages/db/src/migrations/**` | `dist/migrations/NNNN_name/{up,down}.sql` | consumidor do `@escritorio/db` (§12.3) |

- As entradas de `dist/main` estão na **mesma** config porque `dist/main` é o `outDir` de todas: duas configs com o mesmo `outDir` e `clean: true` se apagariam. O custo é o `dist/main/chunks/` (o tsdown extrai o código comum); o `failOnWarn` não reclamou. **O empacotador deve incluir `dist/**` inteiro, não só `dist/main/index.mjs`.** O `utilityProcess.fork` lê o `.mjs` (e o chunk que ele importa) de dentro do `app.asar` normalmente.
- Todas as configs de Node/Electron usam a mesma política de dependências: `electron`, os módulos nativos e o SDK ficam **fora** do bundle (`neverBundle`); só `@escritorio/*` (fonte TS, sempre embutido), `zod` e `drizzle-orm` podem ser embutidos (`onlyBundle`); qualquer outro pacote de `node_modules` embutido **quebra o build**. `drizzle-orm` entrou na allowlist nesta tarefa porque `@escritorio/db` o importa (JavaScript puro, ficha em `dependencias.md`); provado com um build de teste de um worker que importa `@escritorio/db`: `better-sqlite3` externo e nenhum outro pacote puxado.
- **O que cada bundle ainda carrega (conferido no build, O2-IN-05.1):** `preload` = só `require("electron")` (a config `preload` tem `alwaysBundle: [/^@escritorio\//]`, como `nodeDeps`; sem isso o `dist/preload/index.cjs` mantinha `require("@escritorio/contracts")`, que um preload com sandbox não resolve, e nada era exposto ao renderer); `ingest-worker` = `node:*`, `better-sqlite3` e `./chunks/*` (o `drizzle-orm` e o `zod` ficam dentro dos chunks); `main` = o mesmo mais `electron`; `control-server` = `node:*` e chunks; `session-host` = `node:*` e `@anthropic-ai/claude-agent-sdk`. Um pacote solto a mais, um `import` que sai de `dist/main/chunks` ou um bundle ausente **quebra o build**. Testes: `src/main/bundle-checks.test.ts`.
- O `import.meta.url` do `@escritorio/db` bundlado aponta para `dist/main/`, por isso `DEFAULT_MIGRATIONS_DIR` do pacote **não** serve no app (§12.3).

### 12.2 Host do SDK: `@anthropic-ai/claude-agent-sdk` fica externo

Decisão: **externo**, em `dependencies` de `apps/desktop/package.json` (já está). Evidência:

1. `src/session-host/options.ts` (`resolveBundledClaudeExecutable`) acha o SDK por nome com `createRequire(import.meta.url).resolve('@anthropic-ai/claude-agent-sdk')` e, **a partir dele**, o executável `@anthropic-ai/claude-agent-sdk-win32-x64/claude.exe` (dependência opcional do SDK; com o layout estrito do pnpm ele não resolve direto do app). Embutir o SDK não dispensaria o pacote no disco, só duplicaria 1,3 MB de código de terceiros no nosso bundle.
2. O `sdk.mjs` importa apenas módulos nativos do Node (verificado: `path`, `fs`, `child_process`, `crypto`, `os`...). Os `peerDependencies` (`@anthropic-ai/sdk`, `@modelcontextprotocol/sdk`, `zod`) não são importados em tempo de execução na 0.3.310, então nada além do pacote e do binário precisa ir junto.
3. Para o empacotador (O4): levar `node_modules/@anthropic-ai/claude-agent-sdk` e `node_modules/@anthropic-ai/claude-agent-sdk-win32-x64` (sem os outros sistemas). O `claude.exe` **não executa de dentro do asar**: `asarUnpack` para `**/claude-agent-sdk-win32-x64/**`. O `toUnpackedPath` do `options.ts` já troca `.asar` por `.asar.unpacked` quando a cópia existe. A licença do SDK é proprietária (ficha em `dependencias.md`).

### 12.3 Migrations do banco

`packages/db/src/migrate.ts` lê `NNNN_name/{up,down}.sql` do disco, relativo ao `import.meta.url`. Depois do bundle isso aponta para `dist/main/migrations/` (vazio). A solução, sem tocar em `packages/**`:

- `scripts/copy-migrations.ts` (encadeado no `build`) copia `packages/db/src/migrations/` para **`apps/desktop/dist/migrations/`**, byte a byte (o checksum gravado é o SHA-256 do `up.sql`; converter fim de linha daria `CHECKSUM_MISMATCH` em bancos existentes), apaga a cópia anterior, valida a estrutura (só pastas `NNNN_nome` com exatamente `up.sql` e `down.sql`) e confere o SHA-256 de cada arquivo depois de copiar.
- **Convenção para o consumidor:** passar `migrationsDir` explicitamente. `src/main/migrations-dir.ts` exporta `resolveMigrationsDir(appPath)` = `path.join(appPath, 'dist', 'migrations')`:

```ts
// main (ingestor, controle, qualquer dono do banco)
const db = openDatabase({ path, migrate: false }); // openDatabase migra com DEFAULT_MIGRATIONS_DIR: no app, desligue
migrateUp(db, { migrationsDir: resolveMigrationsDir(app.getAppPath()) });
```

  Em worker/utilityProcess sem `app`, o main passa o `app.getAppPath()` (ou o caminho já resolvido) na mensagem de init.
- **Empacotado:** `app.getAppPath()` é `<instalação>/resources/app.asar`. Os `.sql` **não precisam de `asarUnpack`**: provado com um `app.asar` montado à mão, lido por (a) um `utilityProcess`, (b) o Electron como Node e (c) um main real; `existsSync`, `readdirSync({ withFileTypes })` e `readFileSync` funcionam e o `migrateUp` aplica as migrations de dentro do asar. (Não foi testado com o `electron-builder`: reconferir na O4.)
- Testes: `src/main/migrations-copy.test.ts` (mesmos arquivos e hashes, cópia byte a byte, cópia anterior substituída, estrutura inválida recusada, adulteração detectada, convenção) e o próprio script, que falha o build se a cópia diferir.

### 12.4 Worker do ingestor: entrada fixa

`src/main/ingest/` é do lead-backend #6. Até a O2-IN-05.1 a entrada era condicional (`INGEST_WORKER_CANDIDATES` + `existsSync`): sem o arquivo o build passava e o runtime caía em `mode: 'inline'` com um único aviso (`[runtime] ingest_worker_missing`), ou seja, o app rodava sem o worker em silêncio. Agora a entrada é **fixa** no `tsdown.config.ts` e o build falha se o arquivo sumir:

| O quê | Valor |
|---|---|
| Arquivo de entrada | `apps/desktop/src/main/ingest/worker/entry.ts` |
| Saída | `apps/desktop/dist/main/ingest-worker.mjs` (ESM, mesmo diretório do `index.mjs`; o código comum vai para `dist/main/chunks/`) |
| Caminho em runtime | `path.join(import.meta.dirname, INGEST_WORKER_FILE)` em `ipc/runtime-electron.ts` (a constante é `ingest-worker.mjs`) |
| Pode importar | `@escritorio/*`, `zod`, `drizzle-orm` (embutidos), `better-sqlite3` (externo) e módulos do Node. Outro pacote: acrescentar a `BUNDLED_PACKAGES` ou `NATIVE_MODULES` **conscientemente** no `tsdown.config.ts` |
| O que o build confere | `scripts/check-bundles.ts`: o worker e os chunks que ele importa só carregam `node:*`, `better-sqlite3` e `./chunks/*` (hoje: `node:crypto`, `node:fs`, `node:fs/promises`, `node:path`, `node:url`, `node:worker_threads`, `node:zlib`) |
| Se o arquivo mudar de nome | Mudar a linha `'ingest-worker'` do `tsdown.config.ts` (e o teste `bundle-checks.test.ts` confere que todo arquivo de entrada existe) |

O `ingest/ports.ts` ainda tem `mode: 'inline'` como reserva (testes); o app real sobe com `worker` e o smoke (§12.6) prova isso: `ingest=live`, nenhum `[runtime] ingest_*` no log e o evento de um spool chega ao renderer e ao banco. Migrations: o worker recebe o caminho resolvido por `resolveMigrationsDir(app.getAppPath())` (§12.3).

### 12.5 Nativo (`better-sqlite3`) e banco dentro do Electron

- `better-sqlite3` segue em `NATIVE_MODULES` (externo, `neverBundle`) e agora está em `dependencies` do `apps/desktop/package.json` (acrescentado pela O2-BE-03c junto com `@escritorio/db`). `drizzle-orm` **não** vai em `dependencies`: é embutido.
- É Node-API (13.x): `rebuild:native` não compila nada (`=> shared`), só prova que o mesmo binário carrega no Node 24 (ABI 137) e no Electron 45 (ABI 150). O `check:native` e o `rebuild:native` agora **também abrem o banco real** (`@escritorio/db` + as migrations copiadas como o build copia) em dois modos, sem janela e com `windowsHide: true`: `electron-node` (`ELECTRON_RUN_AS_NODE=1`, o que um worker executa) e `electron-main` (processo main real do Electron, GPU desligada, `userData` numa pasta temporária, nenhuma `BrowserWindow`, encerra com `app.exit`). Cada modo abre `:memory:` e um arquivo, aplica as migrations, reabre somente leitura, desce a 0 e sobe de novo (os `down.sql` copiados).
- **`worker_thread` dentro do Electron 45 (O2-IN-05.1, pedido O2-BE-03c §1.8):** o mesmo probe tem um último passo em que um `worker_thread` do próprio processo (`scripts/electron-db-worker.mjs`) abre um banco em arquivo com o `@escritorio/db`, aplica as migrations e grava uma linha, como o worker do ingestor faz no app; a thread principal reabre o arquivo somente leitura e confere a versão. Roda nos dois modos (`electron-node` e `electron-main`, este sem janela). Saída em `docs/infra/evidencias/O2-IN-05-check-native.txt`: `worker_thread #1 (process node, ABI 150) opened a file db, migrated to v1 and wrote 1 row(s)`.
- O mesmo teste roda no Vitest: `src/main/electron-db.test.ts` (usa `scripts/lib/db-probe.ts`; só é pulado se o binário do Electron nunca foi baixado, para não baixar nada durante os testes).
- Armadilha achada: um main **ESM** que ainda está avaliando (top-level `await`) **bloqueia o evento `ready`** do Electron (o processo fica pendurado). Por isso `scripts/electron-db-main.mjs` e o probe não usam `await` no nível do módulo. O `src/main/index.ts` já evita isso.
- Sem `asarUnpack` para o `.node` o `better-sqlite3` não carrega empacotado: regra de `**/*.node` e `prebuilds/` já listada no §11.6 e §11.9. Só a plataforma `win32-x64` interessa.

### 12.6 Smoke do app real (janela oculta e isolado)

`pnpm smoke` (ou `pnpm --filter @escritorio/desktop smoke`) sobe o app de verdade, em modo produção, e **nunca mostra janela** (`pnpm smoke:visible` é a exceção pedida, abaixo). Última execução: `docs/infra/evidencias/O2-IN-05-smoke-prod.txt`.

**Isolamento** (uma pasta temporária por execução, removida no fim; `scripts/lib/smoke-sandbox.ts`):

| Variável do app | Aponta para | Protege |
|---|---|---|
| `LOCALAPPDATA` | `<tmp>\localappdata` | `%LOCALAPPDATA%\Escritorio` (banco, spool, chave e estado do controle, transcripts, logs) |
| `ESCRITORIO_USER_DATA_DIR` | `<tmp>\userData` | `%APPDATA%\Escritorio` (perfil do Chromium; o lock de instância única também sai de lá, então o smoke roda com o app instalado aberto) |
| `CLAUDE_CONFIG_DIR` | `<tmp>\claude-config` (vazia) | `~/.claude`: o ingestor e os transcripts só **leem** `projects\` |
| `ESCRITORIO_CLAUDE_SETTINGS_PATH` | `<tmp>\claude-settings\settings.json` (não existe) | o `settings.json` real: nenhum hook real é instalado ou alterado |

`USERPROFILE` aponta para `<tmp>\home` (USO-01: o app grava `%USERPROFILE%\.abajur`, spool e chave dos hooks); `HOME` não é trocado. **Prova** de que nada do usuário foi tocado: o smoke lista (nome, tamanho e data de modificação, nunca o conteúdo) `%APPDATA%\Escritorio*`, `%LOCALAPPDATA%\Escritorio`, `%USERPROFILE%\.abajur` e o `settings.json` real antes de iniciar e de novo depois, e **falha** se qualquer entrada foi acrescentada, removida ou alterada (`entriesCompared`, `added`, `removed`, `changed` no log). Limite: uma instância real do app (ou do Claude Code) escrevendo nessas pastas durante os ~10 s do smoke apareceria como mudança.

**O que a execução prova** (cada item com a evidência no log):

| | Check |
|---|---|
| a | Preload: `window.escritorioShell.preload === 'escritorio'`; `window.escritorio` existe, congelado, com exatamente as chaves de `IPC_METHOD_NAMES` (46), todas funções, sem `ipcRenderer`/`send`/`invoke`/`on`; `dist/preload/index.cjs` só faz `require("electron")` |
| b | Ingestor: nenhum `[runtime] ingest_worker_missing`/`ingest_start_failed`/`start_failed`/`ingest:*`; `getConnectionState().ingest === 'live'` (aguarda até 20 s; pode passar por `catching_up`); `escritorio.db` criado; **uma linha de spool** no formato do hook, escrita em `<tmp>\localappdata\Escritorio\spool\<dia>\<sessão>.jsonl`, chega ao renderer por `onEvents`, aparece em `listSessions()` e `lastEventAt` fica preenchido; depois de fechar o app, o banco aberto **somente leitura** (processo filho `scripts/read-smoke-db.mjs`) tem `schema_migrations` igual às migrations de `dist/migrations` e o evento gravado |
| c | Controle: `[control] server up` **uma vez** e nenhum `server down`; pipe `\\.\pipe\escritorio-ctl-<SID>`; `utilityProcess` `escritorio-control`; `getConnectionState().controlServer === 'up'` |
| d | Host do SDK, **sem chave e sem criar sessão** (a API da Anthropic nunca é chamada): nenhum `session_host_start_failed`/`[runtime] host_*`; `dist/session-host/index.mjs`; o SDK e o `claude.exe` de `@anthropic-ai/claude-agent-sdk-win32-x64` resolvem (297 MB); `getHostedSessionInfo(<id desconhecido>)` devolve `SESSION_NOT_FOUND` (e não `HOST_UNAVAILABLE`, que é o que o preload devolve quando o main ainda não registrou os handlers) e `getApiKeyStatus()` devolve `configured: false`. O `utilityProcess` do host **só existe sob demanda** (quando uma sessão hospedada é criada), então não aparece em `getAppMetrics`; o log do check diz isso |
| e | Nenhuma linha `[runtime] ...` inesperada, durante a execução e incluindo o desligamento. Numa execução limpa e isolada **nenhuma** é esperada (`EXPECTED_RUNTIME_CODES` em `scripts/lib/smoke-log.ts` está vazio; acrescente um código ali, com o motivo, quando ele passar a ser esperado). Linhas `[control]` vistas: `server up` e, no desligamento, `server down (exit_0)` |
| f | Janela oculta (`isVisible() === false` e sem foco) e `ESCRITORIO_TEST_HIDE_WINDOW` continuam valendo |

Os checks anteriores (CSP, path traversal, DevTools, 404, `window.open`...) continuam. Três mudanças neles:

- o `<title>` esperado é `Abajur` (`APP_NAME` de `apps/web/src/lib/i18n/index.ts`; a janela do Electron continua `Escritório`) e o `<h1>` só precisa ter texto;
- **violações de CSP por `eval` bloqueado e capturado** são contadas e listadas, não derrubam o check de carregamento: hoje é só a sondagem de recurso do zod 4 (`Function("")` dentro de um `try`/`catch`, `allowsEval`), que gera 1 violação por carga (`evalProbesBlockedAndCaught: 1`). Qualquer outra violação ainda falha. A correção é do `apps/web` (`z.config({ jitless: true })` antes do primeiro schema: pedido em `docs/techlead/pedidos/O2-IN-05.md`);
- o check do `eval("1")` deliberado agora só olha violações **posteriores** ao `eval` (antes ele achava qualquer violação de `eval` da carga e passaria mesmo com a CSP frouxa).

**Como o smoke lê o log do main.** Os códigos `[runtime] ...` e a linha `[control] server up` são o que prova "sem falha" nos checks b, c, d e e, então o smoke precisa ver **todas** as linhas desde o primeiro byte. Um `app.process().stdout.on('data')` ligado depois do `launch()` do Playwright **perde as primeiras linhas** (o `launch` só devolve com o app já rodando, e `[runtime] ingest_worker_missing` sai logo no início): com o worker removido de `dist`, o smoke chegou a passar o check "sem falha do ingestor" por isso. Por isso o app sob teste é iniciado com `-r scripts/smoke-main-logger.cjs` (um script de teste, nunca do app), que copia tudo o que o main escreve em stdout/stderr para `<tmp>\main.log`; o smoke lê esse arquivo. `NODE_OPTIONS=--require` não serve: o Playwright o remove do ambiente do Electron.

**Limites de tempo.** O smoke leva cerca de 10 a 40 s. O desligamento do app (`will-quit`, teto de 20 s no `runtime-electron.ts`) tem 30 s no smoke: passado isso o check "the app closed by itself" falha e o main é morto; a remoção da pasta temporária tem 20 s; e um vigia de 180 s mata o app e termina a execução com código 1. O processo sempre termina com `process.exit` explícito (um filho do Electron que sobrou mantinha pipes abertos e deixava o Node esperando por minutos). Se a pasta temporária não puder ser removida, ela fica em `%TEMP%\esc-smoke-*` e o check "temporary folder of the run removed" falha.

**Contra-provas** (saídas em `docs/infra/evidencias/O2-IN-05-contra-provas.txt`): sem o `ingest-worker.mjs` o smoke falha 7 checks (bundle ausente, `[runtime] ingest_worker_missing`, runtime inesperado duas vezes, desligamento em mais de 30 s e a pasta temporária que o app ainda segura); com um `require("@escritorio/contracts")` na primeira linha do preload falha 12 (sem `window.escritorio`, sem IPC, sem ingestão). Observação para o lead-backend: sem o worker (modo `inline`) o ingestor funciona (`live`, o evento chega), mas o app **não desliga em 30 s**, apesar do teto de 20 s do `runtime-electron.ts`.

**Modo visível** (`pnpm smoke:visible`): mesma execução e mesmo isolamento, sem `ESCRITORIO_TEST_HIDE_WINDOW`; a janela aparece, o check `f` passa a exigir `isVisible() === true` e o PNG vai para `docs/infra/evidencias/O2-IN-05-app-visivel.png` (o da execução oculta é `O2-IN-05-desktop-prod.png`; as imagens antigas ficam). `--dry-run` (também com `--visible`) imprime o plano e confere o isolamento sem iniciar o Electron.

Regras que seguem valendo (O2-IN-04.1): `page.screenshot` do Playwright espera um quadro visível e estoura numa janela nunca exibida, então a captura usa `webContents.capturePage()`; `backgroundThrottling` é desligado na janela oculta; todos os filhos rodam com `windowsHide` (o Playwright já inicia o processo assim). Contra-prova da O2-IN-04.1: sem `control-server.mjs` o smoke falha.

**SEC-058 (dono da porta 3417 do `pnpm dev`, corrigido pelo lead-infra).** Três defesas, nos arquivos
`scripts/lib/port-owner.ts`, `scripts/lib/dev-renderer.ts`, `scripts/dev.ts` e `scripts/smoke.ts`: (a) a cadeia de
ancestrais do dono da porta confere a **data de criação** de cada processo, então um PID reciclado não liga ninguém à
árvore do `pnpm dev`; (b) o `dev.ts` continua vigiando o dono da porta com a janela aberta (`netstat` a cada 1 s,
checagem completa a cada 30 s); se o ouvinte muda ou some, a janela é fechada **antes** de uma recarga e só reabre
depois de o novo ouvinte passar na checagem completa; (c) `smoke --dev` / `smoke:dev` sobe o **próprio** `next dev`
como filho e só abre a janela depois do `assertPortOwner` — a porta 3417 precisa estar livre (um `next dev` de outro
terminal faz o smoke falhar de propósito).

### 12.7 Problemas comuns (acréscimo ao §11.8)

| Sintoma | Causa provável | O que fazer |
|---|---|---|
| `[control] server down (control_entry_missing)` no log do main | `dist/main/control-server.mjs` não existe (build antigo ou `dist` apagado) | `pnpm --filter @escritorio/desktop build` |
| `migrations folder not found: ...dist\main\migrations` | O consumidor usou `DEFAULT_MIGRATIONS_DIR` do `@escritorio/db` bundlado | Passar `migrationsDir: resolveMigrationsDir(app.getAppPath())` (§12.3) |
| Build falha por pacote fora da allowlist | Um worker importou um pacote de `node_modules` que não está em `onlyBundle` | §12.1: `BUNDLED_PACKAGES` (embutir) ou `NATIVE_MODULES` (externo), com justificativa e ficha em `dependencias.md` |
| `check:native` pendurado ou "the probe wrote no result" no modo `electron-main` | `await` no nível do módulo no main ESM (bloqueia `ready`) ou erro que abriria o diálogo de erro do Electron | `scripts/electron-db-main.mjs` captura as falhas; não use top-level await em entrada de main |
| Smoke: `page.screenshot` com timeout | Janela oculta | Já tratado (`capturePage`); em outro script, use o mesmo caminho |
| `ESCRITORIO_TEST_HIDE_WINDOW "x" is not allowed` | Valor diferente de `1`/`true`/`0`/`false` | Corrija o valor; o app encerra de propósito |
| `ESCRITORIO_USER_DATA_DIR is not allowed: ...` | Valor relativo, UNC, com `..`, raiz de disco ou caractere inválido (o app encerra de propósito em vez de cair no perfil real) | Use um caminho absoluto local (`C:\...`); só vale fora do app empacotado (§12.10) |
| `dist/preload/index.cjs` com `require("@escritorio/...")`, tela sem API (`window.escritorio` ausente) | O preload voltou a deixar um pacote interno de fora do bundle | `alwaysBundle` da config `preload`; o `check-bundles` já falha o build (§12.1) |
| Build: `missing bundle dist/main/ingest-worker.mjs` ou erro de entrada não resolvida | Sumiu `src/main/ingest/worker/entry.ts` (ou foi renomeado) | Restaure o arquivo ou mude a entrada `'ingest-worker'` do `tsdown.config.ts` (§12.4) |
| `stage:hooks failed (REDACT_VERSION_MISMATCH)` | O hook foi compilado com outra versão do `rules.json` (o catálogo muda a cada correção do redact) | Rode os 3 comandos do §12.8, em ordem, com o `rules.json` final |
| `stage:hooks failed (NOT_PRODUCTION_BUILD)` | Os exes em `target/release` são o build de teste (`build:native:test`, `test:native`, `bench:native` refazem os exes com `test-args`) | Rode os 3 comandos do §12.8, em ordem |
| Smoke: "real ... untouched" falha | Outro processo (o app instalado, o Claude Code) gravou nas pastas observadas durante a execução, ou o app sob teste escapou do isolamento | Rode de novo sem o app aberto; se persistir, o log lista até 5 entradas diferentes: o caminho mostra quem escapou |

### 12.8 Hooks para o empacotador (`stage:hooks`)

O app empacotado procura os executáveis em `<process.resourcesPath>\hooks` (`PACKAGED_HOOKS_DIR_NAME` em `src/main/hooks-config/paths.ts`); sem empacotar, em `ESCRITORIO_HOOKS_BIN_DIR` se definida; senão em `apps/desktop/release/resources/hooks/` (saída do `stage:hooks`) quando ela tem `manifest.json`; senão em `packages/hooks/native/target/release` (que precisa do `make-manifest`: sem ele o app responde `HOOKS_BINARIES_MISSING` ao instalar os hooks). A pasta que o empacotador copia para lá é **`apps/desktop/release/resources/hooks/`** (`release/` está no `.gitignore`), com exatamente:

`escritorio-hook.exe`, `escritorio-hook-ctl.exe` e `manifest.json`. **Nunca** `escritorio-hook.json`: ele é por máquina e o `install` dos hooks o grava no app instalado.

**REDACT_VERSION (SEC-038, G-RX-13):** o `stage:hooks` roda `escritorio-hook.exe version` (a única coisa que ele executa) e exige o mesmo `REDACT_VERSION` do `@escritorio/core/redact` e `rules_source: core`, no `target/release` e na cópia preparada. O catálogo é compilado no exe (`build.rs`), então **mudou o `packages/core/redact/rules.json` → refaça os 3 passos**. Um hook de catálogo antigo falha com `REDACT_VERSION_MISMATCH` e o comando de rebuild; o manifesto sozinho não percebe (os hashes do exe antigo batem).

Ordem (cada passo é um comando; o `stage:hooks` só confere e copia, e roda `version` no hook):

```powershell
pnpm --filter @escritorio/hooks build:native                      # cargo release, SEM test-args (lento; -j 4)
node packages/hooks/scripts/make-manifest.mjs packages/hooks/native/target/release <versão>
pnpm --filter @escritorio/desktop stage:hooks                     # [--bin-dir <pasta>] para outra origem
```

O que o `stage:hooks` impõe (`scripts/lib/stage-hooks.ts`, testes em `src/main/stage-hooks.test.ts`); falha com a mensagem e os comandos exatos:

| Checagem | Por quê |
|---|---|
| Os dois exes e o `manifest.json` existem em `<binDir>` | `FILES_MISSING` / `BIN_DIR_MISSING` |
| **Os dois exes são o build de produção.** O binário de produção não compila o parser de argumentos de teste (SEC-020): não tem as strings `--spool-dir`, `--key-file`, `--pipe`, `--allow`, e tem as saídas `config-absent` e `config-ignored` (o `production_gate`). O build `test-args` tem as primeiras e não tem `config-absent`. O script lê os bytes (não executa nada). Sem nenhum dos dois grupos de marcas, recusa (`unknown`) | `NOT_PRODUCTION_BUILD`. Um exe de teste instalado como hook aceitaria `--pipe`/`--key-file` e abriria mão da garantia de que só o `escritorio-hook.json` configura o hook |
| `verifyManifest` de `@escritorio/hooks` passa (SHA-256 e tamanho de cada exe) | `MANIFEST_MISMATCH`: o manifesto foi feito antes de os exes mudarem. **Refaça o `make-manifest` logo depois do `build:native`**, nunca depois de um `test:native`/`bench:native` |
| O manifesto não lista `escritorio-hook.json` | `PER_MACHINE_CONFIG_LISTED`: uma execução sem empacotar do app gravou o arquivo em `target/release`; apague-o e refaça o `make-manifest` |
| A pasta de destino só tem arquivos que este script grava | `DEST_NOT_EMPTY` |
| A cópia passa nas mesmas checagens (manifesto e build de produção) | `STAGED_COPY_DIFFERS` (a cópia é removida) |

Cuidado com o `target/release`: o `build:native:test`, o `test:native` e o `bench:native` **refazem os mesmos exes** com `test-args`. Por isso a pasta de produção pode ficar com exes de teste sem aviso; o `stage:hooks` recusa. Para não competir com quem roda os testes nativos, dá para compilar a produção em outra pasta (`cargo build --release --locked -j 4 --manifest-path packages/hooks/native/Cargo.toml --target-dir <pasta>`, uns 45 s) e usar `--bin-dir <pasta>\release` (foi assim que a O2-IN-05.1 provou o fluxo).

### 12.9 O que vai para onde no empacotamento (asar × `asarUnpack` × `extraResources`)

| Conteúdo | Origem | Destino no app instalado | Mecanismo | Por quê |
|---|---|---|---|---|
| Código do app: `dist/**` (`main/index.mjs`, `main/control-server.mjs`, `main/ingest-worker.mjs`, `main/chunks/*`, `preload/index.cjs`, `session-host/index.mjs`, `renderer-csp.json`, `migrations/**`) | `apps/desktop/dist` | dentro de `resources\app.asar` | asar (padrão) | O Electron, o `utilityProcess`, o `worker_thread` e o `readFileSync` leem de dentro do asar. As migrations (`.sql`) também (provado com um asar montado à mão, §12.3) |
| Addons nativos: `**/*.node` (`better-sqlite3`, só `prebuilds/win32-x64.node` interessa) | `node_modules/better-sqlite3` | `resources\app.asar.unpacked\node_modules\...` | `asarUnpack` | Um `.node` não carrega de dentro do asar (O2-BE-03a §1; §12.5) |
| O SDK e o `claude.exe`: `**/claude-agent-sdk-win32-x64/**` (e o pacote `@anthropic-ai/claude-agent-sdk`, que fica externo, §12.2) | `node_modules/@anthropic-ai` | `resources\app.asar.unpacked\node_modules\@anthropic-ai\...` | `asarUnpack` | O `claude.exe` não executa de dentro do asar; `toUnpackedPath` (`session-host/options.ts`) já troca `.asar` por `.asar.unpacked` |
| Renderer (export estático) | `apps/web/out` | `resources\renderer` | `extraResources` | `resolveRendererRoot` (`paths.ts`): empacotado, `<resources>\renderer` |
| Hooks nativos + manifesto | `apps/desktop/release/resources/hooks` (§12.8) | `resources\hooks` | `extraResources` | `PACKAGED_HOOKS_DIR_NAME` em `hooks-config/paths.ts` |

Migrations: `resolveMigrationsDir(app.getAppPath())` = `resources\app.asar\dist\migrations`, **sem** `asarUnpack`. O `npmRebuild` deve ficar `false` (o `better-sqlite3` 13 é Node-API, §11.6). Só a plataforma `win32-x64` entra.

### 12.10 Casca do main (O2-IN-05.1)

Tudo em arquivos de infra da casca; o `src/main/index.ts` só os registra.

| Item | Onde | Regra |
|---|---|---|
| **AppUserModelID** `app.escritorio.desktop` | `src/main/app-identity.ts` (`APP_USER_MODEL_ID`, `applyAppUserModelId`); chamado em `index.ts` antes de `app.whenReady()` | Só no Windows (`process.platform === 'win32'`), empacotado ou em dev. Dá nome e clique corretos às notificações do Windows e agrupa a barra de tarefas. **O instalador da O4 tem de registrar o mesmo id** (`appId` do electron-builder = AppUserModelID do atalho do NSIS): com outro id o app instalado e as notificações viram duas identidades. Nunca mude o id depois de uma versão publicada. Teste: `app-identity.test.ts` |
| `second-instance` | `src/main/second-instance.ts` (`secondInstanceAction`, `handleSecondInstance`) | Janela oculta (não visível **e** não minimizada) = ignora: a janela de teste nunca vem à frente (pedido O2-IN-04 §3). Janela minimizada = restaura e foca (o `isVisible()` do Electron é `false` para janela minimizada no Windows, então `!isVisible()` sozinho deixaria o segundo lançamento sem efeito para quem minimizou o app). Visível = foca. Teste: `second-instance.test.ts` |
| `[control] server up` | `src/main/control-up-log.ts` (`watchControlUp`); chamado em `index.ts` depois de `registerControl()` | Consulta `getControlApi()?.getState().server` (API pública: `starting`/`up`/`down`/`pipe_in_use`) logo e a cada 250 ms (`unref`), por no máximo 30 s, e loga **uma vez** `console.warn('[control] server up')` quando vira `up`; para sem logar em `down`/`pipe_in_use` (o dono do controle já loga o motivo) e no limite de tempo. Sem dados no log. **Alternativa melhor** (pedido O2-IN-04 §2, `docs/techlead/pedidos/O2-IN-05.md`): logar a mesma linha em `control/index.ts`, onde o aviso `server_up` é tratado, e apagar este arquivo. Teste (relógio injetado): `control-up-log.test.ts` |
| `ESCRITORIO_USER_DATA_DIR` | `src/main/env.ts` (`resolveUserDataOverride`); usado em `index.ts`: `app.setPath('userData', override ?? resolveUserDataDir(...))` (`paths.ts` não foi alterado) | **Somente teste.** Caminho absoluto local (`C:\...`; sem UNC nem caminho de dispositivo, sem `..`, sem caractere de controle, `:` além da unidade, `<>"\|?*`, nem raiz de disco). Honrada só quando `!app.isPackaged`; empacotado, ignorada com aviso `[main] ... ignored in the packaged app`. Valor inválido **encerra o app com erro** (código 1), nunca cai no `%APPDATA%\Escritorio` real; a mensagem não repete o valor. Substitui o `ESCRITORIO_TEST_USER_DATA_DIR` do pedido O2-IN-04 §4. `scripts/lib/electron.ts` a remove do ambiente herdado (só o smoke a define). Testes: `env.test.ts`, `electron-env.test.ts` |

### 12.11 Pendências e decisões para a O4

> **Decisões tomadas na O4-IN-02** (ver §14): instalação **por usuário** (`perMachine:false`, `%LOCALAPPDATA%\Programs\Abajur[-Teste]`);
> **AppUserModelID** = `appId` do instalador (`app.escritorio.desktop` / `.test`); **fuses** do SR-134 gravados e
> conferidos (§14.3). Os itens abaixo são o registro das decisões.

1. **Pasta de hooks somente leitura — DECIDIDO (a) instalação por usuário.** O `install` dos hooks grava `escritorio-hook.json`
   e atualiza o `manifest.json` em `<binDir>` = `<resources>\hooks`. Com `perMachine:false` a pasta é **gravável**
   (`%LOCALAPPDATA%\Programs\...`), então o `install` funciona e nada de código mudou. **Ressalva nova:** numa
   **atualização** o NSIS recria essa pasta e o `escritorio-hook.json` por máquina se perde. **Resolvido no app (USO-12):**
   no arranque o `reconcile` o regenera (e a entrada dele no manifesto) quando os hooks já estão no `settings.json`; o pedido
   O4-IN-02 §2 (configuração fora da pasta do app) deixa de ser necessário e fica só como defesa opcional.
2. **AppUserModelID** do instalador = `app.escritorio.desktop` (release) / `app.escritorio.desktop.test` (teste) (§12.10, §14.3).
3. **`asarUnpack` conforme §12.9; `npmRebuild: false`.** O renderer agora vai **dentro** do asar (não em `extraResources`).
   Pendência de segurança: `asarUnpack` do `@anthropic-ai/**` inteiro deixa o `sdk.mjs` fora da integridade — decisão no
   pedido O4-IN-02 §3.
4. **Fuses × Playwright — RESOLVIDO com o build de teste (GT-18):** o build de teste tem `EnableNodeCliInspectArguments`
   ligado, então o Playwright controla o app **empacotado** de teste (R-01). O de release continua sem o fuse; nele só
   verificações sem Playwright (`check:fuses`, sondagem de porta — `scripts/sec053-probe.ts`).
5. **Licença do SDK** (proprietária, §12.2): a redistribuição está documentada em `dependencias.md` (ficha do SDK) e no
   `THIRD-PARTY-NOTICES.txt`; revisão jurídica é pendência do usuário (pedido O4-IN-02 §1 para a tela "Sobre").
6. **Ordem do pipeline de release:** `pnpm build` → `build:native` (produção) → `make-manifest` → `stage:hooks` →
   empacota release → rebuild com `ESCRITORIO_TEST_BUILD=1` → empacota teste. O `stage:hooks` impede um exe de teste de
   chegar ao instalador; o `check-fuses` no `package.ts` barra um exe com fuse errado.

## 13. Build confiável e uma execução de Electron por vez (O3-CORR-2, QA-302 e QA-306)

### 13.1 O `out/` e o `dist/` correspondem ao código? (`scripts/build-stamp.mjs`)

O gate O3-QA-01 mediu e testou contra builds mais velhos que a fonte (e builds trocados por outro lead no meio da rodada). Agora o build deixa um carimbo e há uma checagem que **não rebuilda nada**.

| Comando | O que faz |
|---|---|
| `pnpm build` | `build-stamp begin` → `turbo run build` → `build-stamp end`. Grava `.build-stamp.json` na raiz (fora do git) |
| `pnpm verify:build` | Compara fonte e saídas com o carimbo. Saída 0 = bate; 1 = velho ou build diferente; 2 = sem carimbo |
| `node scripts/build-stamp.mjs check --json` | Mesmo, em JSON: HEAD, hash das fontes, SHA-256 e mtime de cada saída. É o que o relatório de medição deve gravar |
| `node scripts/build-stamp.mjs check --allow-unstamped` | Enquanto não há carimbo (primeiro build ainda não feito): vale "nenhuma fonte é mais nova que a saída mais velha" |

Como decide: o hash é do **conteúdo** das entradas do build (`apps/web`, `apps/desktop`, `packages/**`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `package.json`, `turbo.json`, `.node-version`; arquivos do git rastreados e não rastreados e não ignorados; sem testes, `*.md`, `out`, `dist`, `.next`), então **edição sem commit conta** e commit sem edição não. O HEAD fica no carimbo só para o relatório. As saídas-chave são `dist/main/index.mjs`, `dist/preload/index.cjs`, `dist/renderer-csp.json` e `web/out/index.html`; se o SHA-256 de uma delas difere do carimbo, o veredito é `DIFFERENT_BUILD` (alguém rebuildou por cima).

Estados: `OK`, `STALE` (a fonte mudou depois do build), `DIFFERENT_BUILD`, `MISSING_OUTPUT`, `NO_STAMP`, `UNSTAMPED_MTIME_OK`.

Regra para medição e E2E: rode `pnpm verify:build` antes. Se não for `OK`, faça **um** `pnpm build` (com a CPU livre) e só então meça. Um `pnpm --filter ... build` solto não grava carimbo; use o `pnpm build` da raiz.

### 13.2 Uma execução de Electron por vez (`scripts/electron-lock.mjs`)

O pipe de controle e o `requestSingleInstanceLock` são por usuário. Dois Electron do mesmo usuário (E2E de um lead, smoke de outro, medição do QA) disputam o pipe e distorcem latência, CPU e fps.

```powershell
pnpm electron:lock run --owner qa-e2e -- pnpm --filter @escritorio/desktop smoke
pnpm electron:lock run --wait 1800 --owner qa-perf -- pnpm --filter @escritorio/perf window
pnpm electron:lock status      # quem segura a trava e quantos electron.exe estão vivos (saída 1 se ocupado)
```

- A trava é a pasta `%LOCALAPPDATA%\Temp\escritorio-electron.lock` (mkdir é atômico) com `owner.json` (pid, dono, comando, início). Trava de pid morto é tomada sozinha. Espera padrão: 900 s; se esgotar, a saída é 75.
- Vale para qualquer comando que **abra o app**: smoke, Playwright E2E, `perf:*`, `start`. Não vale para Vitest sem Electron.
- A trava só serializa quem a usa. Quem roda `electron` na mão fora dela ainda aparece no `status` (contagem de `electron.exe`), mas não é impedido. A regra continua: nas medições de RNF, nada mais rodando.

## 14. Instalador do Windows (O4-IN-02)

Dois instaladores NSIS **por usuário** (sem Program Files, sem assinatura): o de **produção** ("Abajur") e o de
**teste** (GT-18, "Abajur Teste"), gerados do mesmo código. Detalhes de empacotamento no §12.9; aqui ficam gerar,
instalar, atualizar, desinstalar, onde ficam os dados, como recuperar o backup do `settings.json`, e o checklist de
release. Decisões: §12.11.

### 14.1 Como gerar

| Comando (na raiz) | O que faz | Quando |
|---|---|---|
| `pnpm dist` | No lugar: `pnpm build` (carimbado) → empacota os dois sabores a partir do `dist/` e do `out/` da árvore | **Build final**, quando o techlead liberar (sobrescreve `apps/web/out` e `apps/desktop/dist`) |
| `pnpm dist:snapshot` | O **mesmo** pipeline numa **cópia** do repositório (`git ls-files -co`), fora da árvore; os artefatos voltam para `apps/desktop/release/{release,test}/`. O `out/` e o `dist/` da árvore **não** são tocados | Enquanto outras áreas testam o `dist/` (hoje). ~15 min |

Ordem do pipeline (`apps/desktop/scripts/dist.ts`): `pnpm build` → `cargo build --release` dos hooks (produção, sem
`test-args`) → `make-manifest` → `stage:hooks` (recusa REDACT_VERSION divergente) → empacota release do `dist/` →
**rebuild do desktop com `ESCRITORIO_TEST_BUILD=1`** numa pasta própria (`ESCRITORIO_DESKTOP_DIST_DIR`) → empacota teste
→ proveniência no `build-info.json`. Todo processo filho roda com `windowsHide`; nenhuma janela abre e nenhum Electron é
iniciado. **Nunca** rode `pnpm dist` quando outras áreas estiverem usando o `dist/`/`out/`.

Durante o empacotamento (`scripts/package.ts`), depois do electron-builder, roda a **checagem de fuses** do exe gerado
(`scripts/lib/fuse-check.ts`, a partir de `fusesFor(flavor)`); o empacotamento **falha** se um fuse divergir.

**Árvore com trabalho de outro agente em andamento** (O4-IN-02, 2026-10-28): o `pnpm dist` e o `pnpm dist:snapshot`
empacotam a árvore inteira, inclusive edições não commitadas de outras áreas, e o carimbo fica STALE se alguém editar
durante o build. Para montar **do HEAD**, use uma worktree isolada (não mexe na árvore de ninguém):

```bash
git worktree add --detach "$LOCALAPPDATA/Temp/ew" HEAD          # na raiz do repositório (AGENTES)
cp <arquivos da sua tarefa> "$LOCALAPPDATA/Temp/ew/escritorio/..." # só se ainda não estiverem commitados
cd "$LOCALAPPDATA/Temp/ew/escritorio" && pnpm install --frozen-lockfile --offline   # pela trava do pnpm (§ regras)
pnpm dist && pnpm verify:build                                      # carimbo OK dentro da worktree
cp -r apps/desktop/release/{release,test} <árvore>/apps/desktop/release/   # artefatos de volta
git worktree remove --force "$LOCALAPPDATA/Temp/ew"
```

**Reempacotar sem recompilar os hooks** (O4-IN-02-R3). O build Rust não é bit a bit reprodutível. Duas compilações da
mesma fonte diferem em 24 bytes: o TimeDateStamp do COFF, os timestamps do debug directory e o GUID RSDS do PDB. O
código é o mesmo. Para o instalador levar o mesmo exe que já está staged (e que o E2E usou), rode os passos do
`dist.ts --in-place` à mão, trocando o passo 2 (cargo → make-manifest → stage) por um re-stage. O `stage:hooks` e o
`package.ts` conferem de novo o manifesto, o build de produção e a REDACT_VERSION. Só vale se `packages/hooks/native` e o
`rules.json` não mudaram desde a compilação dos staged.

```bash
# na raiz, com node_modules/.bin no PATH (o turbo é um shim .cmd lá) e set -o pipefail
node scripts/build-stamp.mjs begin && node scripts/no-telemetry.mjs turbo run build --concurrency=2 && node scripts/build-stamp.mjs end
pnpm verify:build                                                     # OK
cd apps/desktop
node scripts/stage-hooks.ts --bin-dir release/resources/hooks --dest release/build/hooks
node scripts/package.ts --flavor release --app-dist dist --renderer ../web/out --hooks release/build/hooks --out release/release
ESCRITORIO_TEST_BUILD=1 ESCRITORIO_DESKTOP_DIST_DIR=release/build/test-dist pnpm run build
node scripts/package.ts --flavor test --app-dist release/build/test-dist --renderer ../web/out --hooks release/build/hooks --out release/test
# proveniência (passo 5 do dist.ts): source = HEAD, headDirty, carimbo; redactVersion; origem dos hooks
```

Cuidado: se o `turbo` não estiver no PATH e o comando passar por um pipe sem `pipefail`, o `build-stamp end` carimba
as saídas **velhas** como novas, e o `verify:build` dá OK falso. Rode o build sem pipe ou com `pipefail`.

### 14.2 Artefatos e tamanhos

Saída em `apps/desktop/release/{release,test}/`: `<instalador>.exe`, `win-unpacked/` e `build-info.json`
(flavor, identidade, versão, SHA-256 e tamanhos do instalador, do exe e do `app.asar`, os fuses conferidos e a
REDACT_VERSION dos hooks).

| Sabor | Instalador | Instalado (`win-unpacked/`) | `app.asar` | `app.asar.unpacked` (`claude.exe`) | Electron+Chromium (resto) |
|---|---|---|---|---|---|
| release ("Abajur") | ~201 MB (`Abajur-Setup-0.1.0.exe`) | ~607 MB | ~6,1 MB | ~297 MB (`claude.exe`) + `.node` (~2 MB) | ~300 MB |
| teste ("Abajur Teste") | ~201 MB (`Abajur-Teste-Setup-0.1.0.exe`) | ~607 MB | ~6,1 MB | igual | igual |

O grosso do tamanho é o `claude.exe` do SDK (~297 MB) e o runtime do Electron/Chromium. Anote o **SHA-256** de cada
instalador no release (está no `build-info.json`).

### 14.3 Fuses e integridade

Fuses gravados no exe (SR-134, conferidos por `pnpm --filter @escritorio/desktop check:fuses --flavor <sabor> --exe
<exe>` — JSON, saída 0/1; `--counter-proof` troca cada fuse numa cópia temporária e confirma que a checagem falha):

| Fuse | release | teste (GT-18) |
|---|---|---|
| RunAsNode | OFF | OFF |
| EnableNodeOptionsEnvironmentVariable | OFF | OFF |
| **EnableNodeCliInspectArguments** | **OFF** | **ON** (para o Playwright) |
| OnlyLoadAppFromAsar | ON | ON |
| EnableEmbeddedAsarIntegrityValidation | ON | ON |
| EnableCookieEncryption | ON | ON |
| GrantFileProtocolExtraPrivileges | OFF | OFF |

Integridade do asar: o electron-builder grava o hash do header no recurso `INTEGRITY/ELECTRONASAR` do exe. Um `app.asar`
adulterado — no conteúdo de um arquivo (`ASAR Integrity Violation: hash mismatch`) ou no header JSON (`FATAL ... Integrity
check failed for asar archive entry '<header>'`) — faz o processo **não abrir** (provado nos dois sabores por
`scripts/asar-tamper.ts`). O build de teste tem a mesma integridade; só o fuse de inspeção muda.

### 14.4 Build de teste (GT-18): o que muda, para quê, nunca distribuir

Idêntico ao de release, **exceto**: o fuse `EnableNodeCliInspectArguments` ligado; a recusa de switches do SR-086 libera
exatamente `--inspect` e `--remote-debugging-port` (`src/main/debug-switches.ts`); e `ESCRITORIO_TEST_HIDE_WINDOW` /
`ESCRITORIO_USER_DATA_DIR` são honrados no app empacotado (a `userData` só dentro de `os.tmpdir()`). Serve para o QA
controlar o app **instalado** com o Playwright (R-01 de `docs/qa/estrategia.md`). A marca no log é `[main] test build`.
**Nunca distribua o build de teste** (ele aceita depuração). O instalado é `%LOCALAPPDATA%\Programs\Abajur-Teste`.

### 14.5 Instalar / atualizar / desinstalar

- **Instalar (silencioso):** `"<instalador>.exe" /S /D=<pasta>` — o `/D=` é o **último** argumento, **sem aspas** (NSIS).
  Sem `/D`, instala em `%LOCALAPPDATA%\Programs\Abajur` (ou `...\Abajur-Teste`). One-click, sem elevação, cria atalhos na
  área de trabalho e no menu Iniciar, e não roda nada ao terminar (`runAfterFinish:false`).
  - **Sem atalhos:** `--no-desktop-shortcut` (do template) **e** `--escritorio-no-shortcuts` (nosso, `build/installer.nsh`
    `customFiles_x64`: com ele o template não cria nem o atalho da área de trabalho nem o do menu Iniciar). É o que o
    `smoke:installed` usa; sem o switch, o instalador se comporta como antes.
  - Fora da pasta de instalação o instalador também grava `HKCU\Software\<guid>`, `HKCU\...\Uninstall\<guid>` (guid =
    UUID v5 do appId: release `06cd82bb-984a-5f85-a11c-66dba9bfbf43`, teste `c3a77d8c-14b0-548c-b3b2-95e245243aba`) e
    uma cópia de si mesmo em `%LOCALAPPDATA%\abajur[-teste]-updater\installer.exe` (pasta de shell, não a variável).
  - Se já existe uma instalação do mesmo appId, o instalador **roda o desinstalador dela** antes (`uninstallOldVersion`,
    mesmo com `/D` para outra pasta). Por isso o smoke recusa instalar um sabor que já esteja instalado no PC (§14.9).
- **Atualizar:** o instalador novo roda o desinstalador antigo com `/S /KEEP_APP_DATA --updated`; **não** mexe em hooks
  nem em dados. A pasta `resources\hooks` é recriada e o `escritorio-hook.json` por máquina se perde, mas o **app se
  repara sozinho no arranque** (USO-12): o `reconcile` regenera o config (com `spool_dir` e `key_file` em
  `%USERPROFILE%\.abajur`) quando os hooks já estão no `settings.json` e registra
  `{"event":"hooks_config_reconcile","outcome":"rewritten"}` em `<dataDir>\logs\hooks.jsonl`. Sem ação do usuário.
- **Desinstalar (silencioso):** `"<instalação>\Uninstall Abajur.exe" /S`. O desinstalador do NSIS **se recopia para
  `%TEMP%`** e relança, então o primeiro processo retorna na hora. Para esperar o fim e ler o código de saída de verdade,
  rode-o **no lugar**: `"<instalação>\Uninstall Abajur.exe" /S _?=<instalação>` (`_?=` é o último argumento, sem aspas;
  sobra só o próprio desinstalador na pasta, que você apaga depois). É o que o `smoke:installed` faz, com
  `--keep-shortcuts` para o desinstalador não apagar atalhos. Antes de apagar arquivos, ele roda
  `<app>.exe --escritorio-uninstall-hooks` (remove os hooks do `settings.json`, com backup), **espera** os processos
  auxiliares dessa execução soltarem o exe (até ~10 s, `un.escritorioWaitAppExit`; sem isso o `Abajur.exe` ficava na
  pasta) e, só interativo, pergunta se apaga os dados.
- **Códigos de saída do desinstalador** (silencioso): `0` ok · `2` hooks não removidos (abortou) · `3` build de teste sem
  ambiente isolado (`CLAUDE_CONFIG_DIR`/`LOCALAPPDATA` fora de `%TEMP%`) · `4` apagar dados confirmado mas sobrou banco.
- **Apagar dados** só acontece com confirmação: na produção, só no desinstalador **interativo** (MessageBox, padrão NÃO);
  o `/S` **nunca** apaga na produção. No build de teste, `/S --escritorio-test-delete-data` com
  `ESCRITORIO_TEST_UNINSTALL_DATA_ROOT=<raiz em %TEMP%>` apaga `<raiz>\local\Escritorio`, `<raiz>\roaming\Escritorio` e
  `<raiz>\home\.abajur`. Na produção, o interativo com Sim apaga também `%USERPROFILE%\.abajur` (spool, `control\`, `diag\`).
- **Rollback de uma versão:** reinstale o instalador anterior (mesma versão → mesma pasta). Como é por usuário e sem feed
  de atualização, não há downgrade automático; guarde os instaladores e os `build-info.json` de cada release.

### 14.6 Onde ficam os dados e como recuperar o backup do `settings.json`

- **Dados pessoais:** `%LOCALAPPDATA%\Escritorio\` (banco `escritorio.db` + `-wal`/`-shm`, backups `escritorio.db.bak-v*`,
  estado do controle, transcripts, logs, **backups do `settings.json`**), `%USERPROFILE%\.abajur\` (spool, `ctl.key` e
  `ctl.key.sealed` em `control\`, `diag\` dos hooks; USO-01) e `%APPDATA%\Escritorio` (perfil do Chromium). Ver §11.10.
- **Backup do `settings.json`:** o `--escritorio-uninstall-hooks` (e o `install`/`uninstall` dos hooks) grava uma cópia
  datada do `settings.json` **antes** de alterá-lo em `%LOCALAPPDATA%\Escritorio\backups\settings-<AAAA-MM-DDTHH-mm-ss-SSSZ>.json`
  (`@escritorio/hooks`, no máximo 20, arquivos de terceiros nunca são tocados). **Restaurar:** `restoreBackup` /
  `listBackups` de `@escritorio/hooks`, ou copie o backup mais recente por cima do `settings.json` do Claude Code
  (`%USERPROFILE%\.claude\settings.json` ou `$CLAUDE_CONFIG_DIR\settings.json`). Numa desinstalação com apagar dados, a
  pasta `backups` some junto; para preservá-la, copie-a antes.

### 14.7 Problemas comuns

| Sintoma | Causa provável | O que fazer |
|---|---|---|
| Desinstalador de teste sai com 3 | `CLAUDE_CONFIG_DIR`/`LOCALAPPDATA` fora de `%TEMP%` | É a guarda do build de teste; aponte as duas para dentro de `%TEMP%` |
| Desinstalador sai com 2 | `--escritorio-uninstall-hooks` falhou (settings ilegível, backup ou escrita falhou) | Confira o `settings.json`; os arquivos do app **não** são removidos |
| `check-fuses` falha num exe | fuse divergente (build velho ou corrompido) | Regere o instalador (`pnpm dist:snapshot`); o `package.ts` já barra isso no empacotamento |
| Asar adulterado abre | integridade desligada | Confirme `EnableEmbeddedAsarIntegrityValidation ON` (`check:fuses`) e o recurso `INTEGRITY/ELECTRONASAR` no exe |
| Hooks sem configuração logo depois de atualizar | o `escritorio-hook.json` por máquina foi recriado pelo instalador | Resolvido pelo app no arranque (USO-12): abra o Abajur e confira `hooks.jsonl` com `hooks_config_reconcile` / `rewritten`. Se não sair, veja a linha `[runtime] hooks:reconcile:<outcome>` abaixo |
| `[runtime] hooks:reconcile:<outcome>` no log do app | o reparo do config dos hooks no arranque não conseguiu reescrever (binário diferente do manifesto, pasta `.abajur` com junction/symlink, `settings.json` ilegível) | Reinstale os hooks pela UI; se for `HOOKS_DIR_UNSAFE`, remova o link em `%USERPROFILE%\.abajur` |
| `smoke:installed` diz `REFUSED` no pre-flight | o sabor está instalado de verdade no PC, ou um `Abajur.exe`/`Abajur Teste.exe` está rodando | Correto: instalar por cima rodaria o desinstalador da instalação real. Rode o smoke num PC/usuário sem o Abajur instalado, ou feche o app |
| Sobra `%APPDATA%\Abajur` (Local State, GPUPersistentCache, ShaderCache) depois de desinstalar | o `--escritorio-uninstall-hooks` roda antes do app trocar a `userData`, e o Chromium cria o perfil padrão | Inofensivo (só caches). O smoke apaga o que ele mesmo criou; correção no app: pedido O4-IN-02 §5 |

### 14.8 Checklist de release

- [ ] `pnpm verify:build` OK (não medir/empacotar sobre build STALE/DIFFERENT_BUILD).
- [ ] `pnpm verify:supply-chain` e `--effective` **verdes** (fichas e §8.3 em dia).
- [ ] `pnpm verify` **verde** no commit final (techlead/QA).
- [ ] `stage:hooks` com `REDACT_VERSION` **igual** ao do `@escritorio/core/redact` e `rules_source: core`.
- [ ] `pnpm --filter @escritorio/desktop check:fuses` **verde** nos dois exes (release e teste), contra-prova OK.
- [ ] `pnpm electron:lock run --owner <você> -- node apps/desktop/scripts/smoke-installed.ts` **verde** (instalar sem
      atalhos, abrir o teste, controle up, ingestor live, evento no banco, desinstalar; produção: instalar, conferir,
      desinstalar; nenhum atalho, chave HKCU, pasta lateral ou processo sobrando; real intacto). Regras no §14.9.
- [ ] `scripts/asar-tamper.ts` e `scripts/sec053-probe.ts` verdes.
- [ ] **SHA-256** dos dois instaladores anotados; `build-info.json` de cada sabor guardado.
- [ ] Nada de build **de dev** no `dist` (o empacotador recusa `dev: true` e flavor trocado).
- [ ] Redistribuição do SDK (licença proprietária) revisada; `THIRD-PARTY-NOTICES.txt` em dia (§12.2, dependencias.md).

**Release atual** (O4-IN-02-R3, 2026-10-29). Montado no lugar a partir do HEAD `e09c29a`, com `headDirty: false`,
fontes `e38500721713…` (938 arquivos) e `stableDuringBuild: true`. Os hooks foram reaproveitados dos staged (§14.1, sem
cargo): `escritorio-hook.exe` `b12b550c…8f4b` e `escritorio-hook-ctl.exe` `c83af716…7d60`, REDACT_VERSION `1.1.7+76dea6f1e66a`.

| Sabor | Instalador (`apps/desktop/release/<sabor>/`) | Bytes | SHA-256 |
|---|---|---|---|
| release | `Abajur-Setup-0.1.0.exe` | 200 902 906 | `dd70b04a5339a82d2578483423c974e0ab99a9c0dc7865993bae823aec6eec55` |
| teste (GT-18, não distribuir) | `Abajur-Teste-Setup-0.1.0.exe` | 200 878 763 | `906abc771db22ab3bbe50cb67f29f008d53d6f1b854f5977482a1c157456efb1` |

Executáveis:
- `Abajur.exe` 249 800 704 B, `3cdbe32c…0479`;
- `Abajur Teste.exe` 249 800 704 B, `f313bb59…bba8`.

`app.asar`:
- release 6 243 891 B, `69f0e952…a470`;
- teste 6 244 295 B, `358fd407…3263`.

Os hashes completos estão no `build-info.json` de cada sabor.

Checklist dessa montagem:
- `verify:build` OK;
- `verify:supply-chain` 35/35 e `--effective` 36/36;
- fuses com contraprova OK nos dois;
- `asar-tamper` 7/7;
- `smoke-installed --flavor test` 61/61.

O smoke do release não roda neste PC porque o Abajur está instalado de verdade (§14.9 regra 3).

### 14.9 Smoke do instalado: regras de segurança (incidente de 2026-10-28)

Incidente: o `smoke:installed` antigo deixou um atalho **real** na área de trabalho por alguns segundos, o usuário abriu
o app por ele, e a limpeza do smoke matou todo `Abajur.exe` pelo nome da imagem, fechando o app do usuário. Regras do
`apps/desktop/scripts/smoke-installed.ts` (o que o NSIS toca fora da pasta está em `scripts/lib/install-footprint.ts`):

1. **Nunca um atalho:** instala com `--no-desktop-shortcut --escritorio-no-shortcuts` e desinstala com `--keep-shortcuts`,
   então não cria nem apaga atalho. Um `Abajur*.lnk` que aponte para a pasta do smoke é removido na hora (e de novo no
   `finally`) e conta como FAIL. No fim, os `Abajur*.lnk` das áreas de trabalho e do menu Iniciar são exatamente os de antes.
2. **Só mata o que é dele:** pelo **caminho** do executável dentro da pasta do smoke, nunca pelo nome da imagem. (O próprio
   NSIS 26.18.0 também fecha o app por caminho sob `$INSTDIR` quando há PowerShell.)
3. **Nunca por cima de uma instalação real:** um sabor com `HKCU\Software\<guid>`, entrada em Adicionar/Remover ou um exe
   de mesmo nome rodando em qualquer lugar é **recusado** antes de instalar qualquer coisa (instalar o mesmo appId rodaria
   o desinstalador da instalação real). Depois que o usuário instalar o Abajur, o smoke do sabor release não roda mais
   neste PC: é o esperado.
4. **Janela oculta:** instalador, desinstalador e o app de teste rodam numa área de trabalho Win32 oculta
   (`scripts/lib/hidden-desktop.ts`); o exe de produção que o desinstalador abre para o `--escritorio-uninstall-hooks`, e
   qualquer caixa de diálogo, nunca chegam à tela. O helper também confere que nenhuma janela visível apareceu na área de
   trabalho do usuário.
5. **Ambiente isolado** em todo processo (`LOCALAPPDATA`, `APPDATA`, `CLAUDE_CONFIG_DIR`, `ESCRITORIO_CLAUDE_SETTINGS_PATH`,
   `ESCRITORIO_USER_DATA_DIR`, `ESCRITORIO_TEST_UNINSTALL_DATA_ROOT` dentro da pasta do smoke). O `settings.json` real
   (e o `settings.local.json`) só é consultado por tamanho e data, nunca lido nem escrito.
6. **Desinstalador no lugar** (`_?=`): devolve o código de saída real e terminou quando volta (as checagens de HKCU não
   correm mais contra a cópia em `%TEMP%`).
7. **`finally`:** desinstala se ainda estiver instalado, mata o que roda da pasta do smoke, remove atalhos e chaves HKCU que
   apontem para ela, apaga `%LOCALAPPDATA%\abajur[-teste]-updater` e `%APPDATA%\Abajur[ Teste]` **só** se o smoke os criou
   e só se contêm o esperado (a cópia do instalador; os caches do Chromium), e apaga a pasta temporária.
8. **Só sob o `electron:lock`.**

```bash
pnpm electron:lock run --owner <você> -- node apps/desktop/scripts/smoke-installed.ts [--flavor release|test|both] \
     [--release-root <pasta com <sabor>/<instalador>.exe>] [--evidence <arquivo>]
```

Evidência padrão: `docs/infra/evidencias/O4-IN-02-smoke-installed.txt`.
