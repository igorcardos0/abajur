STATUS: APROVADO_COM_RESSALVAS
Tarefa: USO-05-CORR-2 (CORRECAO: 3 achados da revisão automática de 4aa9f85 + acréscimo SEC-068/070/071/072 do lead-seguranca) | Lead: lead-backend
Tipo: CORRECAO — feita pelo lead, sem delegação. Sem commit (instrução).

## Delegações
| Sub | Frente | Resultado |
|---|---|---|
| — | nenhuma (correção de segurança; o lead corrige pessoalmente) | — |

## O que mudou

### 1. ALTA — `git` fora da allowlist (`command-rules.ts`)
- Todo comando `git` (Bash e PowerShell, qualquer subcomando, `git.exe`, `GIT`) dá `undefined`: só "Aprovar só desta vez".
  Removidos `GIT_READ_SUBCOMMANDS`, `GIT_FORBIDDEN_FLAGS*`, `GIT_BRANCH_WRITE_FLAGS*` e `gitAllowed`. O item 3 (diferencial
  de parser na denylist de flags do git) some junto.
- Mesmo critério aplicado aos outros programas (arquivo de configuração gravável na pasta):
  - `rg`: confirmado no binário do CLI embutido 2.1.310 (o ripgrep vem compilado nele; texto da ajuda): lê config **só**
    se `RIPGREP_CONFIG_PATH` estiver definido e não vazio. O env do SDK é allowlist (`env.ts`: PATH, PATHEXT, SystemRoot,
    COMSPEC, USERPROFILE, APPDATA, LOCALAPPDATA, TEMP, TMP, CLAUDE_CONFIG_DIR) e o snapshot do shell do CLI só exporta
    `PATH` (`builtin printf 'export PATH=%q'`). `.ripgreprc` também está na lista protegida do CLI. Fica, com allowlist
    de opções. Os `.gitignore/.ignore/.rgignore` que ele lê só filtram resultado.
  - `grep` (GNU 3.0 no Git for Windows), `find` (findutils 4.11), `ls`, `cat`, `head`, `tail`, `wc`, `stat`, `du`, `df`,
    `pwd`, `echo`, `which`: não leem configuração. `GREP_OPTIONS` (ainda lido pelo grep 3.0) não está no env e só acrescenta
    opções do grep, que não executam nada.
  - `file` (5.48): lê magic de `~/.magic*` (perfil), nunca contido numa pasta de sessão (`folderAllowed`); magic não executa.
  - `tree`: não lê config (o `.gitignore` só com `--gitignore`, não permitido).

### 2. MÉDIA — allowlist de opções por programa (`command-rules.ts`)
Cada programa aceita só as opções listadas; qualquer outra, ou argumento que comece com `-` (com ou sem aspas/escape,
inclusive `-` e `--`), dá `undefined`. Valor de opção checado (contagem, texto que não começa com `-`, enum).
- Estilo getopt: `flags` booleanas combináveis (`-lah`); opção com valor só como token separado (`-n 20`; `-n20` e `-qn 20`
  recusados, sem ambiguidade); longa com valor só com `=` (`--include=x`; `--include x` recusado).
  - `ls -l -a -A -h -R -1 -t -S -r -d` · `cat -n` · `head`/`tail -n N -c N` e `-N` (tail aceita `+N`) · `wc -l -w -c -m`
  - `stat`, `pwd`, `echo`: só posicionais · `which -a` · `file -b -i -L --mime-type` · `du -s -a -h -c -k -d N
    --max-depth=N` · `df -h -k -T` · `tree -a -d -L N` · `grep -r -n -i -l -c -v -E -F -w --include= --exclude=
    --exclude-dir=` · `rg -i -n -l -c -v -w -F -S -s -g X -t T --glob= --type= --hidden --files`
- Estilo palavra (nome exato, sem abreviação/alias/`-X:valor`): `find -name -iname -path -type f|d|l -maxdepth N -mindepth N
  -size [+-]N[bcwkMG] -mtime [+-]N`; PowerShell (sem caixa):
  - `Get-Content -Path -LiteralPath -TotalCount -Head -Tail -Raw -ErrorAction`
  - `Get-ChildItem -Path -LiteralPath -Filter -Recurse -Depth -Force -File -Directory -Name -ErrorAction`
  - `Test-Path -Path -LiteralPath -PathType Leaf|Container|Any` · `Get-Item -Path -LiteralPath -Force -ErrorAction`
  - `Select-String -Path -LiteralPath -Pattern -SimpleMatch -CaseSensitive -ErrorAction` · `Get-Location`, `Measure-Object`:
    sem parâmetro nomeado.
  - Avaliação do `-Force`: só em Get-ChildItem/Get-Item (só mostra ocultos). Não no Get-Content (o parâmetro genérico de
    provider fala em "criar diretórios"). `-ErrorAction` limitado a SilentlyContinue/Continue/Stop/Ignore (sem Inquire).
