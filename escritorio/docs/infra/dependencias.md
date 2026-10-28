# Fichas de dependências diretas

**Finalidade:** registrar, para cada dependência externa direta dos workspaces do monorepo Escritório, a versão em uso, a licença, o repositório, os mantenedores, os downloads semanais e a data de publicação da versão em uso. Atende ao requisito SR-147 de `docs/seguranca/threat-model.md` e à política de supply chain de `docs/infra/runbook.md` §8.

**Data da consulta:** 2026-10-27 (fichas originais) e 2026-10-28 (ficha do `@anthropic-ai/claude-agent-sdk` e atualização dos campos "Usado em" na O2-IN-04.1; recoleta de `better-sqlite3` e `drizzle-orm` na O2-IN-05.1, com `npm view` e a API de downloads: versão, licença, mantenedores, data de publicação e downloads continuam os mesmos das fichas).
- Metadados: `npm view <nome>@<versão> version license repository description --json` e `npm view <nome> maintainers time --json` (somente leitura).
- Downloads: `https://api.npmjs.org/downloads/point/last-week/<nome>` (janela de 7 dias, com as datas retornadas pela API).
- Versões: `pnpm-lock.yaml` (seção `importers`, documentos de projeto e de ambiente; arquivo modificado em 2026-10-28 05:37:34 UTC; as 53 versões das fichas existentes conferem com o lockfile) e catálogo de `pnpm-workspace.yaml`.

**Contagem:** 58 fichas. São 57 dependências externas declaradas nas importers do lockfile e o `pnpm`, que aparece no documento de ambiente. Pacotes `@escritorio/*` não entram.

**Como atualizar (SR-147):** toda dependência direta nova precisa de ficha neste arquivo antes do commit. Ao trocar uma versão, atualize a ficha na mesma mudança: versão, licença, data de publicação e downloads. Colete os dados somente com consultas de metadados (`npm view`, API de downloads). Não rode `pnpm install` para isso. O script `verify:supply-chain` confere que todo nome direto do lockfile tem um título de nível 2 com o nome do pacote entre crases neste arquivo.

**Índice:**
- `@anthropic-ai/claude-agent-sdk`
- `@axe-core/playwright`
- `@electron/asar`
- `@electron/fuses`
- `@electron/rebuild`
- `@eslint/js`
- `@fontsource/ibm-plex-sans`
- `@fontsource/jetbrains-mono`
- `@playwright/test`
- `@resvg/resvg-js`
- `@tailwindcss/postcss`
- `@testing-library/dom`
- `@testing-library/jest-dom`
- `@testing-library/react`
- `@testing-library/user-event`
- `@types/better-sqlite3`
- `@types/node`
- `@types/pngjs`
- `@types/react`
- `@types/react-dom`
- `@vitest/coverage-v8`
- `ajv`
- `axe-core`
- `better-sqlite3`
- `class-variance-authority`
- `cn`
- `drizzle-orm`
- `electron`
- `electron-builder`
- `eslint`
- `eslint-config-next`
- `eslint-config-prettier`
- `fast-check`
- `globals`
- `jsdom`
- `lucide-react`
- `next`
- `pixi.js`
- `playwright-core`
- `pngjs`
- `pnpm`
- `prettier`
- `radix-ui`
- `react`
- `react-dom`
- `recheck`
- `shadcn`
- `style-dictionary`
- `svgo`
- `tailwindcss`
- `tsdown`
- `turbo`
- `tw-animate-css`
- `typescript`
- `typescript-eslint`
- `vite`
- `vitest`
- `zod`

---

## `@anthropic-ai/claude-agent-sdk`

