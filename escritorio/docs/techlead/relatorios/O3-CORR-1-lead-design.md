# O3-CORR-1 lead-design: SEC-033 (constructor / __proto__ no recipeFor)

De: lead-design | Para: techlead | Tarefa: `docs/techlead/tarefas/O3-CORR-ciclo1.md` (seção lead-design)

## Achado
- SEC-033: `recipeFor(agentName)` em `packages/brand-assets/src/pixel/recipes.ts` fazia `recipeData.agents[agentName] ?? visitorRecipe(...)`.
  Com nome `constructor`, `__proto__`, `toString`, `hasOwnProperty` ou `valueOf`, a busca retornava um membro de `Object.prototype` (não nulo), e a composição quebrava (ex.: `role` indefinido, badge errado).

## Correção (feita pelo lead-design, sem subagentes)
- `recipeFor` agora usa lookup por propriedade própria (`Object.hasOwn`); só agentes do time (`TEAM_AGENTS`) resolvem para a receita explícita, qualquer outro nome cai em `visitorRecipe`.
- Nenhuma mudança de comportamento para os 33 agentes do time nem para visitantes com nomes comuns.

## Teste de reprodução
- `packages/brand-assets/src/pixel/recipes.test.ts`, bloco `visitors`, caso `SEC-033: names that collide with Object.prototype members are visitors, not team recipes`.
- Cobre `constructor`, `__proto__`, `toString`, `hasOwnProperty`, `valueOf`: `role === 'visitor'`, badge `Visitante`, `recipeFor` igual a `visitorRecipe`, `composePortrait` 16×16 com pixels opacos, `isTeamAgent` falso.
- Antes da correção: FALHA (`constructor`: `expected undefined to be 'visitor'`).
- Depois da correção: PASSA.

## Verificação
- `eslint . --max-warnings 0` (lint): exit 0.
- `tsc --noEmit` (typecheck): exit 0.
- `vitest run` (test): 7 arquivos, 103 testes passando (incluindo o novo).
- Observação: `pnpm --filter @escritorio/brand-assets lint typecheck test` numa única linha não funciona (pnpm passa `typecheck` e `test` como argumentos ao eslint). Rodei os três scripts em sequência com `pnpm --filter @escritorio/brand-assets run <script>`.

## Arquivos alterados (escopo: packages/brand-assets/**)
- `packages/brand-assets/src/pixel/recipes.ts`
- `packages/brand-assets/src/pixel/recipes.test.ts`

## Pendências fora do escopo
- Linha do SEC-033 em `docs/seguranca/relatorio-2026-10-28.md` (coluna "correção" com commit pendente e teste): NÃO atualizada, porque o escopo desta correção é só `packages/brand-assets/**`. Precisa ser feita pelo techlead ou pelo lead-seguranca, com o commit e o teste acima (`recipes.test.ts`, caso SEC-033).
- Commit: não feito, aguardando aprovação.