- Endurecimentos da mesma classe (decisão minha, reversíveis):
  - nome do programa: só `.exe` é removido, e só no Bash. `cat.bat`/`cat.cmd`/`cat.ps1`/`tree.com` e, no PowerShell,
    `Get-Content.ps1`/`gc.ps1`/`ls.exe` dão `undefined` (antes, `.cmd/.bat/.com/.ps1` eram removidos e um script com nome
    de leitor achado no PATH ganhava regra);
  - PowerShell: só cmdlets de leitura e aliases. Programa nativo no PowerShell (`rg`, `find` = find.exe, `grep`, `wc`) não
    ganha regra (antes `rg`/`find`/`git` passavam pelo ramo comum).

### SEC-071 — `.gitattributes` (`edit-rules.ts`)
- Novo `HOST_GUARDED_FILES = ['.gitattributes']`. `buildEditSessionRule` não oferece a regra de pasta para uma escrita em
  `.gitattributes` (raiz, subpasta, qualquer caixa). `.gitmodules`, `.gitconfig` e `.git/**` já estavam nas listas do CLI
  (`SENSITIVE_FILES`/`SENSITIVE_DIRECTORIES`). Testes de cada um.
- **Desvio:** não coloquei em `SENSITIVE_FILES`. Essa lista espelha o CLI 2.1.310 (`qpn`, 37 nomes, teste fixa) e alimenta
  `editRuleCovers`, o modelo do CLI do SDK de roteiro. **O CLI não protege `.gitattributes`.** Então, depois de a regra ser
  concedida a partir de outro arquivo, o CLI real cobre a escrita em `.gitattributes` sem perguntar. Pôr o nome em
  `SENSITIVE_FILES` faria o modelo afirmar o contrário e esconder isso. Um teste documenta o comportamento real
  (`editRuleCovers(.gitattributes) === true`). Fechar de verdade exigiria uma regra de sessão `ask` junto da `allow`. No
  `r_` (checkWritePermissionForTool) do CLI 2.1.310, as regras ask são avaliadas antes do acceptEdits e das allow, pelo
  mesmo casador. Fica como proposta (pendência 2). Com o `git` fora da allowlist, o vetor já não tem regra de sessão.

### SEC-072 — README
Seção "Premissas das regras de comando": alias do PowerShell × `$PROFILE` fora da pasta; config lida do projeto
(`RIPGREP_CONFIG_PATH`); casamento exato do CLI ainda não medido (SEC-069).

## Testes (`command-rules.test.ts` reescrito; 354 testes nos dois arquivos de regra)
- Negativos por vetor: `git status/log/diff/show/rev-parse/branch/--no-pager log/git.exe/GIT`, as flags antigas, escrita,
  PowerShell `git`; `tree -o x` (3 posições), `file -C`, `file -C -m x`, `file -m x`, `file -z`, `--compile`; `find -fls x`,
  `find . -fls x`, `-fprint0`, `-fprint`, `-fprintf`, `-delete`, `-exec*`, `-ok*`; `rg --pre*`, `--hostname-bin`, `-z`,
  `-iz`; `tail -f`.
- Uma flag desconhecida por programa (os 16 do Bash e os 7 cmdlets). Valores inválidos (`-n -5`, `-n x`, `1K`, `-type x`,
  `-name -delete`, `-Depth x`, `-ErrorAction Inquire`...). Formas ambíguas recusadas. Posicional com `-` (aspas, escape,
  `-`, `--`, `--%`).
- Positivos: ~95 comandos de leitura comuns recebem a regra exata (`ls -lah src`, `head -20 x`, `grep -rn --include=a.ts
  TODO src`, `find src -maxdepth 2 -type d`, `find . -size -1M`, `rg -n -t ts TODO`, `Get-ChildItem -Recurse -ErrorAction
  SilentlyContinue`, `type -Tail 3 log.txt`...).
- Consumidores: `interactions.test.ts` (regra com segredo agora `grep -rn "x-api-key: …" .`; allow_session hostil com
  `ls -la`; suppress com `ls`; `git status`/`tree -o` → sem regra em buildSessionRule), `scripted-host.test.ts` (`ls -la`
  / `wc -l notas.md` no lugar de `git status`/`git log`), comentário de `scripted-uso.test.ts`.