- **O que é:** SDK da Anthropic para construir agentes com as capacidades do Claude Code (sessões, ferramentas, permissões, stream de mensagens).
- **Por que existe:** Host das sessões do Claude Code do app (O2-BE-03a): `apps/desktop/src/session-host/worker/entry.ts` importa `query`, e `options.ts` resolve o executável embutido (`@anthropic-ai/claude-agent-sdk-win32-x64/claude.exe`, dependência opcional do SDK). Fica **externo** ao bundle (`dist/session-host/index.mjs`) e entra em `dependencies` do desktop para o empacotador levá-lo junto com o executável (decisão no runbook §12.2).
- **Usado em:** `apps/desktop/package.json` (dependencies)
- **Versão:** `0.3.310` (resolvida no pnpm-lock.yaml; versão fixada no package.json (sem catálogo))
- **Licença:** Proprietária da Anthropic (campo `license` do npm: "SEE LICENSE IN README.md"; `LICENSE.md` do pacote: © Anthropic PBC, todos os direitos reservados, uso sujeito aos termos legais da Anthropic). Não é licença de código aberto: revisar com o jurídico antes de distribuir o instalador (pendência da O4).
- **Repositório:** https://github.com/anthropics/claude-agent-sdk-typescript
- **Mantenedores:** 15 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 11.055.827 (janela 2026-10-20 a 2026-10-26; consulta em 2026-10-28)
- **Data da versão em uso:** 2026-10-23
- **Scripts de instalação permitidos:** nenhum script de instalação aprovado (o pacote não declara scripts; o executável do Claude Code vem como dependência opcional por plataforma, `@anthropic-ai/claude-agent-sdk-<so>-<arch>` 0.3.310, sem scripts de instalação)
- **Redistribuição no instalador (O4-IN-02):** o instalador do Windows **redistribui** este pacote. Licença **proprietária** da Anthropic — o campo `license` do npm é `"SEE LICENSE IN README.md"` e o `LICENSE.md` do pacote diz © Anthropic PBC, todos os direitos reservados, com o uso sujeito aos termos legais da Anthropic (<https://www.anthropic.com/legal/commercial-terms> e os termos do Claude Code; link citado no próprio `LICENSE.md`). **O que vai no instalador:** o pacote `@anthropic-ai/claude-agent-sdk` e o executável `claude.exe` do pacote de plataforma `@anthropic-ai/claude-agent-sdk-win32-x64`, ambos em `resources\app.asar.unpacked\node_modules\@anthropic-ai\` (fora do asar porque o `.exe` não executa de dentro dele). O texto do `LICENSE.md` do SDK e o link dos termos entram no `THIRD-PARTY-NOTICES.txt` que é copiado para `resources\THIRD-PARTY-NOTICES.txt` (gerado por `node scripts/third-party-notices.ts`; o empacotador recusa o arquivo se estiver desatualizado). **Ressalva:** o uso é pessoal, nesta máquina, conforme os termos da Anthropic; isto não é conselho jurídico — a revisão da redistribuição com o jurídico fica a cargo do usuário/techlead (pendência registrada na O4).

## `@axe-core/playwright`

- **O que é:** Integração do axe-core, motor de verificação de acessibilidade, com o Playwright.
- **Por que existe:** Usado em tests/e2e/helpers/a11y.ts nos testes E2E de acessibilidade. Declarado em tests/e2e (devDependencies).
- **Usado em:** `tests/e2e/package.json` (devDependencies)
- **Versão:** `4.14.0` (resolvida no pnpm-lock.yaml; versão fixada no package.json (sem catálogo))
- **Licença:** MPL-2.0
- **Repositório:** https://github.com/dequelabs/axe-core-npm
- **Mantenedores:** 5 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 14.061.624 (janela 2026-10-20 a 2026-10-26; consulta em 2026-10-27)
- **Data da versão em uso:** 2026-10-15
- **Scripts de instalação permitidos:** nenhum script de instalação aprovado

## `@electron/rebuild`

- **O que é:** Ferramenta do Electron que recompila módulos nativos do Node contra a versão do Electron instalada.
- **Por que existe:** Usado em apps/desktop/scripts/rebuild-native.ts para recompilar o better-sqlite3 para o runtime do Electron. Caminho de exceção descrito no runbook §11.6.
- **Usado em:** `apps/desktop/package.json` (devDependencies)
- **Versão:** `4.2.1` (resolvida no pnpm-lock.yaml; catálogo do pnpm-workspace.yaml)
- **Licença:** MIT
- **Repositório:** https://github.com/electron/rebuild
- **Mantenedores:** 1 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 6.120.666 (janela 2026-10-20 a 2026-10-26; consulta em 2026-10-27)
- **Data da versão em uso:** 2026-10-06
- **Scripts de instalação permitidos:** nenhum script de instalação aprovado

## `@eslint/js`

- **O que é:** Implementação da linguagem JavaScript do ESLint, com o conjunto de regras-base.
- **Por que existe:** Importado por packages/config/eslint/index.mjs, a configuração de lint compartilhada do monorepo. Declarado em packages/config (dependencies).
- **Usado em:** `packages/config/package.json` (dependencies)
- **Versão:** `9.39.5` (resolvida no pnpm-lock.yaml; catálogo do pnpm-workspace.yaml)
- **Licença:** MIT
- **Repositório:** https://github.com/eslint/eslint
- **Mantenedores:** 2 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 119.030.130 (janela 2026-10-20 a 2026-10-26; consulta em 2026-10-27)
- **Data da versão em uso:** 2026-07-10
- **Scripts de instalação permitidos:** nenhum script de instalação aprovado

## `@fontsource/ibm-plex-sans`

- **O que é:** Fonte IBM Plex Sans empacotada para hospedagem própria (self-host) via npm.
- **Por que existe:** Usada por packages/brand-assets/scripts/build-fonts.ts para gerar os arquivos de fonte da marca. Declarada em packages/brand-assets (devDependencies).
- **Usado em:** `packages/brand-assets/package.json` (devDependencies)
- **Versão:** `5.3.0` (resolvida no pnpm-lock.yaml; versão fixada no package.json (sem catálogo))
- **Licença:** OFL-1.1
- **Repositório:** https://github.com/fontsource/font-files
- **Mantenedores:** 2 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 1.236.195 (janela 2026-10-20 a 2026-10-26; consulta em 2026-10-27)
- **Data da versão em uso:** 2026-07-19
- **Scripts de instalação permitidos:** nenhum script de instalação aprovado

## `@fontsource/jetbrains-mono`

- **O que é:** Fonte JetBrains Mono empacotada para hospedagem própria (self-host) via npm.
- **Por que existe:** Usada por packages/brand-assets/scripts/build-fonts.ts para gerar os arquivos de fonte da marca. Declarada em packages/brand-assets (devDependencies).
- **Usado em:** `packages/brand-assets/package.json` (devDependencies)
- **Versão:** `5.3.0` (resolvida no pnpm-lock.yaml; versão fixada no package.json (sem catálogo))
- **Licença:** OFL-1.1
- **Repositório:** https://github.com/fontsource/font-files
- **Mantenedores:** 2 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 2.026.149 (janela 2026-10-20 a 2026-10-26; consulta em 2026-10-27)
- **Data da versão em uso:** 2026-07-19
- **Scripts de instalação permitidos:** nenhum script de instalação aprovado

## `@playwright/test`

- **O que é:** Framework de testes de ponta a ponta da Microsoft, baseado no Playwright, com runner próprio.
- **Por que existe:** Usado em tests/e2e (helpers, fixtures e playwright.config.ts), inclusive _electron para lançar o app desktop nos testes E2E. Declarado em tests/e2e (devDependencies).
- **Usado em:** `tests/e2e/package.json` (devDependencies)
- **Versão:** `1.64.1` (resolvida no pnpm-lock.yaml; versão fixada no package.json (sem catálogo))
- **Licença:** Apache-2.0
- **Repositório:** https://github.com/microsoft/playwright
- **Mantenedores:** 5 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 69.157.992 (janela 2026-10-20 a 2026-10-26; consulta em 2026-10-27)
- **Data da versão em uso:** 2026-10-14
- **Scripts de instalação permitidos:** nenhum script de instalação aprovado

## `@resvg/resvg-js`

- **O que é:** Renderizador de SVG de alto desempenho, baseado no resvg (Rust) com binding napi-rs.
- **Por que existe:** Usado em packages/brand-assets (build-fonts.ts, build-icons.ts, render-previews.ts) para converter SVG em PNG e ícones, e nos testes de brand-assets.
- **Usado em:** `packages/brand-assets/package.json` (devDependencies)
- **Versão:** `2.6.2` (resolvida no pnpm-lock.yaml; versão fixada no package.json (sem catálogo))
- **Licença:** MPL-2.0
- **Repositório:** https://github.com/yisibl/resvg-js
- **Mantenedores:** 2 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 3.987.581 (janela 2026-10-20 a 2026-10-26; consulta em 2026-10-27)
- **Data da versão em uso:** 2024-03-26
- **Scripts de instalação permitidos:** nenhum script de instalação aprovado

## `@tailwindcss/postcss`

- **O que é:** Plugin PostCSS do Tailwind CSS v4.
- **Por que existe:** Usado em apps/web/postcss.config.mjs, no pipeline de CSS do Next.js. Declarado em apps/web (devDependencies).
- **Usado em:** `apps/web/package.json` (devDependencies)
- **Versão:** `4.3.3` (resolvida no pnpm-lock.yaml; catálogo do pnpm-workspace.yaml)
- **Licença:** MIT
- **Repositório:** https://github.com/tailwindlabs/tailwindcss
- **Mantenedores:** 3 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 39.565.085 (janela 2026-10-20 a 2026-10-26; consulta em 2026-10-27)
- **Data da versão em uso:** 2026-07-16
- **Scripts de instalação permitidos:** nenhum script de instalação aprovado

## `@testing-library/dom`

- **O que é:** Utilitários de teste de DOM da Testing Library, com boas práticas de teste.
- **Por que existe:** Base das consultas de DOM dos testes de apps/web, usada com o @testing-library/react. Declarado em apps/web (devDependencies). Sem import direto no código-fonte no momento da consulta.
- **Usado em:** `apps/web/package.json` (devDependencies)
- **Versão:** `10.4.2` (resolvida no pnpm-lock.yaml; catálogo do pnpm-workspace.yaml)
- **Licença:** MIT
- **Repositório:** https://github.com/testing-library/dom-testing-library
- **Mantenedores:** 18 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 74.316.013 (janela 2026-10-20 a 2026-10-26; consulta em 2026-10-27)
- **Data da versão em uso:** 2026-09-13
- **Scripts de instalação permitidos:** nenhum script de instalação aprovado

## `@testing-library/jest-dom`

- **O que é:** Matchers de DOM para asserções em testes (por exemplo, estado de elementos).
- **Por que existe:** Importado por apps/web/src/test/setup.ts (`@testing-library/jest-dom/vitest`). Declarado em apps/web (devDependencies).
- **Usado em:** `apps/web/package.json` (devDependencies)
- **Versão:** `7.0.1` (resolvida no pnpm-lock.yaml; catálogo do pnpm-workspace.yaml)
- **Licença:** MIT
- **Repositório:** https://github.com/testing-library/jest-dom
- **Mantenedores:** 18 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 62.419.109 (janela 2026-10-20 a 2026-10-26; consulta em 2026-10-27)
- **Data da versão em uso:** 2026-08-09
- **Scripts de instalação permitidos:** nenhum script de instalação aprovado

## `@testing-library/react`

- **O que é:** Utilitários de teste da Testing Library para componentes React.
- **Por que existe:** Importado em apps/web/src/test/harness.test.tsx e apps/web/src/test/setup.ts. Declarado em apps/web (devDependencies).
- **Usado em:** `apps/web/package.json` (devDependencies)
- **Versão:** `16.3.3` (resolvida no pnpm-lock.yaml; catálogo do pnpm-workspace.yaml)
- **Licença:** MIT
- **Repositório:** https://github.com/testing-library/react-testing-library
- **Mantenedores:** 18 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 60.415.911 (janela 2026-10-20 a 2026-10-26; consulta em 2026-10-27)
- **Data da versão em uso:** 2026-08-27
- **Scripts de instalação permitidos:** nenhum script de instalação aprovado

## `@testing-library/user-event`

- **O que é:** Dispara eventos de interação do usuário (digitar, clicar) como um usuário real faria.
- **Por que existe:** Declarado em apps/web (devDependencies) para simular interações nos testes. Sem import no código-fonte no momento da consulta.
- **Usado em:** `apps/web/package.json` (devDependencies)
- **Versão:** `14.6.8` (resolvida no pnpm-lock.yaml; catálogo do pnpm-workspace.yaml)
- **Licença:** MIT
- **Repositório:** https://github.com/testing-library/user-event
- **Mantenedores:** 18 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 53.505.162 (janela 2026-10-20 a 2026-10-26; consulta em 2026-10-27)
- **Data da versão em uso:** 2026-10-13
- **Scripts de instalação permitidos:** nenhum script de instalação aprovado

## `@types/better-sqlite3`

- **O que é:** Definições de tipos TypeScript para o better-sqlite3.
- **Por que existe:** Tipagem do uso do better-sqlite3 em packages/db. Declarado em packages/db (devDependencies). Não há código de runtime.
- **Usado em:** `packages/db/package.json` (devDependencies)
- **Versão:** `9.6.0` (resolvida no pnpm-lock.yaml; catálogo do pnpm-workspace.yaml)
- **Licença:** MIT
- **Repositório:** https://github.com/DefinitelyTyped/DefinitelyTyped
- **Mantenedores:** 1 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 4.611.013 (janela 2026-10-20 a 2026-10-26; consulta em 2026-10-27)
- **Data da versão em uso:** 2026-08-01
- **Scripts de instalação permitidos:** nenhum script de instalação aprovado

## `@types/node`

- **O que é:** Definições de tipos TypeScript para a API do Node.js.
- **Por que existe:** Tipos do runtime Node 24 usados por todos os workspaces. Não há import direto no código; é consumido pelo TypeScript. Declarado em todos os workspaces (devDependencies).
- **Usado em:** `package.json` (devDependencies); `apps/desktop/package.json` (devDependencies); `apps/web/package.json` (devDependencies); `packages/brand-assets/package.json` (devDependencies); `packages/contracts/package.json` (devDependencies); `packages/core/package.json` (devDependencies); `packages/db/package.json` (devDependencies); `packages/design-tokens/package.json` (devDependencies); `packages/hooks/package.json` (devDependencies); `packages/office-engine/package.json` (devDependencies); `tests/e2e/package.json` (devDependencies); `tests/perf/package.json` (devDependencies)
- **Versão:** `24.19.2` (resolvida no pnpm-lock.yaml; catálogo do pnpm-workspace.yaml)
- **Licença:** MIT
- **Repositório:** https://github.com/DefinitelyTyped/DefinitelyTyped
- **Mantenedores:** 1 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 404.009.479 (janela 2026-10-20 a 2026-10-26; consulta em 2026-10-27)
- **Data da versão em uso:** 2026-10-09
- **Scripts de instalação permitidos:** nenhum script de instalação aprovado

## `@types/pngjs`

- **O que é:** Definições de tipos TypeScript para o pngjs.
- **Por que existe:** Tipagem do uso do pngjs em packages/brand-assets. Declarado em packages/brand-assets (devDependencies).
- **Usado em:** `packages/brand-assets/package.json` (devDependencies); `packages/office-engine/package.json` (devDependencies)
- **Versão:** `6.0.5` (resolvida no pnpm-lock.yaml; versão fixada no package.json (sem catálogo))
- **Licença:** MIT
- **Repositório:** https://github.com/DefinitelyTyped/DefinitelyTyped
- **Mantenedores:** 1 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 4.259.342 (janela 2026-10-20 a 2026-10-26; consulta em 2026-10-27)
- **Data da versão em uso:** 2024-05-02
- **Scripts de instalação permitidos:** nenhum script de instalação aprovado

## `@types/react`

- **O que é:** Definições de tipos TypeScript para o React.
- **Por que existe:** Tipagem dos componentes React de apps/web (TSX). Declarado em apps/web (devDependencies).
- **Usado em:** `apps/web/package.json` (devDependencies)
- **Versão:** `19.3.0` (resolvida no pnpm-lock.yaml; catálogo do pnpm-workspace.yaml)
- **Licença:** MIT
- **Repositório:** https://github.com/DefinitelyTyped/DefinitelyTyped
- **Mantenedores:** 1 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 149.013.762 (janela 2026-10-20 a 2026-10-26; consulta em 2026-10-27)
- **Data da versão em uso:** 2026-09-09
- **Scripts de instalação permitidos:** nenhum script de instalação aprovado

## `@types/react-dom`

- **O que é:** Definições de tipos TypeScript para o react-dom.
- **Por que existe:** Tipagem da renderização no DOM em apps/web. Declarado em apps/web (devDependencies).
- **Usado em:** `apps/web/package.json` (devDependencies)
- **Versão:** `19.3.0` (resolvida no pnpm-lock.yaml; catálogo do pnpm-workspace.yaml)
- **Licença:** MIT
- **Repositório:** https://github.com/DefinitelyTyped/DefinitelyTyped
- **Mantenedores:** 1 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 127.180.405 (janela 2026-10-20 a 2026-10-26; consulta em 2026-10-27)
- **Data da versão em uso:** 2026-09-09
- **Scripts de instalação permitidos:** nenhum script de instalação aprovado

## `@vitest/coverage-v8`

- **O que é:** Provedor de cobertura de código V8 para o Vitest.
- **Por que existe:** Declarado em packages/core (devDependencies) para medir a cobertura dos testes unitários. Sem import no código-fonte no momento da consulta. O lead-qa audita a cobertura (PROTOCOLO §12).
- **Usado em:** `packages/core/package.json` (devDependencies)
- **Versão:** `5.0.5` (resolvida no pnpm-lock.yaml; versão fixada no package.json (sem catálogo))
- **Licença:** MIT
- **Repositório:** https://github.com/vitest-dev/vitest
- **Mantenedores:** 5 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 38.973.297 (janela 2026-10-20 a 2026-10-26; consulta em 2026-10-27)
- **Data da versão em uso:** 2026-10-15
- **Scripts de instalação permitidos:** nenhum script de instalação aprovado

## `ajv`

- **O que é:** Validador de JSON Schema.
- **Por que existe:** Usado em packages/brand-assets (eslint.config.mjs e scripts/lib/pixel-validate.ts, via ajv/dist/2020.js) e em packages/design-tokens (scripts/lib/baloes-schema.ts). Declarado em brand-assets e design-tokens.
- **Usado em:** `packages/brand-assets/package.json` (devDependencies); `packages/design-tokens/package.json` (devDependencies)
- **Versão:** `8.20.0` (resolvida no pnpm-lock.yaml; versão fixada no package.json (sem catálogo))
- **Licença:** MIT
- **Repositório:** https://github.com/ajv-validator/ajv
- **Mantenedores:** 2 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 340.732.501 (janela 2026-10-20 a 2026-10-26; consulta em 2026-10-27)
- **Data da versão em uso:** 2026-04-24
- **Scripts de instalação permitidos:** nenhum script de instalação aprovado

## `axe-core`

- **O que é:** Motor de verificação de acessibilidade para testes automatizados de interface web.
- **Por que existe:** Importado por apps/web/src/test/axe.ts para checagens de acessibilidade nos testes. Declarado em apps/web (devDependencies).
- **Usado em:** `apps/web/package.json` (devDependencies)
- **Versão:** `4.14.0` (resolvida no pnpm-lock.yaml; catálogo do pnpm-workspace.yaml)
- **Licença:** MPL-2.0
- **Repositório:** https://github.com/dequelabs/axe-core
- **Mantenedores:** 4 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 71.917.335 (janela 2026-10-20 a 2026-10-26; consulta em 2026-10-27)
- **Data da versão em uso:** 2026-10-05
- **Scripts de instalação permitidos:** nenhum script de instalação aprovado

## `better-sqlite3`

- **O que é:** Biblioteca SQLite rápida e simples para Node.js. Módulo nativo.
- **Por que existe:** Driver SQLite de packages/db (dependencies, via catálogo) e dependência de runtime do desktop (fica externo ao bundle e o empacotador o leva, com `asarUnpack` do `.node`). É módulo nativo Node-API: listado em NATIVE_MODULES de apps/desktop/tsdown.config.ts; o mesmo binário carrega no Node e no Electron (apps/desktop/scripts/rebuild-native.ts prova isso e abre o banco real dentro do Electron, inclusive de dentro de um `worker_thread`, que é como o ingestor o usa). Entrou em `apps/desktop` na O2-BE-03c (ingestor).
- **Usado em:** `apps/desktop/package.json` (dependencies); `packages/db/package.json` (dependencies)
- **Versão:** `13.0.3` (resolvida no pnpm-lock.yaml; catálogo do pnpm-workspace.yaml)
- **Licença:** MIT
- **Repositório:** https://github.com/WiseLibs/better-sqlite3
- **Mantenedores:** 1 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 10.240.587 (janela 2026-10-20 a 2026-10-26; consulta em 2026-10-27)
- **Data da versão em uso:** 2026-08-05
- **Scripts de instalação permitidos:** nenhum script de instalação aprovado

## `class-variance-authority`

- **O que é:** Biblioteca para criar variantes de componentes com classes CSS (CVA).
- **Por que existe:** Usada em apps/web/src/components/ui/button.tsx para as variantes do botão. Declarada em apps/web (dependencies).
- **Usado em:** `apps/web/package.json` (dependencies)
- **Versão:** `0.7.1` (resolvida no pnpm-lock.yaml; catálogo do pnpm-workspace.yaml)
- **Licença:** Apache-2.0
- **Repositório:** https://github.com/joe-bell/cva
- **Mantenedores:** 1 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 53.924.875 (janela 2026-10-20 a 2026-10-26; consulta em 2026-10-27)
- **Data da versão em uso:** 2024-11-26
- **Scripts de instalação permitidos:** nenhum script de instalação aprovado

## `cn`

- **O que é:** Mesclagem de nomes de classes para Tailwind, substituto de clsx + tailwind-merge.
- **Por que existe:** Usada em apps/web/src/lib/utils.ts (e testada em utils.test.ts) e em components/ui/button.tsx. Declarada em apps/web (dependencies).
- **Usado em:** `apps/web/package.json` (dependencies)
- **Versão:** `0.5.0` (resolvida no pnpm-lock.yaml; catálogo do pnpm-workspace.yaml)
- **Licença:** MIT
- **Repositório:** https://github.com/shadcn-ui/cn
- **Mantenedores:** 1 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 11.225.855 (janela 2026-10-20 a 2026-10-26; consulta em 2026-10-27)
- **Data da versão em uso:** 2026-10-16
- **Scripts de instalação permitidos:** nenhum script de instalação aprovado

## `drizzle-orm`

- **O que é:** ORM em TypeScript para bancos SQL (Drizzle).
- **Por que existe:** Declarado em packages/db (dependencies, via catálogo) como camada de acesso a dados. Desde a O2-BE-03c o `@escritorio/db` roda no app (ingestor): o `drizzle-orm` é JavaScript puro e é **embutido** nos bundles do desktop (`dist/main/chunks/protocol.mjs`), por estar em `BUNDLED_PACKAGES` de apps/desktop/tsdown.config.ts; `scripts/check-bundles.ts` prova que nenhum bundle o importa em tempo de execução.
- **Usado em:** `packages/db/package.json` (dependencies); embutido em `apps/desktop` via `@escritorio/db` (não é `dependencies` do desktop)
- **Versão:** `0.45.4` (resolvida no pnpm-lock.yaml; catálogo do pnpm-workspace.yaml)
- **Licença:** Apache-2.0
- **Repositório:** https://github.com/drizzle-team/drizzle-orm
- **Mantenedores:** 4 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 27.857.242 (janela 2026-10-20 a 2026-10-26; consulta em 2026-10-27)
- **Data da versão em uso:** 2026-10-08
- **Scripts de instalação permitidos:** nenhum script de instalação aprovado

## `electron`

- **O que é:** Framework para apps desktop multiplataforma com JavaScript, HTML e CSS.
- **Por que existe:** Runtime do app desktop: apps/desktop (scripts/dev.ts, scripts/lib/electron.ts, src/main, src/preload). Também declarado em tests/e2e e tests/perf. Versão 45.0.0 (runbook §9).
- **Usado em:** `apps/desktop/package.json` (devDependencies); `packages/office-engine/package.json` (devDependencies); `tests/e2e/package.json` (devDependencies); `tests/perf/package.json` (devDependencies)
- **Versão:** `45.0.0` (resolvida no pnpm-lock.yaml; catálogo do pnpm-workspace.yaml)
- **Licença:** MIT
- **Repositório:** https://github.com/electron/electron
- **Mantenedores:** 2 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 7.636.299 (janela 2026-10-20 a 2026-10-26; consulta em 2026-10-27)
- **Data da versão em uso:** 2026-10-21
- **Scripts de instalação permitidos:** nenhum script de instalação aprovado

## `eslint`

- **O que é:** Verificador de padrões de código JavaScript e TypeScript baseado em AST.
- **Por que existe:** Lint de todos os workspaces, com configurações em packages/config/eslint e em eslint.config.mjs de apps/desktop, packages/brand-assets, tests/e2e e tests/perf. Versão 9.39.5 fixada por compatibilidade com eslint-config-next (runbook §9). Também é peer de packages/config.
- **Usado em:** `apps/desktop/package.json` (devDependencies); `apps/web/package.json` (devDependencies); `packages/brand-assets/package.json` (devDependencies); `packages/config/package.json` (devDependencies); `packages/contracts/package.json` (devDependencies); `packages/core/package.json` (devDependencies); `packages/db/package.json` (devDependencies); `packages/design-tokens/package.json` (devDependencies); `packages/hooks/package.json` (devDependencies); `packages/office-engine/package.json` (devDependencies); `tests/e2e/package.json` (devDependencies); `tests/perf/package.json` (devDependencies); `packages/config/package.json` (peerDependencies: `^9.39.0`)
- **Versão:** `9.39.5` (resolvida no pnpm-lock.yaml; catálogo do pnpm-workspace.yaml)
- **Licença:** MIT
- **Repositório:** https://github.com/eslint/eslint
- **Mantenedores:** 2 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 135.596.137 (janela 2026-10-20 a 2026-10-26; consulta em 2026-10-27)
- **Data da versão em uso:** 2026-07-10
- **Scripts de instalação permitidos:** nenhum script de instalação aprovado

## `eslint-config-next`

- **O que é:** Configuração do ESLint usada pelo Next.js.
- **Por que existe:** Importado por packages/config/eslint/index.mjs (regras core-web-vitals e typescript). Declarado em packages/config (dependencies).
- **Usado em:** `packages/config/package.json` (dependencies)
- **Versão:** `16.4.3` (resolvida no pnpm-lock.yaml; catálogo do pnpm-workspace.yaml)
- **Licença:** MIT
- **Repositório:** https://github.com/vercel/next.js
- **Mantenedores:** 3 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 33.484.735 (janela 2026-10-20 a 2026-10-26; consulta em 2026-10-27)
- **Data da versão em uso:** 2026-10-23
- **Scripts de instalação permitidos:** nenhum script de instalação aprovado

## `eslint-config-prettier`

- **O que é:** Desativa as regras do ESLint que conflitam com o Prettier.
- **Por que existe:** Importado por packages/config/eslint/index.mjs (entrada flat/prettier). Declarado em packages/config (dependencies).
- **Usado em:** `packages/config/package.json` (dependencies)
- **Versão:** `10.1.8` (resolvida no pnpm-lock.yaml; catálogo do pnpm-workspace.yaml)
- **Licença:** MIT
- **Repositório:** https://github.com/prettier/eslint-config-prettier
- **Mantenedores:** 3 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 46.210.302 (janela 2026-10-20 a 2026-10-26; consulta em 2026-10-27)
- **Data da versão em uso:** 2025-07-18
- **Scripts de instalação permitidos:** nenhum script de instalação aprovado

## `fast-check`

- **O que é:** Framework de testes baseados em propriedades para JavaScript, no estilo QuickCheck.
- **Por que existe:** Declarado em packages/core (devDependencies) para testes de propriedade. Sem import no código-fonte no momento da consulta.
- **Usado em:** `apps/desktop/package.json` (devDependencies); `packages/core/package.json` (devDependencies); `packages/hooks/package.json` (devDependencies)
- **Versão:** `4.10.2` (resolvida no pnpm-lock.yaml; catálogo do pnpm-workspace.yaml)
- **Licença:** MIT
- **Repositório:** https://github.com/dubzzz/fast-check
- **Mantenedores:** 1 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 48.123.156 (janela 2026-10-20 a 2026-10-26; consulta em 2026-10-27)
- **Data da versão em uso:** 2026-09-19
- **Scripts de instalação permitidos:** nenhum script de instalação aprovado

## `globals`

- **O que é:** Listas de identificadores globais de diferentes ambientes JavaScript.
- **Por que existe:** Importado por packages/config/eslint/index.mjs para definir os globais do lint. Declarado em packages/config (dependencies).
- **Usado em:** `packages/config/package.json` (dependencies)
- **Versão:** `17.13.0` (resolvida no pnpm-lock.yaml; catálogo do pnpm-workspace.yaml)
- **Licença:** MIT
- **Repositório:** https://github.com/sindresorhus/globals
- **Mantenedores:** 4 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 214.899.977 (janela 2026-10-20 a 2026-10-26; consulta em 2026-10-27)
- **Data da versão em uso:** 2026-10-01
- **Scripts de instalação permitidos:** nenhum script de instalação aprovado

## `jsdom`

- **O que é:** Implementação em JavaScript de muitos padrões web (DOM e navegador) para rodar em Node.
- **Por que existe:** Ambiente de testes de apps/web: apps/web/vitest.config.ts define environment 'jsdom'. Declarado em apps/web (devDependencies). Sem import direto no código-fonte.
- **Usado em:** `apps/web/package.json` (devDependencies)
- **Versão:** `30.1.3` (resolvida no pnpm-lock.yaml; catálogo do pnpm-workspace.yaml)
- **Licença:** MIT
- **Repositório:** https://github.com/jsdom/jsdom
- **Mantenedores:** 6 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 99.748.201 (janela 2026-10-20 a 2026-10-26; consulta em 2026-10-27)
- **Data da versão em uso:** 2026-10-15
- **Scripts de instalação permitidos:** nenhum script de instalação aprovado

## `lucide-react`

- **O que é:** Biblioteca de ícones Lucide para aplicações React.
- **Por que existe:** Declarada em apps/web (dependencies) para os ícones da interface. Sem import em apps/web/src no momento da consulta.
- **Usado em:** `apps/web/package.json` (dependencies)
- **Versão:** `1.61.0` (resolvida no pnpm-lock.yaml; catálogo do pnpm-workspace.yaml)
- **Licença:** ISC
- **Repositório:** https://github.com/lucide-icons/lucide
- **Mantenedores:** 1 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 89.923.003 (janela 2026-10-20 a 2026-10-26; consulta em 2026-10-27)
- **Data da versão em uso:** 2026-10-21
- **Scripts de instalação permitidos:** nenhum script de instalação aprovado

## `next`

- **O que é:** Framework React (Next.js) para aplicações web.
- **Por que existe:** Base de apps/web: importado em next.config.ts e src/app/layout.tsx. Declarado em apps/web (dependencies).
- **Usado em:** `apps/web/package.json` (dependencies)
- **Versão:** `16.4.3` (resolvida no pnpm-lock.yaml; catálogo do pnpm-workspace.yaml)
- **Licença:** MIT
- **Repositório:** https://github.com/vercel/next.js
- **Mantenedores:** 4 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 61.775.810 (janela 2026-10-20 a 2026-10-26; consulta em 2026-10-27)
- **Data da versão em uso:** 2026-10-23
- **Scripts de instalação permitidos:** nenhum script de instalação aprovado

## `pixi.js`

- **O que é:** Engine de renderização 2D para a web.
- **Por que existe:** Declarado em packages/office-engine (dependencies) com versão exata 8.22.0. Sem import no código-fonte no momento da consulta. Não está em apps/web.
- **Usado em:** `packages/office-engine/package.json` (dependencies)
- **Versão:** `8.22.0` (resolvida no pnpm-lock.yaml; versão fixada no package.json (sem catálogo))
- **Licença:** MIT
- **Repositório:** https://github.com/pixijs/pixijs
- **Mantenedores:** 4 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 1.155.137 (janela 2026-10-20 a 2026-10-26; consulta em 2026-10-27)
- **Data da versão em uso:** 2026-10-01
- **Scripts de instalação permitidos:** nenhum script de instalação aprovado

## `playwright-core`

- **O que é:** API de automação de navegadores, usada sem baixar navegadores.
- **Por que existe:** Usado em apps/desktop/scripts/smoke.ts (smoke test do Electron via _electron, runbook §9) e em tests/perf/scratch/explore1.mjs. Declarado em apps/desktop e tests/perf (devDependencies).
- **Usado em:** `apps/desktop/package.json` (devDependencies); `packages/office-engine/package.json` (devDependencies); `tests/perf/package.json` (devDependencies)
- **Versão:** `1.64.1` (resolvida no pnpm-lock.yaml; catálogo do pnpm-workspace.yaml)
- **Licença:** Apache-2.0
- **Repositório:** https://github.com/microsoft/playwright
- **Mantenedores:** 5 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 114.491.978 (janela 2026-10-20 a 2026-10-26; consulta em 2026-10-27)
- **Data da versão em uso:** 2026-10-14
- **Scripts de instalação permitidos:** nenhum script de instalação aprovado

## `pngjs`

- **O que é:** Codificador e decodificador de PNG em JavaScript puro.
- **Por que existe:** Usado em packages/brand-assets (scripts/lib/pixel.ts, scripts/lib/ico.ts, preview-pixel.ts) para gerar e validar imagens PNG. Declarado em packages/brand-assets (devDependencies).
- **Usado em:** `packages/brand-assets/package.json` (devDependencies); `packages/office-engine/package.json` (devDependencies)
- **Versão:** `7.0.0` (resolvida no pnpm-lock.yaml; versão fixada no package.json (sem catálogo))
- **Licença:** MIT
- **Repositório:** https://github.com/pngjs/pngjs
- **Mantenedores:** 1 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 63.990.793 (janela 2026-10-20 a 2026-10-26; consulta em 2026-10-27)
- **Data da versão em uso:** 2023-02-20
- **Scripts de instalação permitidos:** nenhum script de instalação aprovado

## `pnpm`

- **O que é:** Gerenciador de pacotes rápido e eficiente em espaço em disco.
- **Por que existe:** Gerenciador de pacotes do monorepo. Não é dependência de workspace: entra na ficha porque o documento de ambiente do pnpm-lock.yaml lista o pnpm em importers (packageManagerDependencies).
- **Usado em:** `package.json` (campo `packageManager`: `pnpm@12.11.2`; não é dependência); documento de ambiente do `pnpm-lock.yaml` (`packageManagerDependencies`)
- **Versão:** `12.11.2` (resolvida no pnpm-lock.yaml; documento de ambiente do lockfile (packageManagerDependencies))
- **Licença:** MIT
- **Repositório:** https://github.com/pnpm/pnpm
- **Mantenedores:** 2 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 200.930.037 (janela 2026-10-20 a 2026-10-26; consulta em 2026-10-27)
- **Data da versão em uso:** 2026-10-09
- **Scripts de instalação permitidos:** nenhum script de instalação aprovado

## `prettier`

- **O que é:** Formatador de código opinativo.
- **Por que existe:** Formatação do monorepo (scripts lint e format na raiz). Usado em packages/config/prettier, packages/brand-assets e packages/design-tokens. Também é peer de packages/config.
- **Usado em:** `package.json` (devDependencies); `packages/brand-assets/package.json` (devDependencies); `packages/config/package.json` (devDependencies); `packages/design-tokens/package.json` (devDependencies); `packages/config/package.json` (peerDependencies: `^3.9.0`)
- **Versão:** `3.9.10` (resolvida no pnpm-lock.yaml; catálogo do pnpm-workspace.yaml)
- **Licença:** MIT
- **Repositório:** https://github.com/prettier/prettier
- **Mantenedores:** 11 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 118.805.809 (janela 2026-10-20 a 2026-10-26; consulta em 2026-10-27)
- **Data da versão em uso:** 2026-10-10
- **Scripts de instalação permitidos:** nenhum script de instalação aprovado

## `radix-ui`

- **O que é:** Primitivos de interface acessíveis e sem estilo do Radix UI.
- **Por que existe:** Usado em apps/web/src/components/ui/button.tsx. Declarado em apps/web (dependencies).
- **Usado em:** `apps/web/package.json` (dependencies)
- **Versão:** `1.8.1` (resolvida no pnpm-lock.yaml; catálogo do pnpm-workspace.yaml)
- **Licença:** MIT
- **Repositório:** https://github.com/radix-ui/primitives
- **Mantenedores:** 2 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 16.177.179 (janela 2026-10-20 a 2026-10-26; consulta em 2026-10-27)
- **Data da versão em uso:** 2026-10-12
- **Scripts de instalação permitidos:** nenhum script de instalação aprovado

## `react`

- **O que é:** Biblioteca JavaScript para construir interfaces de usuário.
- **Por que existe:** Base da interface web: importado em apps/web/src/app/layout.tsx e em components/ui/button.tsx. Declarado em apps/web (dependencies).
- **Usado em:** `apps/web/package.json` (dependencies)
- **Versão:** `19.3.1` (resolvida no pnpm-lock.yaml; catálogo do pnpm-workspace.yaml)
- **Licença:** MIT
- **Repositório:** https://github.com/react/react
- **Mantenedores:** 2 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 165.732.882 (janela 2026-10-20 a 2026-10-26; consulta em 2026-10-27)
- **Data da versão em uso:** 2026-10-14
- **Scripts de instalação permitidos:** nenhum script de instalação aprovado

## `react-dom`

- **O que é:** Pacote do React para renderização no DOM.
- **Por que existe:** Dependência de apps/web para renderização no navegador. Sem import direto em apps/web/src no momento da consulta.
- **Usado em:** `apps/web/package.json` (dependencies)
- **Versão:** `19.3.1` (resolvida no pnpm-lock.yaml; catálogo do pnpm-workspace.yaml)
- **Licença:** MIT
- **Repositório:** https://github.com/react/react
- **Mantenedores:** 2 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 155.665.230 (janela 2026-10-20 a 2026-10-26; consulta em 2026-10-27)
- **Data da versão em uso:** 2026-10-14
- **Scripts de instalação permitidos:** nenhum script de instalação aprovado

## `recheck`

- **O que é:** Verificador de ReDoS (negação de serviço por expressão regular), confiável.
- **Por que existe:** Declarado em packages/core (devDependencies) para verificar expressões regulares. Sem import no código-fonte no momento da consulta.
- **Usado em:** `packages/core/package.json` (devDependencies)
- **Versão:** `4.5.0` (resolvida no pnpm-lock.yaml; versão fixada no package.json (sem catálogo))
- **Licença:** MIT
- **Repositório:** https://github.com/makenowjust-labs/recheck
- **Mantenedores:** 1 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 540.887 (janela 2026-10-20 a 2026-10-26; consulta em 2026-10-27)
- **Data da versão em uso:** 2025-03-02
- **Scripts de instalação permitidos:** nenhum script de instalação aprovado

## `shadcn`

- **O que é:** CLI do shadcn/ui para adicionar componentes às aplicações.
- **Por que existe:** Importa shadcn/tailwind.css em apps/web/src/app/globals.css. Declarado em apps/web (devDependencies).
- **Usado em:** `apps/web/package.json` (devDependencies)
- **Versão:** `4.22.1` (resolvida no pnpm-lock.yaml; catálogo do pnpm-workspace.yaml)
- **Licença:** MIT
- **Repositório:** https://github.com/shadcn-ui/ui
- **Mantenedores:** 2 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 10.901.107 (janela 2026-10-20 a 2026-10-26; consulta em 2026-10-27)
- **Data da versão em uso:** 2026-10-18
- **Scripts de instalação permitidos:** nenhum script de instalação aprovado

## `style-dictionary`

- **O que é:** Sistema de build de tokens de design, que gera estilos para várias plataformas.
- **Por que existe:** Usado em packages/design-tokens/scripts/lib/build-outputs.ts e em src/values.test.ts para gerar os tokens. Declarado em packages/design-tokens (devDependencies).
- **Usado em:** `packages/design-tokens/package.json` (devDependencies)
- **Versão:** `5.7.1` (resolvida no pnpm-lock.yaml; versão fixada no package.json (sem catálogo))
- **Licença:** Apache-2.0
- **Repositório:** https://github.com/style-dictionary/style-dictionary
- **Mantenedores:** 3 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 1.864.062 (janela 2026-10-20 a 2026-10-26; consulta em 2026-10-27)
- **Data da versão em uso:** 2026-10-24
- **Scripts de instalação permitidos:** nenhum script de instalação aprovado

## `svgo`

- **O que é:** Otimizador de imagens vetoriais SVG, biblioteca e CLI.
- **Por que existe:** Usado em packages/brand-assets (build-icons.ts, build-logos.ts, optimize-svg.ts e libs de checagem de SVG). Declarado em packages/brand-assets (devDependencies).
- **Usado em:** `packages/brand-assets/package.json` (devDependencies)
- **Versão:** `4.1.0` (resolvida no pnpm-lock.yaml; versão fixada no package.json (sem catálogo))
- **Licença:** MIT
- **Repositório:** https://github.com/svg/svgo
- **Mantenedores:** 4 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 33.138.298 (janela 2026-10-20 a 2026-10-26; consulta em 2026-10-27)
- **Data da versão em uso:** 2026-08-24
- **Scripts de instalação permitidos:** nenhum script de instalação aprovado

## `tailwindcss`

- **O que é:** Framework CSS utility-first.
- **Por que existe:** Importado em apps/web/src/app/globals.css (`@import 'tailwindcss'`), que compila o CSS do Tailwind. O plugin PostCSS usado é @tailwindcss/postcss. Declarado em apps/web (devDependencies).
- **Usado em:** `apps/web/package.json` (devDependencies)
- **Versão:** `4.3.3` (resolvida no pnpm-lock.yaml; catálogo do pnpm-workspace.yaml)
- **Licença:** MIT
- **Repositório:** https://github.com/tailwindlabs/tailwindcss
- **Mantenedores:** 3 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 115.467.951 (janela 2026-10-20 a 2026-10-26; consulta em 2026-10-27)
- **Data da versão em uso:** 2026-07-16
- **Scripts de instalação permitidos:** nenhum script de instalação aprovado

## `tsdown`

- **O que é:** Bundler para bibliotecas, baseado no Rolldown.
- **Por que existe:** Gera o build do main e do preload do app desktop (apps/desktop/tsdown.config.ts, scripts/dev.ts, scripts/csp-manifest.ts), runbook §11.2.
- **Usado em:** `apps/desktop/package.json` (devDependencies)
- **Versão:** `0.23.2` (resolvida no pnpm-lock.yaml; catálogo do pnpm-workspace.yaml)
- **Licença:** MIT
- **Repositório:** https://github.com/rolldown/tsdown
- **Mantenedores:** 2 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 3.961.694 (janela 2026-10-20 a 2026-10-26; consulta em 2026-10-27)
- **Data da versão em uso:** 2026-10-23
- **Scripts de instalação permitidos:** nenhum script de instalação aprovado

## `turbo`

- **O que é:** Turborepo: orquestrador de tarefas e cache de monorepos.
- **Por que existe:** Executa os scripts dev, lint, typecheck, test e build do monorepo (turbo.json e scripts da raiz). Declarado na raiz (devDependencies).
- **Usado em:** `package.json` (devDependencies)
- **Versão:** `2.11.10` (resolvida no pnpm-lock.yaml; catálogo do pnpm-workspace.yaml)
- **Licença:** MIT
- **Repositório:** https://github.com/vercel/turborepo
- **Mantenedores:** 2 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 27.649.442 (janela 2026-10-20 a 2026-10-26; consulta em 2026-10-27)
- **Data da versão em uso:** 2026-10-20
- **Scripts de instalação permitidos:** nenhum script de instalação aprovado

## `tw-animate-css`

- **O que é:** Substituto compatível com Tailwind CSS v4 para o tailwindcss-animate.
- **Por que existe:** Importado em apps/web/src/app/globals.css. Declarado em apps/web (devDependencies).
- **Usado em:** `apps/web/package.json` (devDependencies)
- **Versão:** `1.4.0` (resolvida no pnpm-lock.yaml; catálogo do pnpm-workspace.yaml)
- **Licença:** MIT
- **Repositório:** https://github.com/Wombosvideo/tw-animate-css
- **Mantenedores:** 1 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 31.717.880 (janela 2026-10-20 a 2026-10-26; consulta em 2026-10-27)
- **Data da versão em uso:** 2025-09-24
- **Scripts de instalação permitidos:** nenhum script de instalação aprovado

## `typescript`

- **O que é:** Compilador TypeScript, linguagem tipada sobre JavaScript.
- **Por que existe:** Typecheck de todos os workspaces. Versão 6.0.3 fixada por compatibilidade com typescript-eslint (runbook §9). packages/config declara peer typescript >=6.0.0 <6.1.0.
- **Usado em:** `package.json` (devDependencies); `apps/desktop/package.json` (devDependencies); `apps/web/package.json` (devDependencies); `packages/brand-assets/package.json` (devDependencies); `packages/config/package.json` (devDependencies); `packages/contracts/package.json` (devDependencies); `packages/core/package.json` (devDependencies); `packages/db/package.json` (devDependencies); `packages/design-tokens/package.json` (devDependencies); `packages/hooks/package.json` (devDependencies); `packages/office-engine/package.json` (devDependencies); `tests/e2e/package.json` (devDependencies); `tests/perf/package.json` (devDependencies); `packages/config/package.json` (peerDependencies: `>=6.0.0 <6.1.0`)
- **Versão:** `6.0.3` (resolvida no pnpm-lock.yaml; catálogo do pnpm-workspace.yaml)
- **Licença:** Apache-2.0
- **Repositório:** https://github.com/microsoft/TypeScript
- **Mantenedores:** 7 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 267.244.286 (janela 2026-10-20 a 2026-10-26; consulta em 2026-10-27)
- **Data da versão em uso:** 2026-04-16
- **Scripts de instalação permitidos:** nenhum script de instalação aprovado

## `typescript-eslint`

- **O que é:** Ferramentas para usar TypeScript com ESLint.
- **Por que existe:** Importado por packages/config/eslint/index.mjs para as regras de TypeScript. Declarado em packages/config (dependencies).
- **Usado em:** `packages/config/package.json` (dependencies)
- **Versão:** `8.72.0` (resolvida no pnpm-lock.yaml; catálogo do pnpm-workspace.yaml)
- **Licença:** MIT
- **Repositório:** https://github.com/typescript-eslint/typescript-eslint
- **Mantenedores:** 2 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 76.520.082 (janela 2026-10-20 a 2026-10-26; consulta em 2026-10-27)
- **Data da versão em uso:** 2026-10-19
- **Scripts de instalação permitidos:** nenhum script de instalação aprovado

## `vite`

- **O que é:** Ferramenta de build e servidor de desenvolvimento com ESM nativo.
- **Por que existe:** Declarado na raiz (devDependencies). Sem import direto no código-fonte no momento da consulta; é usado pelo Vitest, que roda os vitest.config.ts.
- **Usado em:** `package.json` (devDependencies); `packages/office-engine/package.json` (devDependencies)
- **Versão:** `8.3.5` (resolvida no pnpm-lock.yaml; catálogo do pnpm-workspace.yaml)
- **Licença:** MIT
- **Repositório:** https://github.com/vitejs/vite
- **Mantenedores:** 2 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 171.580.460 (janela 2026-10-20 a 2026-10-26; consulta em 2026-10-27)
- **Data da versão em uso:** 2026-10-21
- **Scripts de instalação permitidos:** nenhum script de instalação aprovado

## `vitest`

- **O que é:** Framework de testes baseado no Vite.
- **Por que existe:** Runner dos testes unitários de todos os workspaces. O vitest.config.ts da raiz roda os projetos apps/* e packages/*. Também declarado em tests/perf e apps/web.
- **Usado em:** `package.json` (devDependencies); `apps/desktop/package.json` (devDependencies); `apps/web/package.json` (devDependencies); `packages/brand-assets/package.json` (devDependencies); `packages/contracts/package.json` (devDependencies); `packages/core/package.json` (devDependencies); `packages/db/package.json` (devDependencies); `packages/design-tokens/package.json` (devDependencies); `packages/hooks/package.json` (devDependencies); `packages/office-engine/package.json` (devDependencies); `tests/perf/package.json` (devDependencies)
- **Versão:** `5.0.5` (resolvida no pnpm-lock.yaml; catálogo do pnpm-workspace.yaml)
- **Licença:** MIT
- **Repositório:** https://github.com/vitest-dev/vitest
- **Mantenedores:** 5 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 113.841.041 (janela 2026-10-20 a 2026-10-26; consulta em 2026-10-27)
- **Data da versão em uso:** 2026-10-15
- **Scripts de instalação permitidos:** nenhum script de instalação aprovado

## `zod`

- **O que é:** Biblioteca de schemas TypeScript com validação e inferência de tipos.
- **Por que existe:** Usado em packages/contracts (ids, events, ipc, agents, json, redact-rules) e em apps/desktop (src/main/env.ts, csp-manifest.ts, tsdown.config.ts). Declarado em packages/contracts e packages/core (dependencies) e em apps/desktop (devDependencies; ver Notas).
- **Usado em:** `apps/desktop/package.json` (devDependencies); `apps/web/package.json` (dependencies); `packages/contracts/package.json` (dependencies); `packages/core/package.json` (dependencies)
- **Versão:** `4.6.7` (resolvida no pnpm-lock.yaml; catálogo do pnpm-workspace.yaml)
- **Licença:** MIT
- **Repositório:** https://github.com/colinhacks/zod
- **Mantenedores:** 1 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 298.521.754 (janela 2026-10-20 a 2026-10-26; consulta em 2026-10-27)
- **Data da versão em uso:** 2026-10-12
- **Scripts de instalação permitidos:** nenhum script de instalação aprovado

## `@electron/asar`

- **O que é:** Biblioteca e CLI do Electron para criar, listar e extrair arquivos `.asar`.
- **Por que existe:** Ferramenta da O4 (O4-IN-02): `apps/desktop/scripts/inspect-package.ts` e `src/main/protocol-asar.test.ts` leem e montam asar; a frente 2 usa para o teste de asar adulterado. Não vai no instalador.
- **Usado em:** `apps/desktop/package.json` (devDependencies)
- **Versão:** `4.3.1` (resolvida no pnpm-lock.yaml; catálogo do pnpm-workspace.yaml)
- **Licença:** MIT
- **Repositório:** https://github.com/electron/asar
- **Mantenedores:** 1 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 8.734.566 (janela 2026-10-21 a 2026-10-27; consulta em 2026-10-28)
- **Data da versão em uso:** 2026-09-26
- **Scripts de instalação permitidos:** nenhum script de instalação aprovado

## `@electron/fuses`

- **O que é:** Biblioteca e CLI do Electron para ler e gravar os fuses (opções gravadas no binário).
- **Por que existe:** O4-IN-02 (SR-134): `apps/desktop/scripts/inspect-package.ts` lê os fuses do exe gerado; a frente 2 usa na checagem de fuses. O electron-builder grava os fuses com a cópia própria dele (`@electron/fuses` 1.8.0, transitiva). Não vai no instalador.
- **Usado em:** `apps/desktop/package.json` (devDependencies)
- **Versão:** `2.1.3` (resolvida no pnpm-lock.yaml; catálogo do pnpm-workspace.yaml)
- **Licença:** MIT
- **Repositório:** https://github.com/electron/fuses
- **Mantenedores:** 1 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 6.841.128 (janela 2026-10-21 a 2026-10-27; consulta em 2026-10-28)
- **Data da versão em uso:** 2026-06-29
- **Scripts de instalação permitidos:** nenhum script de instalação aprovado

## `electron-builder`

- **O que é:** Empacotador de apps Electron (asar, fuses, ícone/metadados do exe, instalador NSIS).
- **Por que existe:** O4-IN-02: `apps/desktop/scripts/package.ts` chama o `build()` programático com `apps/desktop/electron-builder.config.ts` para gerar os instaladores NSIS por usuário (release e teste). Baixa no primeiro uso o NSIS, o nsis-resources e o 7-Zip do GitHub `electron-userland/electron-builder-binaries` (cache em `%LOCALAPPDATA%\electron-builder\Cache`) e usa o zip do Electron do cache do `@electron/get`. Traz como peer `electron-builder-squirrel-windows` → `electron-winstaller` (script de instalação negado, §8.3). Não vai no instalador.
- **Usado em:** `apps/desktop/package.json` (devDependencies)
- **Versão:** `26.18.0` (resolvida no pnpm-lock.yaml; catálogo do pnpm-workspace.yaml; a 26.18.1 de 2026-10-26 não passa nas 72 h)
- **Licença:** MIT
- **Repositório:** https://github.com/electron-userland/electron-builder
- **Mantenedores:** 3 (quantidade, conforme npm view maintainers; nomes omitidos por dados pessoais)
- **Downloads semanais:** 6.201.477 (janela 2026-10-21 a 2026-10-27; consulta em 2026-10-28)
- **Data da versão em uso:** 2026-10-20
- **Scripts de instalação permitidos:** nenhum (o `electron-winstaller` transitivo tem `install`, negado em `allowBuilds`)

---

## Notas

- **Fora do workspace:** dependências de `tests/fixtures/spike/**` não têm ficha, conforme o briefing. Estão em `tests/fixtures/spike/observe-sea` (`postject` 1.0.0-alpha.6) e `tests/fixtures/spike/sdk` (`@anthropic-ai/claude-agent-sdk` 0.3.310 e `zod` 4.6.7). Essas pastas não são workspaces (`pnpm-workspace.yaml`).
- **Conferência do snapshot:** todas as dependências externas declaradas nos `package.json` dos workspaces aparecem no `pnpm-lock.yaml` deste snapshot. A única importer do lockfile sem `package.json` de workspace é o `pnpm`, que vem do campo `packageManager`. Dependências internas `@escritorio/*` e `workspace:*` não entram.
- **allowBuilds:** a única entrada de `pnpm-workspace.yaml` é `unrs-resolver: false` (negada). Não é dependência direta. Por isso, nenhuma ficha tem script de instalação aprovado. Conforme runbook §8.3, o `electron` 45 não tem script de instalação.
- **Mantenedores:** registrada apenas a quantidade, para não expor dados pessoais dos mantenedores.
- **Dependências do `apps/desktop` na O2-BE-03c (O2-IN-05.1):** `@escritorio/db` e `@escritorio/hooks` (`workspace:*`) são pacotes internos e não têm ficha (o gate confere que resolvem para `link:`, SR-146); `better-sqlite3` (`catalog:`) já tinha ficha e foi recoletada; `drizzle-orm` chega ao desktop só embutido, também recoletada. O `verify-supply-chain.mjs --effective` passa (34 checagens), incluindo "SR-147 fichas — 54 dependências diretas externas, todas com ficha".
- **Escopo:** esta ficha só cobre os campos acima. Auditoria de vulnerabilidades e análise de risco por pacote ficam com o lead-seguranca (O3).

### Observações para o lead-infra (não corrigidas aqui)

- `zod` está em `devDependencies` de `apps/desktop`, mas é importado em tempo de execução por `apps/desktop/src/main/env.ts` e `csp-manifest.ts`. Para o empacotamento (O4), pode ser preciso mover para `dependencies`.
- `better-sqlite3` é módulo nativo: está em `NATIVE_MODULES` de `apps/desktop/tsdown.config.ts` e é recompilado por `apps/desktop/scripts/rebuild-native.ts`.
- Sem import direto no código-fonte no momento da consulta: `vite`, `fast-check`, `recheck`, `@vitest/coverage-v8`, `lucide-react`, `react-dom`, `@testing-library/dom`, `@testing-library/user-event`, `jsdom` e `pixi.js`. As fichas descrevem a declaração.
- `tests/e2e` e `tests/perf` já são workspaces (estão em `pnpm-workspace.yaml`) e já têm importers no lockfile deste snapshot.
