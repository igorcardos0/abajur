STATUS: APROVADO_COM_RESSALVAS
Tarefa: hosted-perms (correção rápida, 2 bugs do app instalado) | Lead: lead-frontend | Tipo: CORRECAO (feita pelo lead, sem delegação)

## Delegações

| Sub | Frente | Resultado |
|---|---|---|
| — | nenhuma (CORRECAO, "faça você mesmo") | — |

## Bug 2 (URGENTE): "Enviar respostas" preso em "Confira antes de aprovar…"

**Causa.** A trava SR-077 (`apps/web/src/components/console/approve-guard.ts`) não pedia o cartão 100 % visível: pedia
**50 % do cartão** na tela por 700 ms. O `IntersectionObserver` mede a parte do cartão dentro da área visível (a conversa do
console tem rolagem própria, uns 500 px numa janela comum). A razão máxima de um cartão é `altura visível / altura do
cartão`: um cartão com mais que o dobro da área visível nunca chega a 0,5. Quatro perguntas (opções, descrições e o campo
de comentário de cada uma) dão, por estimativa, uns 1.400 px: no máximo ~0,4. A trava nunca soltava, com tudo respondido.

**Por que os testes não pegaram.** No jsdom não existe `IntersectionObserver` (a trava conta como visível) e o E2E roda com
as janelas ocultas (`ESCRITORIO_TEST_HIDE_WINDOW=1`), onde o observer não reporta nada. Os dois ficavam no estado inicial
"visível", e o defeito só aparecia no app instalado.

**Correção.** Agora "na tela" vale **50 % do cartão OU 50 % da linha dos botões que respondem** (onde o clique cai). Os
700 ms e a janela em foco continuam iguais. Cada elemento tem o próprio observer, e um elemento que ainda não reportou não
conta nem a favor nem contra. Sem nenhuma leitura (jsdom, janela não pintada), o cartão conta como visível, como antes.
Isso vale para os três cartões: pergunta (rodapé de "Enviar respostas"), permissão (linha de Negar/Aprovar) e plano (linha
de Pedir mudanças/Aprovar o plano).

**Segundo defeito, achado pelo teste novo.** Esconder e mostrar o cartão de novo no mesmo tick mantinha o destravamento
antigo. A limpeza era adiada num `setTimeout(0)`, que a volta do cartão cancelava. Agora o destravamento cai no cleanup do
efeito que conta: tudo o que encerra um trecho "ativo, em foco e na tela" zera a contagem.

## Bug 1: cartão de permissão ("Conflito com o estado atual", faltava "Aprovar para esta sessão")

**Causa.** O cartão sempre mostrava o botão de sessão. Quando o host não tinha regra (Read fora do projeto, por exemplo), o
main devolvia `CONFLICT` e o toast usava o título do catálogo ("Conflito com o estado atual") com "Este pedido não tem uma
regra para a sessão…".

**Correção.**
- Três respostas: **"Aprovar só desta vez"** (primária), **"Aprovar para esta sessão"** e **"Negar"**. A trava de 700 ms
  vale para as duas aprovações, e "Negar" não espera. A confirmação nativa C1 do main continua igual: o renderer só chama
  `answerPermission` com `allow_session`.
- A regra aparece em palavras acima dos botões e descreve o botão de sessão (`aria-describedby`): "Aprovar para esta sessão
  permite ler arquivos em C:\Users\…\outro e nas subpastas (só leitura) sem perguntar de novo, até a sessão terminar."
  Leitura diz sempre "(só leitura)", que é o sentido pedido pelo backend. O resumo do cartão respondido também usa essas
  palavras: "Aprovado para a sessão às 21:40 · ler o arquivo … (só leitura)".
- **Sem `sessionRule` do host**, o cartão mostra só "Aprovar só desta vez" e "Negar", sem nenhuma mensagem de conflito.
- Se o main ainda assim recusar a sessão com `CONFLICT`, o toast diz "Não deu para aprovar para esta sessão" e "Este pedido
  não pode valer para a sessão inteira. Aprove só desta vez ou negue." O título "Conflito com o estado atual" nunca
  aparece. O cartão perde o botão de sessão (ação `drop-session-rule` no reducer) e o foco volta ao título do cartão, nunca
  para a outra aprovação.

**Formato consumido: contrato v1.4 e pedido `docs/techlead/pedidos/hosted-session-approve.md`.** O pedido saiu às 20:08,
no fim do meu trabalho. Até lá, implementei contra o formato que o backend escreveu em `packages/contracts/src/ipc.ts`
(working tree, ainda sem commit) e depois conferi item por item com o pedido.
- O formato: `sessionRule?: { toolName, ruleContent?, scope?: 'command' | 'domain' | 'read_file' | 'read_folder',
  target? }`.
