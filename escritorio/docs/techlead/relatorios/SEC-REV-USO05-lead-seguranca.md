STATUS: APROVADO_COM_RESSALVAS
Tarefa: SEC-REV-USO05 (REVISAO, só leitura) | Lead: lead-seguranca
Alvo: commit 4aa9f85 — `apps/desktop/src/session-host/{command-rules,edit-rules,read-rules}.ts` + testes
Veredito do gate: APROVADO_COM_RESSALVAS — as 3 ALTA de USO-05-CORR estão fechadas; 0 CRITICA/ALTA novos; 2 MEDIA + 3 BAIXA.

## Escopo e método
Revisão adversarial, só leitura, do novo modelo de regra de sessão de Bash/PowerShell (allowlist fechada, comando exato,
default-deny) introduzido em 4aa9f85, contra a pergunta: existe comando que ganhe regra de sessão e que — sozinho, com
`Edit(<pasta>/**)` ou com `Read` — permita executar código ou escrever fora da pasta, incluindo quando o casamento de
regra do próprio Claude Code der ao comando exato um alcance maior que o esperado.
Lidos: `command-rules.ts` (340–360 `buildCommandSessionRule`, `gitAllowed`, `findAllowed`, `rgAllowed`, `hasForbidden`,
`splitWords`), `edit-rules.ts` (`buildEditSessionRule`, `isSensitiveRelative`, `folderAllowed`, listas `SENSITIVE_*`),
`read-rules.ts`, a fiação em `worker/interactions.ts` (`buildSessionRule`) e o modelo de casamento em
`worker/scripted-sdk.ts` (690–713). Confirmado contra os vetores nomeados pelo techlead. Sem alteração de código.

## Confirmação das correções de USO-05-CORR (as 3 ALTA)
- Prefixo `prog:*` eliminado: `buildCommandSessionRule` só emite `scope:'command'` com o comando exato (`ruleContent: trimmed`).
- Runner/intérprete + `Edit`: runners saíram por completo (allowlist fechada de leitores puros). Nenhum comando que
  executa código de projeto ganha regra, então a combinação com `Edit(<pasta>/**)` deixou de ser um caminho de ACE.
- Denylist incompleta: substituída por allowlist. Os 9 exemplos do techlead (`python3.12`, `pip`, `ipython`, `jupyter`,
  `uvx`, `pipx`, `conda`, `pre-commit`, `git -c core.pager=…`) dão `undefined` (confirmado em `command-rules.test.ts`).
Metacaracteres, encadeamento, substituição, invisíveis/bidi, aspas abertas, programa por caminho/aspas/atribuição,
splatting e travessões/aspas tipográficas do PowerShell: todos barram antes da allowlist. Correto e bem testado.

## Vetor nomeado #1 — git pager/external-diff/textconv via arquivo editável: FECHADO (com dependência)
Cenário: editar `.gitattributes`/`.git/config` dentro da pasta (regra `Edit`) para que `git diff/show/log` rode um driver.
- `git` só recebe regra em subcomando de leitura e é recusado com `-c -C -o --exec-path --output --ext-diff --textconv
  --git-dir --work-tree --config-env` (e formas `=`), em qualquer posição. `git branch` só na forma de listagem.
- O comando que define o driver (`textconv`/`command`/`core.pager`/`core.editor`) só vem de `.git/config`, `~/.gitconfig`
  ou `~/.config/git/config`. Os três são bloqueados tanto pela regra `Edit` (`.git`, `.gitconfig`, `.config/git` em
  `SENSITIVE_*`) quanto pela verificação de segurança do próprio CLI. `.gitattributes` sozinho (mapeia atributo→nome) é
  inerte sem o config que define o comando. Pager/editor vêm de config/env, não de arquivo da árvore — e o env do shell
  não persiste entre chamadas. Conclusão: sem caminho real de execução. A vedação depende de `SENSITIVE_*` do host
  continuar em sincronia com o conjunto perigoso do CLI (ver SEC-071).

## Achados

