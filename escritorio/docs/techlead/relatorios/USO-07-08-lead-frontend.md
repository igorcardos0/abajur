# USO-07, USO-08, USO-13 e cosméticos C-11 a C-13 (lead-frontend)

Escopo: `apps/web/**`. Feito pelo próprio lead, sem subagentes. Nada commitado.

## Verificação
- `eslint . --max-warnings 0`: limpo.
- `vitest run --maxWorkers=4`: 74 arquivos, 1147 testes passando, 1 ignorado (que já existia).
- `tsc --noEmit`: 1 erro que não é meu, em `src/components/settings/hooks-section.tsx(87)`. O contrato ganhou o issue `hooks_dir_unsafe` (USO-01, `packages/contracts/src/ipc.ts`, edição de outra frente) e o `switch` de `issueText` não o cobre. Falta a chave de microcopy e o `case`. Não toquei.
- Sem build, como pedido.

## USO-07: "O TechLead está trabalhando…"
- `console/use-techlead-activity.ts` (novo): usa o mesmo redutor da cena (`createSceneStore`, modo ao vivo). Entrega só uma string pequena ao React, então o console não renderiza a 4 Hz.
- Turno ativo = `summary.sessionStatus === 'active'`. Com ferramenta: a `actionText` do TechLead, ou, se ele só espera os delegados, a do agente que mudou de estado por último ("UI: Editando arquivos"). Frases do dicionário de balões, nunca conteúdo de agente.
- `session-console.tsx`: linha discreta sob a conversa, fora do `role="log"` (a ação muda muito e não deve ser lida a cada vez). Some quando há cartão pendente, ao interromper, parar ou terminar.
- A coluna "Sessão" soma 1 quando o TechLead está ativo (o backend nunca conta a thread principal, `packages/db/src/repos/sessions.ts`).
- Textos novos: `console.working`, `console.working.action`.

## USO-08: sem login no Claude Code
- Faixa (`Banner`, tom warning): "Você não está conectado ao Claude Code. Abra um terminal, rode `claude` e use /login, ou use uma chave de API em Configurações." O `claude` aparece como código. "Configurações" é link para `/configuracoes/?secao=acesso`.
- Detecção, com o código opcional: `techlead-speech.tsx` lê `AUTH_REQUIRED` em `reason`, `code`, `error_code`, `errorCode`, `end_reason`, `endReason` (plano ou dentro de `error`) nos eventos `session_end` e `stop` da thread principal. O campo exato ainda não existe no contrato.
- Enquanto o host não manda o código, o texto do CLI no `stop` ("Not logged in … /login", até 160 caracteres) também aciona a faixa.
- O texto em inglês nunca vira bolha do TechLead (`speechOf` o descarta). O estado vazio "lendo a descrição" some nesse caso.
- Aviso ao backend: o campo é livre. Se o nome final for outro, é só incluir em `authRequiredOf`.
- Aviso ao QA: `tests/e2e/specs/flows/f4-novo-projeto-hospedado.spec.ts:200` espera `getByText(/Not logged in/i)`. Com esta mudança o texto em inglês deixa de aparecer. O E2E deve esperar a faixa em PT-BR.

## USO-13: console reaberto mantém o histórico
- `console/history-model.ts` (novo, funções puras): lê a timeline (`permission_request`, `question`, `user_action`), paginada (200 por página, até 20 páginas), e monta os cartões no estado final.
  - O pareamento usa `tool_use_id` primeiro e, sem ele, o mais antigo sem resposta da mesma ferramenta e agente. Os `user_action` vêm da trilha de auditoria (SD-10), que já grava ferramenta, tool use, agente e SHA do input.
  - Estados: "Aprovado uma vez às…", "Aprovado para a sessão…", "Negado às…", "Plano aprovado às…" / "Mudanças pedidas às…" e "Respondido às…". Só conta ação com outcome applied, delivered, queued ou unconfirmed.
  - Um pedido sem resposta termina como "Expirou sem resposta" (ou "A sessão terminou antes da resposta" se a sessão acabou). Nunca fica aberto: `expiresAt = createdAt`.
- `use-interactions.ts`: lê o histórico uma vez, depois que a lista de pendentes chegou.
  - Sem duplicar: um pedido real (lista ou push) substitui o cartão histórico equivalente (mesmo tool use, ou mesma ferramenta, agente e instante ±3 s), e um histórico equivalente a um real já presente é descartado, um a um.
  - Uma falha na leitura do histórico não quebra o console.
- Limite do que a trilha guarda, que o techlead precisa saber: a trilha só guarda ids, enums e SHA-256 (audit-trail.ts), nunca o texto. Por isso:
  - A pergunta respondida diz "Respondido às 21:27", sem as opções escolhidas (chave nova `console.question.done.no-summary`).
  - A mensagem do usuário vira a linha "Você mandou uma mensagem às 21:27.", sem as palavras. Isso é por desenho (`control-store.ts`: as palavras nunca saem da memória).
  - Para mostrar as respostas e as mensagens de verdade, o backend teria de gravar o texto mascarado, o que é decisão de segurança (lead-seguranca).
- Os cartões históricos aparecem de acordo com a hora do evento. A coluna "Pendências" continua contando só o que está aberto.
- Teste de componente com o app reaberto: `session-console.history.test.tsx` (pergunta, 3 permissões, plano, mensagem duplicada na trilha, pedido sem resposta, paginação por cursor, sessão encerrada, substituição por pedido real, axe).

## Cosméticos
- C-11 (feito, não visto no app real): o `min-width` do shell era 64rem fixo. Com a janela em 1024 px a área útil é alguns px menor que isso (moldura), daí a rolagem horizontal. Agora é `min(64rem, 100vw)` (`app-shell.tsx`). Encaixar o app em meia tela (960 px) ainda depende de baixar `minWidth: 1024` em `apps/desktop/src/main/window.ts` (backend), e a faixa compacta já se vira abaixo de 1024.
- C-12 (feito, lado do frontend): no Histórico, uma sessão hospedada ainda aberta dura até agora (`history-screen.tsx`). A externa continua contando até o último evento. Teste novo em `history.test.tsx`.
- C-13 (feito): "Responder pergunta" e "Abrir permissão" (card do Prédio, banner do painel do agente e a notificação) agora abrem `…&aba=console&foco=pedido`. O console foca o título do primeiro pedido pendente, uma vez. Trocar de aba descarta o parâmetro. Mudanças em `routes.ts` (`sessionHref(…, { focusPending })`), `session-card.tsx`, `agent-panel.tsx`, `notification-bridge.tsx`, `session-screen.tsx`. Os testes de href foram atualizados.
- C-14: é do backend (textos do servidor de controle), não toquei.
- C-15: não toquei. O próprio achado diz que pode ser só do SDK de roteiro (2 ms entre `permission_request` e `tool_start`).

## Arquivos
Novos: `console/use-techlead-activity.ts`, `console/history-model.ts`, `console/session-console.uso07-08.test.tsx`, `console/session-console.history.test.tsx`.
Alterados: `console/session-console.tsx`, `console/techlead-speech.tsx`, `console/use-interactions.ts`, `console/interaction-model.ts`, `console/card-frame.tsx`, `console/question-card.tsx`, `lib/i18n/texts.control.ts`, `shell/app-shell.tsx`, `shell/routes.ts`, `building/session-card.tsx`, `agent-panel/agent-panel.tsx`, `feedback/notification-bridge.tsx`, `office/session-screen.tsx`, `replay/history-screen.tsx` e os testes `history.test.tsx`, `agent-panel.states.test.tsx`, `notification-bridge.test.tsx`.
