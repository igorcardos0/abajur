STATUS: APROVADO
Tarefa: USO-05-CORR (2 achados ALTA da revisão de segurança de f112703, + 1 ALTA da correção de rumo) | Lead: lead-backend
Tipo: CORRECAO — feita pelo lead, sem delegação (escopo acoplado no host do SDK e no contrato)

## Delegações
| Sub | Frente | Resultado |
|---|---|---|
| — | nenhuma (correção de segurança; o lead corrige pessoalmente) | — |

## Decisão aplicada (com a correção de rumo do techlead)
A primeira entrega trocou prefixo por "comando exato + denylist (DANGEROUS_PROGRAMS + CODE_RUNNERS)". A revisão
automática apontou uma 3ª brecha ALTA: a denylist é incompleta (`python3.12`, `pip`, `ipython`, `jupyter`, `uvx`,
`pipx`, `conda`, `pre-commit`, `git -c core.pager=... log` passavam). O techlead mandou **trocar a denylist por uma
ALLOWLIST fechada**. Implementado o modelo final: **só o comando exato, só para programa de leitura pura da allowlist;
default-deny para todo o resto**. Sem regra de prefixo em lugar nenhum. `Edit(<pasta>/**)` mantido.

## O que mudou
### `command-rules.ts` (reescrito, allowlist fechada)
- `buildCommandSessionRule` só devolve regra (sempre `scope: 'command'`, exata) quando o programa é leitura pura:
  - Bash: `ls cat head tail wc stat pwd echo which file du df tree grep` (qualquer argumento — nenhum executa ou grava
    arquivo re-executável).
  - PowerShell: `Get-Content Get-ChildItem Test-Path Get-Location Get-Item Select-String Measure-Object` + aliases
    (`gci dir ls gc cat type gi gl pwd sls measure`).
  - `find` só sem `-exec/-execdir/-ok/-okdir/-delete/-fprint*`; `rg` só sem `--pre*`/`--hostname-bin` (mesma classe de
    execução por arquivo que o `find -exec`).
  - `git` só nos subcomandos de leitura `status/log/diff/show/rev-parse` e `branch` (sem nome de branch nem flag de
    escrita), e **recusado** se houver `-c -C -o --exec-path --output --ext-diff --textconv --git-dir --work-tree
    --config-env` em qualquer posição (inclui a forma `--output=…`).
- Normalização do programa antes da busca: minúsculas, sem `.exe/.cmd/.bat/.com/.ps1`; programa com caminho ou aspas é
  **recusado** (poderia ser um binário plantado pelo agente com nome de item da allowlist).
- Removidos `READ_ONLY_PROGRAMS`, `CODE_RUNNERS`, `DANGEROUS_PROGRAMS` e o `scope: 'command_prefix'`. `commandRuleCovers`
  passou a casar só o comando idêntico (sem prefixo).
- Metacaracteres/encadeamento/substituição (`; & | < > $ \` ( ) { } [ ] * ? ! # ^`, quebra de linha, invisível/bidi,
  aspas abertas; no PowerShell também `@` e aspas/travessões tipográficos) já barravam antes de qualquer allowlist.

### `edit-rules.ts`
- Lógica inalterada (`Edit(<pasta>/**)` continua). Nota no cabeçalho explicando por que a combinação com runner deixou
  de existir (nenhum comando que executa código ganha regra de sessão).

### Contrato (`packages/contracts/src/ipc.ts`) e doc (`docs/contratos/ipc.md`)
- `SESSION_RULE_SCOPES` perde `command_prefix` (fica `command|domain|read_file|read_folder|edit_folder`). Compatível na
  prática: o renderer (`apps/web/.../session-rule.ts`) trata `scope` como string livre e cai no texto derivado; typecheck
  do web limpo. `IPC_CONTRACT_VERSION` segue `'1.4'`.