## Revisão
- Checklist: comando exato mantido; recusa de encadeamento/substituição/redirecionamento/quebra de linha mantida
  (`hasForbidden`/`splitWords` intactos); `Edit(<pasta>/**)` mantido; testes antigos que ainda fazem sentido mantidos
  (runners, metacaracteres, invisíveis, caminho/aspas/atribuição, UNC exato, commandRuleCovers). Escopo: `git status` = 9
  arquivos, todos em `apps/desktop/src/session-host/**`. `texts.ts` não precisou mudar (C1 de `command` já mostra só o
  comando exato).
- Falhas do pré-run, corrigidas: lint `no-misused-spread` no laço de flags (troquei o spread por `charAt`); um positivo meu
  usava `^`, que é metacaractere recusado (troquei o padrão). O `prettier --write` reformatou tabelas antigas do README
  (já fora do padrão no HEAD). Restaurei o README e reapliquei só a minha seção.

## Evidências finais (depois da última mudança)
- `pnpm --filter @escritorio/desktop typecheck` → limpo · `@escritorio/contracts typecheck` → limpo ·
  `@escritorio/web typecheck` → limpo.
- `pnpm --filter @escritorio/desktop lint` → limpo (`--max-warnings 0`).
- `pnpm --filter @escritorio/desktop test --maxWorkers=4` → **138 arquivos, 2723 testes ok, 2 pulados; 0 falhas**.
- `prettier --check` nos 8 arquivos .ts tocados → ok.
- Leituras no CLI embutido (só `rg -a` no binário, nunca executado): ripgrep/config; snapshot só com PATH; `qpn` sem
  `.gitattributes`; ordem de `r_`: deny → … → ask → safety → acceptEdits → allow.

## Contratos publicados/alterados
- Nenhum de IPC (formato igual; `scope` continua `command`). **Doc desatualizado fora do meu escopo:**
  `docs/contratos/ipc.md` linhas 227-238 ainda dizem que `git status/log/...` ganham regra e falam em "find sem -exec".
  Texto proposto: "**só** para um leitor da allowlist com **allowlist de opções por programa** (`command-rules.ts`):
  `ls cat head tail wc stat pwd echo which file du df tree grep find rg` no Bash e `Get-Content Get-ChildItem Test-Path
  Get-Location Get-Item Select-String Measure-Object` (e aliases) no PowerShell; opção fora da lista ou argumento que
  comece com `-` → sem regra; **nenhum comando `git`** ganha regra (USO-05-CORR-2)". Peço autorização para editar.

## Pendências e riscos
1. **SEC-069 continua aberta**: o casamento exato do CLI real não foi medido (exige sessão real com custo). Roteiro:
   aprovar `ls -la` para a sessão; `ls -la -R`, `ls -lax`, `ls -la; x` devem pedir de novo; `git status` sem botão de sessão.
2. **SEC-071, cobertura real**: o host não oferece a regra a partir de `.gitattributes`, mas uma regra concedida a partir de
   outro arquivo cobre `.gitattributes` no CLI real. Fechamento real proposto: em `allow_session` de `edit_folder`,
   emitir também `{addRules, behavior:'ask', rules:[Edit(<pasta>/**/.gitattributes)], destination:'session'}`. Precisa de
   decisão e de medição no SDK real (o casamento de `**/` não foi medido). Hoje o vetor é inerte: o driver só sai de config
   protegido, e o git não tem mais regra de sessão.
3. **Plantar binário no PATH** (para lead-seguranca): todo leitor é resolvido pelo PATH. Se o PATH do usuário tiver uma
   entrada relativa ou dentro da pasta, o agente pode gravar ali um `tree.exe`/`rg.exe` e um comando aprovado roda esse
   binário. Os de `/usr/bin` vêm antes no Git Bash. Mitigação possível: não oferecer regra de comando se alguma entrada do
   PATH do env do SDK for relativa ou estiver dentro da pasta. Não implementada (fora do pedido).
4. **`git` aprovado uma vez** continua podendo executar código num repositório plantado (bare repo/`gitdir:` com
   `core.fsmonitor`). É o mesmo risco do Claude Code fora do app, sem regra de sessão. Avisar no card ou no C1 é decisão de
   produto (design/segurança).
5. Usabilidade: comandos com opção fora da lista passam a pedir sempre (ex.: `head -n5`, `ls --color`, `grep -e x`). A
   lista é fácil de ampliar se o uso mostrar a falta, sempre com o mesmo critério.