### SEC-068 — `find -fls <arquivo>` escapa do gate `findAllowed` (escrita fora da pasta)
- Severidade: MEDIA — CWE-77/CWE-20 (gate de segurança incompleto). Sem CVSS de rede (ação local, exige aprovação do card).
- Área responsável: lead-backend
- Local: `apps/desktop/src/session-host/command-rules.ts:276-285` (`findAllowed`).
- Mecanismo: `findAllowed` enumera as ações de escrita/execução do find e as nega — `-exec -execdir -ok -okdir -delete`
  e `-fprint*` (pega `-fprint`, `-fprint0`, `-fprintf`). Falta `-fls <arquivo>`, que grava a listagem num arquivo de
  caminho arbitrário (`find <dir> -fls C:\fora\x`). É da mesma classe de escrita que os `-fprint*` já bloqueados; o autor
  acreditava a lista completa. Logo, `find` deixa de ser "só leitura" como o modelo afirma.
- Reprodução (conceitual): `buildCommandSessionRule('Bash','find . -fls <caminho-fora-da-pasta>')` devolve a regra exata
  em vez de `undefined`. A escrita em si ocorre já na 1ª aprovação do card; a regra de sessão só acrescenta re-execução.
- Correção recomendada: bloquear `-fls` em `findAllowed` — p.ex. tratar `-fls` junto dos demais, ou negar todo token que
  comece com `-f` seguido de ação de escrita. Teste: `find . -fls x` → `undefined`.

