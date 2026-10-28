# Costuras entre as frentes de apps/web (O1-FE-01b)

Três frentes trabalham em `apps/web` com escopos de arquivo disjuntos. Elas se encontram nestes arquivos. O **dono** pode
trocar o corpo, nunca o nome nem a assinatura exportada; quem consome só importa pelo caminho abaixo.

| Costura | Caminho | Dono | Consumidores |
|---|---|---|---|
| Camada de dados (provider, `useIpcQuery`, `useIpcSubscription`, `useConnectionState`) | `src/lib/ipc/index.ts` | B | A, C |
| Registro da confirmação nativa simulada | `src/lib/ipc/native-confirm.ts` | B | C |
| View-model da cena e relógio (`useSceneController`, tipos) | `src/lib/scene/` | B | A, C |
| Hospedeiro do motor (`OfficeCanvas`) | `src/lib/engine/office-canvas.tsx` | B | A |
| Preferências de UI | `src/lib/prefs/index.ts` | A | B, C |
| Toast | `src/components/feedback/toast.tsx` | A | B, C |
| `EmptyState`, `InlineError` | `src/components/feedback/` | A | B, C |
| Painel do agente (`AgentPanel`) | `src/components/agent-panel/agent-panel.tsx` | C | A (monta no escritório e no replay) |
| Console da sessão hospedada (`SessionConsole`) | `src/components/console/session-console.tsx` | C | A (aba "Console") |
| Corpo da tela de métricas (`MetricsView`) | `src/components/metrics/metrics-view.tsx` | B | A (aba "Métricas"), C (nenhum) |
| `UntrustedContent`, `MarkdownView`, `CommandBlock`, `SecretChip` | `src/components/untrusted/` | A | C (B não usa) |
| `AreaChip`, `StatusChip`, `AgentPortrait` | `src/components/agent/` | A | C (B não usa: monta o que precisa com o catálogo) |
| Cópia de assets da marca para `public/brand/` | `scripts/sync-brand-assets.mjs` | A | build |
| Cópia das fixtures para `public/fixtures/` | `scripts/sync-fixtures.mjs` | B | build |
| Hospedeiro do diálogo nativo simulado | `src/components/confirm/fixture-native-confirm-host.tsx` | C | A (monta no layout) |
| i18n (`t`, chaves tipadas, 793 textos gerados de `docs/design/ux/microcopy.md`) | `src/lib/i18n/` | pronto (techlead) | todos |
| Harness de testes (jsdom, Testing Library, axe) | `src/test/` | pronto (techlead) | todos |
| Tema (tokens, shadcn, Tailwind 4) | `src/app/globals.css` | pronto (techlead); A ajusta | todos |
| Primitivos shadcn base | `src/components/ui/` | gerados (techlead); A ajusta aos tokens | todos |

## Regras

1. Campo novo num tipo compartilhado (`AgentView`, `SceneClock`...): quem precisa adiciona como **opcional** em
   `src/lib/scene/types.ts` e anota abaixo, em "Pedidos entre frentes". O dono preenche antes de terminar.
2. Enquanto a costura do outro não existe, os testes de tela usam `vi.mock('@/lib/ipc')`, `vi.mock('@/lib/scene')` etc.
   A integração real (adaptador de fixtures + telas) é verificada pelo lead depois.
3. Textos de interface: sempre `t('chave')` de `@/lib/i18n`. Chave que não existe em `microcopy.md` não se inventa:
   registre em "Pedidos entre frentes" (o lead decide com o design). Número, data e plural: `Intl` pt-BR.
4. Nada de `dangerouslySetInnerHTML`, `eval`, `new Function`, estilo inline com conteúdo de agente.

## Pedidos entre frentes

(vazio)
