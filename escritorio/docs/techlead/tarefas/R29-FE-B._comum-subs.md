# R29-FE-B: regras comuns aos subagentes (lead-frontend #2)

Valem para as três frentes: `R29-FE-B.1` (frontend-ui), `R29-FE-B.2` (frontend-cro-analytics) e `R29-FE-B.3` (frontend-performance-seo).
Monorepo: `C:\Users\igord\Desktop\AGENTES\escritorio` (pnpm + Turborepo, Node 24, Windows 11; shell Git Bash ou PowerShell).

## O produto em 5 linhas
- **Abajur**: app desktop (Electron + Next.js exportado em `apps/web`) que mostra num escritório isométrico os agentes do time do Claude Code trabalhando numa sessão.
- Há sessões **externas** (o usuário abriu o Claude Code por fora, e o Abajur observa pelos hooks e controla por um pipe) e **hospedadas** (o Abajur abre a sessão pelo SDK, com um console de cartões de pergunta e de permissão).
- O catálogo do time está em `packages/contracts/src/agents.ts` (`AGENT_CATALOG`). Agora são **41** agentes:
  - a área `video`: `lead-video`, `video-editor`, `video-finalizador` e `video-motion-designer`;
  - a área `social`: `lead-social` (Lead de Mídia Social), `social-estrategista` (Estrategista de Conteúdo), `social-redator` (Redator de Posts) e `social-designer` (Designer de Posts).
  - Leia o catálogo do arquivo; não fixe o número 41 em código de produção.
- O visitante `main` (`resolveAgent(undefined)`) é a thread principal de uma sessão iniciada no chat do Claude Code sem `/techlead`. Agora se chama **"Claude Códigos"**, uma piada do usuário: um visitante "da firma Claude Códigos".
- O usuário está usando o app hoje e quer **rapidez**. Faça o que está no seu briefing, bem feito, sem enfeite.

## Quem mexe em quê agora (escopos disjuntos)
| Frente | Dono de |
|---|---|
| **R29-FE-B.1** frontend-ui | cartão de perguntas (`components/console/question-card.tsx`, `interaction-model.ts`, `use-interactions.ts`, `permission-card.tsx`), Novo projeto (`components/new-project/**`), `components/untrusted/untrusted-content.tsx`, sons (`components/settings/**`, `lib/sound/**` novo), `lib/fixtures/handlers-hosted.ts`, `hosted-script.ts` e `handlers-settings.ts`, `lib/i18n/texts.r29-ui.ts` |
| **R29-FE-B.2** frontend-cro-analytics | painel do agente (`components/agent-panel/**`), `lib/i18n/texts.personas.ts` |
| **R29-FE-B.3** frontend-performance-seo | `components/session-control/**` (novo), `components/building/**`, `components/confirm/**`, `lib/fixtures/**` (exceto os 3 arquivos da B.1), `components/agent/**`, `components/metrics/**`, `lib/prefs/**`, `components/shell/**`, o gerador de guias (`apps/web/scripts/gen-agent-guides.mjs`, `lib/i18n/agent-guides.generated.ts`, o teste de drift e o script no `apps/web/package.json`), `lib/i18n/texts.r29-sessao.ts` |
| R29-FE-A (outro lead) | `components/office/**`, `lib/engine/**`, `lib/scene/**`, `packages/office-engine|brand-assets|design-tokens` |
| R29-BE (outro lead) | `apps/desktop/**`, `packages/contracts|core|db|hooks` |
| R29-QA | `tests/e2e/**`, `docs/qa/**` |

- Mexa **só** nos arquivos do seu briefing. Um teste existente de outra pasta que quebre por causa da sua mudança pode ser atualizado, se for teste do fluxo que você mudou; diga no relatório.
- Achou algo errado num arquivo que não é seu? **Não conserte.** Escreva no relatório: arquivo, linha e a correção sugerida.
- Os textos de cada frente ficam **só** no arquivo de i18n da frente. O `lib/i18n/app-messages.ts` é do lead e já registra os três arquivos. O teste `app-messages.test.ts` falha se a mesma chave estiver em dois lugares, inclusive em `messages.generated.ts`.
  - Para mudar um texto que está no `messages.generated.ts`, crie uma chave nova no seu arquivo e troque o uso. Não edite o gerado nem o `docs/design/ux/microcopy.md`.

## Peças que o lead já deixou prontas (não mude a forma sem falar no relatório)
- `lib/i18n/app-messages.ts` registra os três arquivos de texto novos (`texts.r29-ui.ts`, `texts.personas.ts` e `texts.r29-sessao.ts`), hoje vazios.
- `lib/prefs/index.ts` ganhou `agentGuideSeen: boolean` (padrão `false`) para a seção "Como usar" do painel (F12, B.2).
- `lib/i18n/agent-guides.generated.ts` é um **marcador** com a forma final: `AgentGuide { purpose, howToAsk, needs, delivers, tip }` e `AGENT_GUIDES: Readonly<Record<string, AgentGuide>>`, vazio.
  - A B.3 escreve o gerador que regrava esse arquivo com a mesma forma.
  - A B.2 lê `AGENT_GUIDES` no painel.