### C1 (`main/ipc/texts.ts`)
- `c1Coverage` só tem o ramo `edit_folder`. Uma regra de comando (sempre exata) mostra só "Regra: <comando exato>", sem
  linha "Vale para…".

## Revisão
- Checklist da área: aderência ao briefing (allowlist, exato, Edit mantido), escopo (15 arquivos, só os meus — `git
  status` confere), contratos consumidos/publicados, sem segredo, validação na fronteira. Falhas encontradas: as 2 do
  pré-run (consumidores assertando regra para `npm`/`pnpm`), corrigidas (ver abaixo).

## Correções feitas pelo lead
- `scripted-host.test.ts`, `interactions.test.ts`: cenários que ofereciam regra para `npm`/`pnpm` passaram a usar leitores
  (`git status`, `git log`) — o ponto do teste (host ignora `suggestions` hostis e monta a própria regra) fica intacto.
- `scripted-uso.test.ts`, `hosted-uso.test.ts`, `interactions.test.ts` (buildSessionRule): ajustados para exato/allowlist.
- `ipc-v1-4.test.ts`, `uso-hosted.test.ts`: `command_prefix` agora é rejeitado pelo schema (teste negativo).
- Comentários de `scripted-sdk.ts`, `interactions.ts`, `README.md` atualizados (sem prefixo).

## Evidências finais (depois da última mudança + prettier)
- `pnpm --filter @escritorio/desktop typecheck` → limpo (`tsc --noEmit` + `-p scripts`).
- `pnpm --filter @escritorio/desktop lint` → limpo (`eslint . --max-warnings 0`).
- `pnpm --filter @escritorio/desktop test --maxWorkers=4` → **138 arquivos, 2543 testes ok, 2 pulados; 0 falhas**.
- `pnpm --filter @escritorio/contracts test --maxWorkers=4` → 593 ok; `pnpm --filter @escritorio/web typecheck` → limpo.
- `prettier --check` nos arquivos tocados → ok. Sem build (instrução). CLI embutido só lido, nunca executado; o modelo
  de regra foi lido no binário 2.1.310, não medido com SDK real.
- Testes negativos por vetor: `command-rules.test.ts` cobre os 9 exemplos de brecha do techlead (todos `undefined`), os
  runners, `git` com flag/subcomando de escrita, `find -exec/-delete`, `rg --pre`, programa por caminho; e os permitidos
  (`cat`/`wc`/`git status`/`Get-Content HKLM:`/`cat //server/share`...) dão a regra exata.

## Contratos publicados/alterados
- `packages/contracts/src/ipc.ts`: `SESSION_RULE_SCOPES` sem `command_prefix` (mantém `edit_folder`).
- `docs/contratos/ipc.md`: descrição da regra Bash/PowerShell reescrita para a allowlist.

## Pendências, riscos e dependências de outras áreas
1. **Verificação no app instalado/SDK real** não feita (exige build + sessão real com custo): roteiro — `git status` →
   "Aprovar para a sessão" → o mesmo `git status` não repede; `git commit`/`npm test`/`python3.12` → sem botão de sessão;
   `wc -c x` depois de aprovar `wc x` → repede (regra exata).
2. **lead-seguranca**: validar a allowlist (completude dos leitores puros, `git` subcomandos/flags, `rg --pre`/`find`) e
   confirmar o fechamento das 3 ALTA. Observação: incluí guardas além da letra do briefing (`rg --pre`/`--hostname-bin`,
   `find -okdir`, flags de escrita de `git branch`) por serem a mesma classe de ACE — reversível se o gate pedir.
3. **lead-frontend**: a lógica de prefixo defensiva em `session-rule.ts`/`commandRule` (para formas nativas do Claude
   Code) foi mantida intacta; nada a fazer, mas registro que `command_prefix` saiu do enum.
4. **lead-qa**: E2E com SDK de roteiro — regra só para leitores da allowlist; runner/perigoso/`git` de escrita sem regra.
