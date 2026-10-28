STATUS: APROVADO_COM_RESSALVAS
Tarefa: O3-IN-CORR-01 (CORRECAO do gate de supply chain: SEC-001, SEC-002, SEC-012, SEC-013, SEC-014) | Lead: lead-infra (instância #2)

Data: 2026-10-28. Origem: `docs/seguranca/revisao-o3-antecipada.md` (§2.1 e §2.3) e
`docs/seguranca/evidencias/2026-10-28/seguranca-infra-supplychain/achados.md` (INF-01..04, INF-07, harness B01..B40).

## Delegações

| Sub | Frente | Resultado |
|---|---|---|
| nenhum | Tarefa do tipo CORRECAO: o lead corrige pessoalmente (PROTOCOLO §3, regra de ouro) | — |

Nenhum subagente foi acionado, então não há modelo de sub a registrar (regras-paralelo §4).

## Revisão

- Checklist da área aplicável a esta tarefa: 6/6 itens.
  - Zero segredo em código.
  - Nada aplicado em ambiente real.
  - Nenhum arquivo fora do escopo foi alterado.
  - Runbook atualizado.
  - Validadores rodados pelo próprio lead.
  - Processos filhos com `windowsHide`.
- Achado da minha revisão, corrigido: o Edit/Write gravou como caracteres literais vários `\uXXXX` que eu escrevi como escape (U+FEFF, U+3164, U+00A0, U+202E...).
  - Isso aconteceu em `mini-yaml.mjs`, `mini-yaml.test.mjs` e `verify-supply-chain.mjs`.
  - Era exatamente a classe de problema do SEC-012: caractere invisível no código-fonte.
  - Todos foram reescritos como escape.
  - Verificação: 0 caracteres invisíveis literais nos 4 arquivos.

## Correções feitas pelo lead

### `scripts/verify-supply-chain.mjs`

- **SEC-001 (`permissions`)**
  - `permissions` agora está em `POLICY_KEYS` e em `MECHANISM_KEYS`: sem uma linha PM-NN no runbook §8.2 com o mesmo ID num comentário do YAML, o gate falha.
  - Nova checagem `SR-145 permissions`. Ela recusa, mesmo quando há PM-NN:
    - o seletor `"*"` e qualquer padrão (`@img/*`), porque só aceita `nome` ou `nome@x.y.z`;
    - `skills` diferente de `false`;
    - qualquer permissão além de `build`/`skills`;
    - `build` sem a linha do pacote na §8.3 ou com uma decisão diferente da registrada lá;
    - `build` que contradiz o `allowBuilds`. Testei no pnpm 12.11.2: o `permissions` vence o `allowBuilds` quando os dois citam o mesmo pacote.
  - Nova checagem `SR-145 chaves de topo (allowlist)`: qualquer chave de topo fora de `TOP_LEVEL_KEYS` falha. Assim, uma opção nova do pnpm não entra em silêncio.
  - `skills` precisa ser exatamente `{dirs: []}`.
- **SEC-002 (configuração aninhada)**
  - Nova checagem `SR-145 configuração aninhada`. Ela percorre toda a árvore, pulando só `node_modules` e `.git` (cerca de 50 ms no repositório), e falha quando encontra:
    - `pnpm-workspace.y(a)ml`, `.npmrc` ou `pnpmfile` fora da raiz. A comparação de nomes ignora maiúsculas/minúsculas, como o Windows;
    - `pnpm-workspace.yml` na raiz;
    - link para diretório, que não é seguido.
  - A única exceção é um spike em `tests/fixtures/` com linha `WS-NN` no runbook §8.2. Mesmo assim, o arquivo do spike passa pelas mesmas checagens do `checkPolicy` e precisa de `packages: []`.
  - Os dois spikes existentes foram registrados: WS-01 (`observe-sea`) e WS-02 (`sdk`).
- **SEC-013 (registro)**
  - `registry` no YAML só pode ser `https://registry.npmjs.org/`.
  - `registries` e `@escopo:registry` são proibidos.
  - No ambiente, falham:
    - `npm_config_registry`/`pnpm_config_registry` com outro valor;
    - `*_registries` e `*_@escopo:registry`;
    - `userconfig`, `globalconfig` e `npmrc_auth_file`;
    - `permissions`, `overrides`, `auditConfig`, `packageManager*`, `pmOnFail` e `devEngines`.
  - Confirmado no pnpm 12.11.2: `pnpm_config_registry` muda o registro efetivo. O `npm_config_registry` não muda, mas o gate falha nele também.
- **SEC-014 (overrides, auditConfig, packageManager)**
  - `overrides` e `auditConfig` viraram mecanismos com PM-NN.
  - `SR-145 overrides` só aceita versão exata. Recusa alias `npm:`, faixa, `-` e `$`.
  - `resolutions`/`overrides` em qualquer `package.json` do workspace falham.
  - Nova checagem `SR-145 catalog (versões exatas)`: um alias `npm:` no catálogo, que trocaria um pacote mantendo o nome que tem ficha, falha.
  - Nova checagem `SR-145 packageManager/devEngines`:
    - o `packageManager` da raiz é exatamente `pnpm@<versão do runbook §1>`;
    - os outros manifests repetem esse valor ou não têm o campo;
    - `devEngines.*.onFail: download` falha;
    - `devEngines.packageManager` precisa ser o mesmo pnpm, com `onFail` ausente ou `error`;
    - o `packageManagerDependencies` do lockfile precisa ter a mesma versão.
- **SEC-012 (Unicode)**
  - `normalizeKey` agora aplica NFKC, remove caracteres invisíveis e só então normaliza maiúsculas e separadores. Com isso, `minimumReleaseAge﻿` ou uma grafia em largura total no campo `pnpm` do `package.json` caem na checagem.
- **Novo modo `--effective`**
  - Ele roda só depois que todas as checagens estáticas passam. Com qualquer FAIL estático, o pnpm não roda e o resultado é "não executada".
  - Executa `pnpm --version` e `pnpm config list --json`, só leitura, com `windowsHide` e timeout, na raiz e nos 12 pacotes.
  - Falha quando:
    - a versão do pnpm é diferente da §1;
    - um valor efetivo está fora da política;
    - o registro não é o oficial, ou outro registro serve o escopo `"@"`;
    - um mecanismo está ativo sem constar no YAML;
    - a configuração efetiva de um pacote é diferente da raiz.
  - Este modo cobre o limite antigo do script, que não lia a configuração global do usuário.
- Também ignora o `--` que o pnpm 12 repassa (`pnpm run verify:supply-chain -- --effective`).

### `scripts/lib/mini-yaml.mjs` (SEC-012)

- `assertNoInvisibleChars` recusa, em qualquer lugar do texto (comentários incluídos):
  - Cc/Cf/Zs/Co/Cn, exceto tab, LF, CR e espaço;
  - os fillers U+3164, U+115F, U+1160, U+FFA0, U+17B4 e U+17B5.
- Só um BOM no início é aceito.
- As chaves, simples ou entre aspas e já depois dos escapes, precisam ser ASCII imprimível sem espaço. Isso pega homóglifos e escapes `​`.
- `trim`/`\s` foram trocados por aparo só de espaço e tab, que é o que o YAML do pnpm faz.

### `docs/infra/runbook.md`

- §8.2: lista de mecanismos ampliada (regras de `permissions`, `overrides` e `auditConfig`), regra do registro, regra da versão do pnpm e tabela WS-NN com os dois spikes.
- §8.6: `--effective` documentado, 10 linhas novas na tabela de checagens, como acrescentar uma chave à allowlist (com revisão do lead-seguranca) e limites atualizados.

### Testes

- `scripts/verify-supply-chain.test.mjs`: 84 testes novos. Também passei a usar `windowsHide` no `spawnSync`.
- `scripts/lib/mini-yaml.test.mjs`: 18 testes novos.

## Evidências finais

- `node scripts/verify-supply-chain.mjs` → **exit 0**, 33 checagens, todas PASS.
- `node scripts/verify-supply-chain.mjs --effective` e `pnpm run verify:supply-chain -- --effective` → **exit 0**, 34 checagens, todas PASS. Resultado efetivo: "pnpm 12.11.2: raiz e 12 pacote(s) com a política efetiva do runbook §8".
- `node --test "scripts/**/*.test.mjs"` → **152/152 pass**, 0 fail, 0 skip, 19 suítes, cerca de 48 s. Antes eram 68 testes.
- `prettier --check scripts/` → limpo.
- Testes negativos por achado. Cada um confere exit 1 e o conjunto exato de checagens em FAIL:

  | Achado | Testes | Casos cobertos |
  |---|---|---|
  | SEC-001 | 11 | B20 (`"*"`), `"*"` com PM-NN, `@img/*`, B21, `skills: true`, permissão desconhecida, chave de topo desconhecida, `skills` com chave extra, variável de ambiente, `pnpm.permissions`; mais 1 positivo (caminho com PM-NN) |
  | SEC-002 | 11 | B39; `.yml`, MAIÚSCULAS, `.npmrc`, `.pnpmfile.cjs` e `pnpmfile.mjs` aninhados; `.yml` na raiz; junction; spike sem WS; spike WS-02 enfraquecido; mais 1 positivo (`node_modules` ignorado) |
  | SEC-012 | 9 no gate e 18 no parser | B01, B02, B03, ZWSP, bidi, homóglifo, NFKC/FEFF no `package.json` |
  | SEC-013 | 10 | B23, B24, `@escopo:registry`, 5 variáveis de ambiente (B26); mais 2 positivos (registro oficial) |
  | SEC-014 | 12 | B28, faixa com PM-NN, B29, alias no catálogo, B30 (`packageManager` e `devEngines`), `devEngines.runtime`, manifest com outro pm, `resolutions`, `pmOnFail`; mais 2 positivos |

- **Comparação com o pnpm 12.11.2 real** (9 testes, só `config list` e `permissions list`, em cópias temporárias). Cada teste mostra o efeito real do ataque e confirma que o gate falha:
  - SEC-001: `Granted: * build, skills`.
  - SEC-002: em `apps/web`, `minimumReleaseAge=0`, `dangerouslyAllowAllBuilds=true` e `trustPolicy` ausente; na raiz continua 4320.
  - SEC-012: o pnpm ignora `trustPolicy﻿`.
  - SEC-013: o registro efetivo vira o do atacante, pelo YAML e pelo `pnpm_config_registry`.
  - SEC-014: o pnpm aplica `overrides` e `audit.ignore`.
  - No repositório real, a política efetiva confere com o §8.2: 4320, `no-downgrade`, `trustLockfile false`, registro oficial, `skills.dirs []` e nenhum `Granted` no `pnpm permissions list`.
- Mais 5 testes do `--effective` com um pnpm simulado (`npm_execpath`), sem depender do pnpm instalado. Eles cobrem registro global, `"@"` servido por outro registro, `permissions` vindo de fora do YAML e pacote com configuração divergente da raiz.

## Aplicado × plan

- Nada foi aplicado em ambiente real.
- Não rodei nenhum `pnpm install`, `add` ou `remove`.
- O pnpm só rodou em modo leitura (`--version`, `config list`, `permissions list`, `help`), e só em cópias temporárias e no repositório.
- Para descobrir as variáveis de ambiente que o pnpm passa aos scripts, rodei uma vez `pnpm run` num `package.json` sem dependências, na pasta de rascunho (já apagada).

## Contratos publicados/alterados

- `docs/infra/runbook.md` §8.2 e §8.6, descritos acima. Os IDs WS-NN são novos.

## Pendências, riscos e dependências de outras áreas

1. **Commit (techlead):** o commit `7676c10` (O2-IN-04, da outra instância) já levou as minhas mudanças do `docs/infra/runbook.md`: tabela WS-01/WS-02, `--effective` e §8.6. Os 4 arquivos de `scripts/` ainda **não estão commitados**. Hoje, o runbook do HEAD descreve checagens que o script do HEAD não tem. Commite os scripts logo, junto com o fechamento desta tarefa.
2. **`pnpm verify` com `--effective` (techlead, raiz fora do meu escopo):** o `--effective` é opcional. Para que ele rode no `pnpm verify`, troque no `package.json` da raiz `"verify:supply-chain": "node scripts/verify-supply-chain.mjs"` por `"node scripts/verify-supply-chain.mjs --effective"`. O custo é cerca de 0,7 s, e o pnpm já está no PATH sempre que o `verify` roda.
3. **Allowlist de chaves de topo:** uma opção nova e inofensiva no `pnpm-workspace.yaml` (por exemplo `nodeLinker`) agora faz o gate falhar até alguém acrescentá-la em `TOP_LEVEL_KEYS`, com revisão do lead-seguranca. Essa é a troca que o SEC-001 pediu, e está documentada no §8.6.
4. **Residual:**
   - Sem `--effective`, a configuração global do usuário (`~/.npmrc`, rc global) continua fora do alcance do script.
   - Links para diretório fora de `node_modules` falham (nenhum existe hoje).
   - Os arquivos dos spikes WS-01/WS-02 não têm o ID num comentário, porque `tests/fixtures/` está fora do meu escopo. O vínculo é feito pelo caminho exato na tabela.
5. **Re-verificação pelo lead-seguranca no gate O3-SE-02:** reexecutar `gate-bypass/harness.mjs` (B01–B40) contra a versão nova. O harness não está em `docs/seguranca/evidencias/`, então usei os casos do `achados.md` §6.
