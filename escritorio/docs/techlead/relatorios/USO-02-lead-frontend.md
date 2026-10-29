# USO-02 — avisos "precisa de você" (lead-frontend)

Escopo: `apps/web/**`. Feito pelo lead (CORRECAO, sem subs). Sem build, conforme pedido.

## O que mudou

1. **Aviso some com a pendência.** `notification-bridge.tsx` assina `onInteractionResolved` (resposta, negação, expiração, aborto e sessão encerrada). Ao chegar, consulta `listPendingInteractions({sessionId})`. Se a sessão não tem mais pedido, o aviso dela sai (`dismissById`). Se ainda há pedido, ou se a consulta falha, o aviso fica. Avisos de outro tipo (erro, onda entregue, bloqueio) não saem por isso.
2. **Agrupamento.** Os avisos de pedido (permissão, pergunta, plano) de uma mesma sessão usam o mesmo id (`needs-you:<sessão>`): o mais novo substitui o anterior. Outros avisos agrupam por `kind:subkind:sessão`. Sessões diferentes têm avisos diferentes.
3. **Sem cobrir botões.** `toast.tsx` ganhou `ToastDock`, montado no `AppShell` entre as faixas globais e a tela. A região entra no layout e empurra a tela para baixo, em vez de flutuar sobre ela. Os cartões ficam lado a lado (quebram de linha), com a mesma região "Notificações do app" e as mesmas live regions (`polite` e `assertive`), e os botões Abrir e Dispensar seguem acessíveis por teclado. Sem dock (testes, telas isoladas) o comportamento antigo (fixo no canto) continua. Sem aviso, a região não ocupa altura.
4. **"(sem projeto)" vira o nome da pasta.** Novo `lib/hosted-folders.ts` guarda, só em memória, o nome da pasta (nunca o caminho) por `hostedSessionId`, preenchido em `new-project-screen.tsx` quando `createHostedSession` responde. Se o título do aviso é `(sem projeto)`, o bridge descobre o `hostedSessionId` por `getHostedSessionInfo` e espera até 1,5 s o nome (o aviso pode chegar antes da resposta da criação). Se não existir, mostra o título original. Um aviso que esperava o nome não aparece se o pedido terminou nesse intervalo.
5. **Cosmético C-03 (rápido).** A regra em palavras corta caminhos longos no MEIO (começo e fim ficam), para o nome do arquivo continuar visível: `session-rule.ts` (`pathPiece`).

## Testes novos e ajustados
- `notification-bridge.test.tsx`: agrupamento por sessão, 5 desfechos que dispensam, pedido restante mantém, falha da consulta mantém, só a sessão certa sai, aviso de erro fica, aviso que esperava o nome não reaparece, nome da pasta (Windows e POSIX, antes e depois da criação), título original sem pasta conhecida, sem consulta quando já há nome.
- `feedback.test.tsx`: dock no layout antes da tela (axe sem violação), fallback flutuante e takeover pelo dock, `dismissById`.
- `session-rule.test.ts`: o caso de caminho longo agora confere o corte no meio.

## Verificação (rodada por mim)
- `pnpm --filter @escritorio/web lint`: OK (0 avisos).
- `pnpm --filter @escritorio/web typecheck`: OK.
- `pnpm --filter @escritorio/web test -- --maxWorkers=4`: 72 arquivos, 1121 passaram, 1 pulado.
- Sem build e sem verificação visual no app (não pedido).

## Fora do escopo ou pendente
- O texto "(sem projeto)" ainda sai do main (`apps/desktop/src/main/notifications/notifier.ts`, QA-232), então a notificação do Windows (janela sem foco) continua com ele. O backend deveria resolver a pasta pelo host. O app web já cobre o toast.
- `tests/e2e/helpers/hosted-script.ts` (`dismissNotices`) e a anotação de bug conhecido em `f4-novo-projeto-hospedado.spec.ts` (passo 8) podem sair ou serem revistos pelo QA: os avisos não cobrem mais o botão. Estão com alterações locais não minhas; não toquei.
- Cosméticos que ficaram: C-01, C-02 (texto vem de `messages.generated.ts`, gerado da doc do lead-design), C-04 a C-09, mais do que "rápido".
- Mudança de layout: um aviso novo empurra a tela uns 100 px para baixo, como as faixas globais já fazem.
