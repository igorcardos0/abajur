# Tarefa O0-IN-01: Fundação do monorepo e casca Electron + Next
Para: lead-infra | De: techlead | Onda: 0 | Tipo: IMPLEMENTACAO

## Contexto
O Escritório é um app desktop para Windows, feito em Electron com o renderer em Next.js. Ele mostra o time de agentes do Claude Code trabalhando num escritório em pixel art isométrica e permite controlá-los.
- Raiz do projeto: `C:\Users\igord\Desktop\AGENTES\escritorio`.
- Plano: `docs/techlead/PLANO.md` (leia §7, §8, §9 e os ADRs 001, 002, 005 e 007 em `docs/techlead/adr/`).

Esta tarefa cria a base sobre a qual todos os outros leads vão trabalhar logo em seguida, em paralelo.

## Objetivo
Entregar um monorepo funcional com a casca Electron + Next.js abrindo uma janela, os scripts de verificação e os pacotes vazios no lugar.

## Entregáveis
- **Git e gerenciador de pacotes:**
  - `git init` com `.gitignore` adequado (node_modules, .next, out, dist, release, *.db, .turbo, coverage, .env*).
  - pnpm workspace (`pnpm-workspace.yaml`) e Turborepo (`turbo.json`).
  - `package.json` na raiz com `packageManager`.
  - pnpm 12 e Node 24 já estão instalados na máquina; confirme as versões.
- **`packages/config`:** `tsconfig` base strict (bases separadas para node e dom), ESLint flat config e Prettier compartilhados.
- **`apps/web`:**
  - Next.js App Router em TypeScript, com `output: 'export'`;
  - Tailwind e shadcn/ui inicializados;
  - uma página placeholder "Escritório" em PT-BR;
  - nenhuma lógica de produto.
- **`apps/desktop`:**
  - Electron com `src/main/index.ts` e `src/preload/index.ts` mínimos;
  - em dev, carrega o `next dev`;
  - em prod, registra o protocolo `app://` que serve o export do `apps/web`;
  - BrowserWindow com `contextIsolation: true`, `sandbox: true` e `nodeIntegration: false`;
  - CSP aplicada;
  - bloqueio de navegação externa e de `window.open`;
  - build do main/preload com uma ferramenta adequada (ex.: tsup ou electron-vite; escolha e justifique);
  - pastas `src/session-host/` e `build/` criadas vazias (com `.gitkeep`).
- **Pacotes vazios:**
  - criar `package.json` + `src/index.ts` vazio + `tsconfig` para `packages/core`, `packages/hooks`, `packages/db` e `packages/office-engine`;
  - **não** criar `packages/contracts`, `packages/design-tokens` nem `packages/brand-assets`. Os donos dessas pastas (lead-backend e lead-design) vão criá-las logo depois de você, e o workspace deve aceitá-las pelo glob `packages/*`.
- **Dependências nativas:** preparar o rebuild de módulos nativos para o Electron, que o better-sqlite3 do lead-dados vai usar na onda 1. Deixe o mecanismo documentado e testado com um módulo nativo trivial, ou só configurado, explicando no relatório.
- **Scripts na raiz:**
  - `pnpm dev`: sobe o Next e o Electron juntos;
  - `pnpm lint`, `pnpm typecheck`, `pnpm test` (Vitest configurado, com pelo menos 1 teste trivial por pacote para o pipeline funcionar) e `pnpm build`;
  - `pnpm verify`: lint + typecheck + test + build, em sequência.
- **Documentação:** `docs/infra/env.md` (variáveis; por enquanto quase vazio) e `docs/infra/runbook.md` (como rodar em dev, verificar e onde ficam as coisas).
- **Commit:** um commit local com a mensagem `chore: fundação do monorepo`, terminando com a linha `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Sem push: não há remoto.

## Critérios de aceite (verificáveis)
- [ ] `pnpm install` e `pnpm verify` terminam verdes (cole a saída resumida no relatório).
- [ ] Rodar o Electron em dev abre uma janela com a página placeholder. Evidência: log do processo e, se possível, screenshot via Playwright for Electron, ou o mínimo que comprove a janela carregando a página.
- [ ] `pnpm build` gera o export estático e o main/preload compilados; o Electron em modo prod carrega via `app://`.
- [ ] Flags de segurança do BrowserWindow conferidas no código.
- [ ] Versões estáveis atuais de Next, React, Electron, Tailwind, Turborepo, TypeScript e Vitest verificadas no npm no momento da instalação (nunca de memória) e listadas no relatório.
- [ ] Commit local feito.

## Escopo de arquivos
- **Pode criar/alterar:**
  - raiz (`package.json`, `pnpm-workspace.yaml`, `turbo.json`, `.gitignore`, `.editorconfig`, `.npmrc`, `vitest.workspace.*`);
  - `packages/config/**`, `apps/web/**`, `apps/desktop/**`;
  - os quatro pacotes vazios listados acima;
  - `docs/infra/**`.
- **Não pode alterar:** `docs/techlead/**` (exceto o seu relatório), `docs/seguranca/**`, `docs/design/**`, `packages/contracts/**`, `packages/design-tokens/**`, `packages/brand-assets/**`.

## Entradas (contratos e referências)
- `docs/techlead/PLANO.md` §7, §8 e §9.
- ADRs 001 e 002.
- PROTOCOLO e PADROES-TECNICOS em `C:/Users/igord/.claude/time-dev/`.

## Restrições
- Só Windows 11 é necessário na v1, mas não use APIs exclusivas de Windows sem necessidade.
- TypeScript strict.
- Código e identificadores em inglês; documentação em PT-BR.
- Não instale nada globalmente: tudo dentro do projeto. Instalar pacotes npm do projeto está autorizado.
- Não mexa em `~/.claude/settings.json`.

## Fora de escopo
- Qualquer lógica de produto: UI real, hooks, banco, SDK.
- Instalador NSIS, que fica para a O4.
- CI na nuvem.

## Entrega
Escreva o relatório completo em `docs/techlead/relatorios/O0-IN-01-lead-infra.md` e retorne o resumo no formato do protocolo (seção 6, Lead → techlead, até 40 linhas).
