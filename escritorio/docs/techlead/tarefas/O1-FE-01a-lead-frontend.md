# Tarefa O1-FE-01a: Motor isométrico (`packages/office-engine`)
Para: lead-frontend (instância #1) | De: techlead | Onda: 1 | Tipo: IMPLEMENTACAO | Modelo: Opus, esforço alto

## Contexto
O Escritório é um app Electron + Next que mostra o time de agentes do Claude Code trabalhando ao vivo num **escritório isométrico em pixel art**:
- 1 techlead, 8 leads e 24 subagentes;
- sala do TechLead e 8 ilhas de 4 mesas;
- dia e noite pelo horário;
- sons.

Raiz: `C:\Users\igord\Desktop\AGENTES\escritorio`.

Leia antes:
- `docs/techlead/PLANO.md`: §5 (RF-06 a RF-14, RF-22), §6 (RNF-04, RNF-10), O1-FE-01;
- `docs/techlead/adr/ADR-006-renderizacao-isometrica.md`;
- `docs/techlead/tarefas/_regras-paralelo.md` (**obrigatório**);
- o relatório do design `docs/techlead/relatorios/O0-DS-01-lead-design.md`, em especial os avisos ao frontend: reproduzir o pipeline de luz do `composeScene` e testar a fonte pixel num navegador real.

A O1-FE-01 foi dividida em duas:
- você faz o **motor**;
- a instância #2 do lead-frontend faz as **telas** em `apps/web` em paralelo e vai embutir o seu motor.

## Entradas
- **Kit de pixel art como dados:**
  - `packages/brand-assets/pixel/**` e a API `@escritorio/brand-assets/pixel`, com schema, compositor e `composeScene`;
  - spec em `docs/design/pixel-art.md`;
  - previews em `docs/design/previews/pixel/`.
  - O motor compõe as texturas a partir desses dados. Não use PNG como fonte.
- **Sons:** spec em `docs/design/sons.md`, para síntese procedural em WebAudio.
- **Tokens:** `packages/design-tokens/generated/**`.
- **Estado:** o reducer `office-state` está sendo feito agora pelo lead-backend #2 em `packages/core`.
  - **O motor não importa o reducer.** Defina a sua própria entrada, um view model (`SceneState`: agentes com posição lógica, ação, balão, status, pai, área), num tipo do motor.
  - A instância #2 do frontend faz o mapeamento estado do core → `SceneState`.

## Entregáveis
1. **API pública documentada em `packages/office-engine/API.md`, publicada CEDO (na primeira hora).** O frontend #2 integra a partir dela. Ela cobre:
   - `createOffice(canvas, options)`;
   - `update(sceneState)`;
   - eventos de clique e foco num agente;
   - câmera;
   - modo determinístico;
   - sons, com mudo e volume;
   - `destroy()`.
2. **Renderização:**
   - PixiJS, com grid 2:1 e escala conforme a spec;
   - câmera com zoom e pan;
   - sprites compostos com cache de texturas;
   - ordenação por profundidade;
   - culling.
3. **Movimento e animação:**
   - pathfinding A* da porta às mesas e entre mesas, nos caminhos andáveis do layout;
   - máquina de animação com todas as animações da spec;
   - entregar relatório: andar até o pai segurando o papel;
   - visitantes, para agentes de fora do time.
4. **Balões, ícones de estado e crachás.** Iluminação dia/noite por faixa de horário, idêntica à do `composeScene`, com teste comparando com os previews.
5. **Modo determinístico** (relógio e RNG injetados), para os testes visuais do lead-qa (`tests/e2e`, `tests/perf`).
6. **Sons procedurais** em WebAudio, conforme `sons.md`.
7. **Página de demonstração** do pacote (Vite, só dev), que toca as fixtures `tests/fixtures/events/*.jsonl` com um mapeamento simples evento → `SceneState`, só para a demo. Essa página serve de banco de desempenho.

## Critérios de aceite
- [ ] RNF-04 medido na demo com 33 agentes animados em 1080p: ≥ 55 fps no p50, ≥ 45 fps no p5 e ≤ 16 ms por frame no p95. Use o medidor em `tests/perf` se já existir; senão, um medidor próprio documentado.
- [ ] Testes unitários do A*, da máquina de animação, da luz e da composição.
- [ ] O screenshot determinístico da cena bate com o preview do design, com tolerância documentada.
- [ ] `pnpm --filter @escritorio/office-engine lint typecheck test build` verdes.

## Escopo de arquivos
- **Pode:** `packages/office-engine/**`.
- **Não pode:** o resto, em especial `apps/web/**` (instância #2), `packages/brand-assets/**` e `packages/core/**`.
- Precisa de algo do design ou de um contrato? Faça um pedido conforme as regras §3, em `docs/techlead/pedidos/O1-FE-01a.md`.

## Entrega
Relatório em `docs/techlead/relatorios/O1-FE-01a-lead-frontend.md`. Resumo até 40 linhas.