## Contratos em andamento (leia antes de codar)
O R29-BE muda o `packages/contracts` **ao mesmo tempo** que você trabalha. Formato combinado, na seção "Contratos combinados" de `docs/techlead/tarefas/R29-_comum.md`:
1. `createHostedSession.input` ganha os opcionais `projectKind`, `videoFormat` e `videoSource`. O `projectKind` aceita também **`'social'`** ("Mídia social (posts e cronograma)", sem campos extras), pedido do usuário depois do comum;
2. canal novo `resumeSession`: `{ sessionId }` → `{ outcome: 'resumed' } | { outcome: 'not_stopped' }`;
3. `getControlState.output` ganha `sessionStoppedAt: Timestamp | null`;
4. `answerQuestion` não muda: `answers` já aceita texto livre por pergunta.

**Antes de escrever o código que depende disso, confira `packages/contracts/src/ipc.ts`.** Enquanto escrevia este briefing (02:50), nada tinha entrado.
- **Se já entrou:** use direto do contrato. É o caminho preferido.
- **Se não entrou:** use o acessor transitório descrito no seu briefing, marcado `// TODO(contrato R29)`. Ele precisa **compilar e passar nos testes nos dois estados** do contrato, antes e depois da mudança do BE. Confira de novo antes de entregar.

## Estado conhecido do typecheck do web (não é seu)
- `lib/scene/scene-state.ts`: erros de `'video'` e `'social'` até o R29-FE-A terminar.
- `components/agent/area-chip.tsx`, `status-meta.ts` e `components/metrics/area-shape.tsx`: erros das áreas `video` e `social`, que são da frente B.3.
- Os ícones `area-video` e `area-social` ainda não existem no `@escritorio/brand-assets` (R29-FE-A).
- Ao rodar `pnpm --filter @escritorio/web typecheck`, **filtre a saída pelos seus arquivos**. Os seus têm que sair limpos.

## Proibido
- `pnpm build`, `pnpm verify`, `pnpm dist`, `next build` e qualquer coisa que regrave `apps/desktop/dist`, `apps/web/out` ou `apps/desktop/release`.
- `git add`, `commit`, `push`, `stash`, `checkout -- <arquivo>` ou troca de branch. O techlead commita.
- **O Abajur de produção do usuário está ABERTO** (`%LOCALAPPDATA%\Programs\Abajur` e um `claude.exe` hospedado). Nunca feche, abra ou mexa nele. Não rode nada contra o pipe `\\.\pipe\escritorio-ctl-<SID>`.
- Nada em `~/.claude/**`, `%USERPROFILE%\.abajur\**` ou `%LOCALAPPDATA%\Escritorio\**`.
- Nenhuma janela visível: nada de dev server aberto no navegador, de `start <url>` ou de Electron. A prova de tela é o teste de componente com jsdom.
- Dependência nova: não.
- `pnpm install`: só se aparecer o aviso de dependências, e pela trava de `docs/techlead/tarefas/_regras-paralelo.md` §1.

## Como verificar (com folga de CPU: outras frentes rodam testes ao mesmo tempo)
- Testes: `pnpm --filter @escritorio/web exec vitest run <pastas ou arquivos> --maxWorkers=4`. Rode os seus e os vizinhos que a mudança pode afetar, não a suíte inteira: quem roda a suíte inteira é o lead.
- Lint: `pnpm --filter @escritorio/web exec eslint <seus arquivos> --max-warnings 0`.
- Tipos: `pnpm --filter @escritorio/web typecheck` e filtre pelos seus arquivos.
- **Toda correção leva teste que falha antes e passa depois.** Não apague teste existente. Se o comportamento mudou de propósito, atualize o esperado e diga o motivo no relatório.
- Acessibilidade: `seriousViolations` de `@/test/axe` nos componentes novos. Nome acessível pelos papéis do Testing Library: `getByRole(..., { name })`.

## Padrões do código que valem aqui
- Componentes React 19 com `'use client'` onde já é assim. Tailwind só com as classes de token que já existem (veja `components/agent/status-meta.ts` e os componentes vizinhos). Nada de cor solta.
- **Conteúdo de agente ou de ferramenta é não confiável:**
  - renderize só por `UntrustedContent` ou `PlainText` (`components/untrusted/`);
  - nunca vira título, rótulo de botão, `aria-label` ou `title`;
  - nomes estruturais passam por `toSafeLabel`.
- Textos de interface em PT-BR, no tom do app: direto, sem exclamação, sem jargão. A exceção é o tom leve dos personagens (B.2).
- Comentários de código em inglês, como no resto do repositório.

## Entrega
- Relatório completo em `docs/techlead/relatorios/<ID>-<seu-nome>.md` no formato do protocolo (`C:/Users/igord/.claude/time-dev/PROTOCOLO.md` §6, "Subagente → lead"):
  - STATUS;
  - o que foi feito e os arquivos;
  - a verificação, com cada comando e o resultado;
  - os desvios;
  - as pendências, os riscos e os achados em arquivos de outros donos.
- Devolva ao lead um resumo de até 40 linhas no mesmo formato.