### SEC-069 — Semântica de casamento de regra do CLI não verificada em runtime (premissa central)
- Severidade: MEDIA — lacuna de verificação (não é exploração conhecida). A corretude do modelo inteiro depende disto.
- Área responsável: lead-backend (verificação) / techlead (autorizar sessão/SDK real)
- Local: premissa de `command-rules.ts` (cabeçalho) e `worker/scripted-sdk.ts:707-713`.
- Mecanismo: o host emite `ruleContent` = comando exato, sem `:*`. A garantia de que isso cobre SÓ o comando simples
  idêntico — e de que um comando composto re-pede cada parte — é modelada por leitura estática do CLI embutido (2.1.310)
  e reproduzida em `commandRuleCovers`; nenhum teste exercita o matcher real do SDK (o backend admite isto na pendência
  #1). Se o matcher real fizer qualquer casamento por prefixo/subconjunto de tokens para regra sem `:*`, a garantia de
  "comando exato" enfraquece e uma regra de leitor poderia auto-aprovar um comando diferente — exatamente o "alcance
  maior que o esperado" apontado pelo techlead.
- Reprodução sugerida (SDK real, 1 sessão): aprovar `git status` para a sessão e confirmar que `git status -s`,
  `git status; <algo>` e `git statusx` ainda pedem; aprovar `wc a` e confirmar que `wc a b` pede. Enquanto não medido,
  tratar como premissa não confirmada.
- Correção recomendada: um teste de fumaça contra o SDK real cobrindo os casos acima (mesmo roteiro da pendência #1 do
  backend), fechando a lacuna. Baixo custo; alto valor, porque sustenta todo o modelo.

### SEC-070 — `tree -o` e `file -C -m` gravam arquivo: allowlist de leitores puros é imprecisa
- Severidade: BAIXA — a escrita acontece já na 1ª aprovação (o card mostra o comando exato); a regra de sessão não
  escala o risco. Mas a premissa documentada ("nenhum executa ou grava arquivo re-executável") é factualmente falsa.
- Área responsável: lead-backend
- Local: `command-rules.ts:83-98` (`READ_PROGRAMS_BASH`, com `tree` e `file`).
- Mecanismo: `tree -o <arquivo>` escreve a listagem num caminho arbitrário; `file -C -m <nome>` compila e grava
  `<nome>.mgc`. Ambos estão na allowlist incondicional ("qualquer argumento"). Conteúdo não é código diretamente
  executável, e o alvo aparece no card, então não há escalonamento específico da regra de sessão — mas o invariante
  "leitor puro não grava" quebra, e um mantenedor futuro pode confiar nele.
- Correção recomendada: remover `tree` e `file` da allowlist incondicional, ou gateá-los como `find`/`rg` (negar `-o` no
  tree; negar `-C`/`--compile` no file). Ajustar o comentário que afirma que nenhum reader grava arquivo.

### SEC-071 — `.gitattributes` é gravável pela regra `Edit(<pasta>/**)` (defesa em profundidade)
- Severidade: BAIXA — inerte hoje (ver vetor #1); vale como reforço e para não depender de drift das listas.
- Área responsável: lead-backend
- Local: `edit-rules.ts:57-95` (`SENSITIVE_FILES`) — `.gitattributes` não está na lista (diferente de `.gitconfig`,
  `.gitmodules`).
- Mecanismo: a regra de pasta cobre gravar `.gitattributes` sem card. Sozinho não executa nada (precisa do driver em
  config sensível), mas a vedação do vetor #1 passa a depender exclusivamente de os arquivos de config continuarem
  sensíveis. Fechar `.gitattributes` torna a defesa redundante e barata.
- Correção recomendada: acrescentar `.gitattributes` a `SENSITIVE_FILES` (acompanhando a verificação do CLI, se/quando o
  CLI também o proteger). Reavaliar periodicamente a sincronia de `SENSITIVE_*`/`SENSITIVE_PATHS` com o conjunto perigoso
  do CLI embutido a cada atualização de versão.

### SEC-072 — Folding de alias do PowerShell assume `$PROFILE` não gravável e estado de shell não persistente (informativo)
- Severidade: BAIXA — informativo; nenhum caminho real no ambiente atual.
- Área responsável: lead-backend (documentar a premissa)
- Local: `command-rules.ts:111-124` (`PS_READ_ALIASES`) e a re-execução do comando exato.
- Mecanismo: o host decide pelo cmdlet resolvido (`cat`→Get-Content etc.), mas fixa a string original; na re-execução o
  PowerShell resolve o alias de novo. Isso é seguro porque (a) o estado do shell não persiste entre chamadas e (b) o
  `$PROFILE` fica fora da pasta de sessão (e `folderAllowed` barra pasta que contém o perfil), então o agente não
  redefine `cat`/`ls` para algo malicioso sem card. É uma dependência, não um furo — registrar para que uma mudança
  futura (shell persistente, pasta de sessão abrangendo o perfil) não a quebre silenciosamente.

## Varredura dos demais vetores (sem achado)
- Leitores Bash restantes (`ls cat head tail wc stat pwd echo which du df grep`): nenhum tem opção de execução ou de
  escrita em arquivo; sem redirecionamento (barrado por `hasForbidden`) não escrevem. `grep` (inclusive `-P`) não tem
  callout/exec nem `-o`-para-arquivo.
- `rg`: `--pre*` e `--hostname-bin` barrados; ripgrep só escreve em stdout; sem outra opção de exec.
- `git`: todos os caminhos de exec (pager, editor, external diff, textconv, hooks) vêm de config/env sensível ou de flags
  já recusadas; `--no-pager`/`-p` não executam nada por si. Subcomandos de escrita e `git branch <nome>` recusados.
- Cmdlets PowerShell (`Get-Content/ChildItem/Item`, `Test-Path`, `Get-Location`, `Select-String`, `Measure-Object`): só
  leitura; `$`, `(`,`)`,`{`,`}`,`;`,`&`,`|`,`@` e tipográficos barrados impedem expansão, scriptblock e call-operator.
- Fiação `buildSessionRule`: Bash/PowerShell retorna cedo (não cai em edit/read); limite de tamanho aplicado; regra de
  comando nunca vira regra de arquivo. Correto.
- Combinação com `Read`/regras de time (`time-dev`, `skills`): leitura não executa; sem ponte read→exec.
- Normalização/suffix/WORD vs matcher do CLI: programa só ASCII; homoglyph/8.3/caminho/aspas recusados.

## Conclusão
O endurecimento de 4aa9f85 fecha as 3 ALTA de USO-05-CORR e o vetor git nomeado pelo techlead. Nenhum CRITICA/ALTA novo.
Ressalvas: SEC-068 (gate `find -fls` — recomendo corrigir, é barato e está no espírito do próprio gate) e SEC-069
(confirmar em runtime o casamento de regra do CLI — premissa central ainda não medida) são MEDIA; SEC-070/071/072 são
BAIXA/defesa em profundidade. Decisão de bloquear ou aceitar as MEDIA/BAIXA é do usuário, via techlead.

## Pendências e dependências
- SEC-068/070/071 → lead-backend (correções de código; o lead-seguranca não corrige código de outra área).
- SEC-069 → verificação contra o SDK real exige sessão real (custo/autorização do usuário via techlead).
- Revisão feita só por leitura estática; nenhum scanner aplicável a este escopo pontual de regra.
