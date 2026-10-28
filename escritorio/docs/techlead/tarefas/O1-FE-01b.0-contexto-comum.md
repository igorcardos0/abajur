# O1-FE-01b.0 — Contexto comum às três frentes de `apps/web`
Para: frontend-ui, frontend-performance-seo, frontend-cro-analytics | De: lead-frontend (instância #2) | Onda: 1

Leia este arquivo inteiro antes do briefing da sua frente. Ele vale para as três.

## 1. O que estamos construindo
O **Escritório** (nome provisório **Abajur**, `docs/design/naming.md`) é um app desktop para Windows (Electron 45 + Next 16 em export estático
servido por `app://`, React 19, Tailwind 4, shadcn/Radix, TypeScript 6 estrito) que mostra e controla o time de agentes do Claude Code
trabalhando num escritório isométrico em pixel art. **Não é um site**: sem SEO, sem CRO, sem analytics, sem rede externa.
Raiz do repositório: `C:\Users\igord\Desktop\AGENTES\escritorio` (Windows; use caminhos absolutos).

Esta tarefa (O1-FE-01b) entrega **todas as telas, com dados de fixture**. Nada de dado real, nada de SDK, nada de Node no renderer.
Na onda 2 (O2-FE-02) o adaptador de fixtures é trocado pelo IPC real; o de fixtures continua existindo para testes.

Leitura obrigatória (curta): `docs/techlead/PLANO.md` §5 (RF), §6 (RNF-04, RNF-10), §7; `docs/design/ux/README.md` (índice, casca, estados
globais, atalhos, conteúdo não confiável); `docs/design/ux/acessibilidade.md`; `docs/design/brand-guide.md` (§3 tom, §6); `packages/design-tokens/README.md`
(como o app consome os tokens); `docs/contratos/ipc.md` e `packages/contracts/src/ipc.ts` (API tipada `EscritorioApi`); `apps/web/SEAMS.md`.
Depois leia só as specs da **sua** frente (o briefing diz quais).

## 2. Estado atual de `apps/web` (já pronto, feito pelo lead)
- Dependências instaladas: `@escritorio/{contracts,core,office-engine,design-tokens,brand-assets}` (workspace), `zod`, `radix-ui`, `lucide-react`,
  e de teste `jsdom`, `@testing-library/{react,dom,user-event,jest-dom}`, `axe-core`. **Ninguém roda `pnpm install/add/remove`.** Se faltar
  dependência, escreva o código sem ela (SVG à mão para gráficos, Markdown próprio) e registre o pedido no relatório.
- Tema: `src/app/globals.css` já importa fontes, tokens, shadcn e Tailwind 4 (só tema escuro; sem classe `.dark`).
  Utilitários Tailwind dos tokens: `bg-surface-base`, `text-fg-secondary`, `border-line-component`, `text-area-qa-text`,
  `rounded-control`, `p-inset-panel`, `text-body`, `compact:` `standard:` `wide:`... (lista em `packages/design-tokens/README.md` "Nomes").
  **Nenhuma cor, tamanho ou espaço hardcoded**; só tokens (`semantic`/`component`). Nunca use primitivas.
- Primitivos shadcn gerados em `src/components/ui/` (button, input, textarea, select, checkbox, radio-group, switch, slider, tabs, dialog, sheet,
  tooltip, popover, dropdown-menu, accordion, table, skeleton, progress, scroll-area, badge, separator). Vêm com cores padrão do shadcn:
  quem é dono da sua frente ajusta o que usar aos tokens (obrigatório: README dos tokens, "Ajustes obrigatórios nos componentes do shadcn").
- i18n: `import { t } from '@/lib/i18n'`. As 793 chaves de `docs/design/ux/microcopy.md` estão tipadas (`MessageKey`). **Todo texto visível sai de `t()`.**
  `{app}` é preenchido sozinho. Plural e número: o próprio `t` faz (ICU pt-BR). Para regenerar: `node apps/web/scripts/build-messages.mjs`.
  Texto que não existe no microcopy: não invente em silêncio; use a chave mais próxima ou registre em `SEAMS.md` ("Pedidos entre frentes").
- Testes: `vitest` + jsdom + Testing Library; `src/test/setup.ts` e `src/test/axe.ts` (`seriousViolations(container)` → `[]`). Testes ficam ao lado do
  código (`*.test.ts(x)`). Cada tela principal tem teste de componente com **todos os estados da UX** e um teste axe sem violações serious/critical.
- Costuras entre as frentes: `apps/web/SEAMS.md` (lista os arquivos-costura, dono e consumidores). **Leia.** Os arquivos-costura que ainda não são do seu
  lado existem como stubs que lançam erro: nos seus testes use `vi.mock('@/lib/ipc')`, `vi.mock('@/lib/scene')` etc. com valores de exemplo.

## 3. Regras de trabalho
1. **Escopo de arquivos**: só os caminhos do seu briefing. Outro caminho de `apps/web`: não toque (registre o pedido em `SEAMS.md`). Fora de `apps/web`: leitura apenas.
   Em especial **não toque** em `packages/**` (contratos, core, engine, tokens, brand-assets), `apps/desktop/**`, `tests/**`, raiz, `docs/design/**`.
2. **Concorrência**: outras frentes editam `apps/web` ao mesmo tempo. Por isso:
   - **não rode** `next build`, `next dev` nem `pnpm typecheck` (escrevem `.next/` e brigam entre si). Verifique com `pnpm --filter @escritorio/web exec tsc --noEmit --incremental false`,
     `pnpm --filter @escritorio/web exec eslint <seus caminhos>` e `pnpm --filter @escritorio/web exec vitest run <seus caminhos>`;
   - erro de tipo em arquivo de outra frente não é seu: não corrija (anote);
   - formate o que você escreveu: `pnpm exec prettier --write <seus arquivos>` na raiz do repositório.
3. **Contratos**: não altere `packages/contracts`. Lacuna de contrato (L-01 a L-20 do design, ou nova): tipo local com comentário `// TODO(contrato): L-NN ...`
   e uma linha em `docs/techlead/pedidos/O1-FE-01b.md` (crie ou acrescente, uma seção com o seu nome; o que, por quê, proposta de schema).
4. **Segurança do renderer** (threat model `docs/seguranca/threat-model.md`, SR-xx do frontend; `docs/design/ux/README.md` §8): conteúdo vindo de agente ou
   ferramenta é **dado**, nunca interface; sem `dangerouslySetInnerHTML`, `eval`, `new Function`, `innerHTML`; nenhum acesso a `window.require`, `process`, Node ou SDK; segredos
   `[REDACTED:tipo]` viram o chip "segredo mascarado"; não guardar conteúdo de evento em `localStorage`/`sessionStorage`/IndexedDB (só preferências de UI).
   CSP do app: ler `apps/desktop/src/main/csp.ts` (sem `unsafe-eval`; nada de CDN, fonte ou imagem remota; `fetch` só para a própria origem).
5. **Qualidade**: `"use client"` só nas folhas que precisam; sem `any`; sem código morto; sem TODO sem dono (`TODO(contrato)`, `TODO(core)`, `TODO(O2)` são os únicos aceitos);
   componentes com variantes em vez de duplicados; acessibilidade WCAG 2.2 AA (foco visível, teclado completo, rótulos, `prefers-reduced-motion`, alvo ≥ `size.target.min`).
6. **Nada de commit/push**, nada fora do projeto, nada em `~/.claude`.
7. **Relatório**: o relatório do formato PROTOCOLO §6 (subagente) é o **texto da sua resposta final** (não escreva arquivo de relatório). Seja concreto: arquivos, comandos
   rodados com o resultado, desvios, pendências. Termine sempre rodando os testes dos seus caminhos e o `tsc`/`eslint` filtrados e cole o resultado.
8. Rotas (export estático, sessão por query): `/`, `/sessao/?id=&aba=`, `/replay/?id=`, `/historico/`, `/metricas/?projeto=`, `/novo-projeto/`, `/configuracoes/?secao=`.
   `useSearchParams` em export estático exige `<Suspense>`; páginas são Server Components finos que montam uma folha cliente.

## 4. Divisão (quem é dono do quê)
| Frente | Sub | Entrega |
|---|---|---|
| **A** | `frontend-ui` | Fundação visual (ajuste dos primitivos aos tokens, componentes próprios), casca (title bar, nav, faixas globais, toasts, atalhos), preferências, Prédio, Histórico, Escritório (HUD, lista acessível, quadro), Replay |
| **B** | `frontend-performance-seo` | Camada de dados (provider, hooks), adaptador de fixtures (inclui sessão hospedada simulada), projeção da cena e relógio, hospedeiro do motor, Métricas, scripts de fixture/exportação |
| **C** (depois de A e B) | `frontend-cro-analytics` | Painel do agente, Console da sessão hospedada, Novo projeto, Configurações, diálogo nativo simulado |
