# @escritorio/config

Configuração compartilhada do monorepo: TypeScript, ESLint e Prettier. Dono: lead-infra.
Todo pacote novo estende estes presets em vez de escrever configuração própria.

## TypeScript (`tsconfig/*.json`)

| Preset        | Para quê                                                                                                                                                                                                   | Quem usa hoje         |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- |
| `base.json`   | Regras comuns: `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `isolatedModules`, `verbatimModuleSyntax`, `moduleResolution: "Bundler"`, `noEmit`, `skipLibCheck`, sem `types` globais | (base dos outros)     |
| `node.json`   | `base` + `lib: ES2024` + `types: ["node"]`                                                                                                                                                                 | `core`, `hooks`, `db` |
| `dom.json`    | `base` + `lib: ES2024, DOM, DOM.Iterable` + `jsx: "react-jsx"`                                                                                                                                             | `office-engine`       |
| `nextjs.json` | `dom` + o que o Next.js exige (`allowJs`, `incremental`, plugin `next`)                                                                                                                                    | `apps/web`            |

```jsonc
// packages/<nome>/tsconfig.json
{
  "extends": "@escritorio/config/tsconfig/node.json", // ou dom.json
  "include": ["src"],
}
```

O pacote que estende precisa ter `@types/node` nas `devDependencies` quando usa `node.json`.

## ESLint (`eslint/index.mjs`, flat config)

Presets exportados como funções. Cada uma recebe a pasta do pacote, para o typed linting (`projectService`) achar o `tsconfig.json` certo:

| Preset         | Conteúdo                                                                                                                                                |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `base(dir)`    | `@eslint/js` recommended + typescript-eslint `strictTypeChecked` + `stylisticTypeChecked` (type-aware), regras do time, `eslint-config-prettier` no fim |
| `node(dir)`    | `base` + globais do Node                                                                                                                                |
| `browser(dir)` | `base` + globais do navegador                                                                                                                           |
| `next(dir)`    | `eslint-config-next` (`core-web-vitals` + `typescript`) + `base` + globais do navegador                                                                 |

```js
// packages/<nome>/eslint.config.mjs
import { node } from '@escritorio/config/eslint';

export default node(import.meta.dirname);
```

Arquivos `.js/.mjs/.cjs` (configs) são verificados sem informação de tipo. Arquivos `.ts` precisam estar no `include` do `tsconfig.json` do pacote, senão o ESLint acusa "not found by the project service".
Os scripts usam `eslint . --max-warnings 0`: aviso também falha.

## Prettier (`prettier/index.mjs`)

Usado só pela raiz (`prettier.config.mjs` reexporta). Os pacotes não precisam de configuração própria: `pnpm lint` na raiz roda `prettier --check .` em todo o repositório, respeitando o `.prettierignore` (que exclui `docs/**`).

## Pacotes internos "just-in-time"

Os pacotes de `packages/*` não têm build: o `exports` aponta para `./src/index.ts` e **quem consome compila**
(Next.js via `transpilePackages`, Vitest/Vite nativamente, o bundler do Electron no `apps/desktop`). Por isso todos usam o mesmo `base.json`:
o código de um pacote é checado com as regras de quem o importa.