- `sessionRule` presente quer dizer que o botão de sessão aparece. `answerPermission` não mudou: só
  `decision: 'allow_session'`.
- `scope` e `target` são os campos opcionais. Com eles, o texto vem do host:
  - `command`: "rodar o comando npm run build";
  - `domain`: "abrir páginas de docs.example.com";
  - `read_file`: "ler o arquivo C:\…\README.md (só leitura)";
  - `read_folder`: "ler arquivos em C:\…\outro e nas subpastas (só leitura)".
- Sem eles (produtor v1.3, `target` ausente ou escopo desconhecido), o texto é derivado de `toolName`/`ruleContent`:
  - o formato do CLI `//c/Users/x/**` aparece como `C:\Users\x`;
  - `Bash(pnpm add:*)` vira "rodar comandos que começam com pnpm add";
  - uma regra sem conteúdo diz o alcance ("editar qualquer arquivo");
  - `x/*` aparece como está escrito, nunca como a pasta inteira.
- Os campos v1.4 são lidos por um tipo alargado (`OfferedSessionRule`), então o web compila com o contrato v1.3 e com o
  v1.4. Conferi com um arquivo de tipos à parte em modo strict.
- Todo pedaço vindo do pedido (comando, caminho, domínio) passa por `toSafeLabel`: uma linha só, escapes visíveis, até
  100 caracteres e "…". Marcação (`<b>`, `**`, `` ` ``) aparece literal; há teste para isso.

**Conferência com o pedido do backend.**

| Item | Situação |
|---|---|
| 1. Botão de sessão condicional | Feito. |
| 2. Texto da regra por `scope` | Feito. As frases não são as sugeridas, mas mantêm o sentido "só leitura": uma frase única "Aprovar para esta sessão permite {regra} sem perguntar de novo…", com a regra no infinitivo; o design pode ajustar. |
| 3. Resumo depois de aprovar | Mantive a chave do design "Aprovado para a sessão às {hora} · {regra}", com a regra em palavras (já diz "só leitura"), e não "Leitura aprovada…". |
| 4. Diálogo C1 do main | Intocado. |
| 5. `CONFLICT` como rede de segurança | Mantido, com o texto novo pedido pelo techlead. |
| 6. Fixture | `Write` sem regra: feito. Os cartões `Read` (`read_file`) e `Glob` (`read_folder`) **não** entraram no roteiro, porque mexeriam na sequência de vários testes longos de integração; os quatro escopos e o caso ausente estão cobertos nos testes de componente do cartão. |

## Revisão

- Checklist da área: 7 dos 14 itens se aplicam. Desses, 6 estão OK e 1 está parcial: lint e typecheck passam, o build não
  rodou, por instrução.
- Não se aplicam (sem rota, SEO, tracking nem header novos): rotas/cache, metadata e sitemap, Lighthouse,
  imagens/fontes, tracking, 404/500 e headers.
- Tokens: só classes já existentes (`permission-card-rule-*`).
- Texto: tudo por `t()`. `source-rules.test.ts` passa (chaves literais, nenhuma chave sem uso).
- axe: o teste de axe do console com o cartão de permissão aberto continua passando.
- Escopo: só `apps/web/**`, mais este relatório.

## Correções feitas pelo lead

- `apps/web/src/components/console/approve-guard.ts`: a trava passa a contar o cartão OU a linha dos botões (`GuardTargets
  { card, actions }`), com os mesmos 700 ms e a mesma janela em foco. O destravamento cai no cleanup (fim da corrida do
  `setTimeout(0)`).
- `question-card.tsx`, `plan-card.tsx`: ligam o ref `actions` (rodapé ou linha dos botões) à trava.
- `permission-card.tsx`: três respostas com os rótulos novos; botão de sessão só com regra; frase da regra em palavras com
  `aria-describedby`; foco no título depois de `no-session-rule`.
- `session-rule.ts` (novo): regra em palavras (`sessionRuleOf`, `readableRule`, `displayPath`, `folderOf`), lendo os
  campos v1.4 quando vêm e derivando quando faltam.
- `use-interactions.ts`: em `CONFLICT` com `allow_session`, toast em palavras simples, ação `drop-session-rule` e resultado
  `no-session-rule`.
- `lib/i18n/texts.control.ts`: chaves `console.permission.approve-once`, `.approve-session`, `.session-rule`,
  `.no-rule.title`, `.no-rule` (texto novo) e `console.permission.rule.*` (23 frases de regra; as de leitura dizem "(só
  leitura)").
- Fixture:
  - `lib/fixtures/hosted-script.ts`: `Edit(src/app/**)` com regra; `Write` sem regra, mostrando o cartão de dois botões.
  - `handlers-hosted.ts`: `allow_session` sem regra devolve `CONFLICT` antes de qualquer diálogo, como o main.
  - `apps/web/docs/dados.md`: atualizado.
- Testes:
  - `src/test/viewport.ts` (novo): `IntersectionObserver` falso que mede como o navegador (thresholds, relatório inicial,
    só reporta ao cruzar um threshold).
  - `approve-guard.test.tsx`: +7 casos com cartão 3x maior que a viewport (11 no total).
  - `cards.guard.test.tsx` (novo, 14 casos): os três cartões maiores que a viewport, as três respostas do cartão de
    permissão, os 4 escopos mais o ausente, e a marcação literal.
  - `session-rule.test.ts` (novo, 55 casos): v1.4, v1.3, segurança dos pedaços, `folderOf`/`displayPath` e
    `sessionRuleOf`.
  - Atualizados: `session-console.cards.test.tsx` (CONFLICT), `session-console.test.tsx` (frase da regra, Write sem
    sessão), `hosted.test.ts` (CONFLICT da fixture), `test-support.tsx` (`unlocked` espera até 3 s).

## Evidências finais

- Os testes novos contra a trava ORIGINAL (`git show HEAD:…/approve-guard.ts`, atrás de um adaptador da assinatura nova):
  **9 falham**, todos os casos de cartão alto nos três cartões mais o caso de esconder/mostrar. Com a correção, todos
  passam. Cobrem o bug relatado.
- `pnpm --filter @escritorio/web lint` → passou (eslint `--max-warnings 0`, 0 problemas).
- `pnpm --filter @escritorio/web typecheck` → passou (`next typegen && tsc --noEmit`).
- `pnpm --filter @escritorio/web test -- --maxWorkers=4` → **72 arquivos, 1103 passaram, 1 pulado** (já existia), 62,5 s.
- Os três comandos rodaram no estado final.
- `prettier --check` nos 18 arquivos alterados → OK.
- O `prettier --check apps/web` aponta 63 arquivos que não são meus: estão com CRLF no working tree e LF no índice
  (`git ls-files --eol`), situação anterior a esta tarefa.

## Contratos publicados/alterados

- Nenhum contrato meu mudou. Consumo, como opcionais, os campos v1.4 de `PendingInteraction.sessionRule` (`scope`,
  `target`), que estão no working tree do lead-backend.

## Pendências, riscos e dependências de outras áreas

- **lead-qa (E2E quebra com os rótulos novos).** Trocar "Aprovar uma vez" por "Aprovar só desta vez" e "Aprovar para a
  sessão" (botão do cartão) por "Aprovar para esta sessão" em:
  - `tests/e2e/helpers/hosted-script.ts:395-396`;
  - `tests/e2e/specs/flows/f4-novo-projeto-hospedado.spec.ts`, linhas 492, 504-505, 574-575, 665, 705, 751, 799, 866 e 949.

  Os botões do diálogo nativo C1 (`['Aprovar para a sessão', 'Cancelar']`, linha 592) são do main e não mudaram.
- **Verificação manual no app instalado (o E2E não cobre: janelas ocultas).** Depois do próximo build:
  1. Cartão de 4 perguntas: responder tudo, rolar até "Enviar respostas", destrava em cerca de 0,7 s e envia.
  2. Rolar para cima: trava de novo.
  3. Cartão de permissão de leitura fora do projeto: com regra, três botões e a frase "ler …"; sem regra, só dois.
- **lead-design.** Adotar no `docs/design/ux/microcopy.md` e no `console-sessao.md` §9.2/§9.3:
  - os rótulos novos (`console.permission.allow-once` passa a "Aprovar só desta vez", `.allow-session` passa a "Aprovar
    para esta sessão");
  - as chaves novas de `texts.control.ts`;
  - a regra da trava ("50 % do cartão ou da linha dos botões");
  - "botão de sessão só com `sessionRule`".

  Depois disso, apagar as chaves de `texts.control.ts`. O teste `app-messages.test.ts` avisa da duplicata.
- **lead-backend.**
  - O contrato v1.4 ainda está sem commit no working tree. Os commits do frontend e do backend podem entrar em qualquer
    ordem: o web compila com os dois contratos.
  - Se os nomes `scope`/`target` mudarem, só `session-rule.ts` precisa de ajuste: sem eles, o cartão cai no texto derivado
    e continua correto.
  - Quando o v1.4 entrar, `OfferedSessionRule` pode virar só `SessionRule`.
  - O texto do C1 (main) segue mostrando a regra exata `Read(//c/...)`: é o lugar certo para ela.
- **Fixture x host real.** A fixture mantém uma regra de `Edit` para mostrar o texto de pasta, mas o host v1.4 só monta
  regras de comando, domínio e leitura. É um desvio consciente, só para cobrir a UI.
- Não rodei build nem abri o app/navegador (instrução: sem build; preview fora do escopo de arquivos).
