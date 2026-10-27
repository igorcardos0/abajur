# Tarefa O1-FE-01b: Todas as telas com fixtures (`apps/web`)
Para: lead-frontend (instância #2) | De: techlead | Onda: 1 | Tipo: IMPLEMENTACAO | Modelo: Sonnet, esforço alto

## Contexto
O Escritório é um app desktop Electron 45 + Next 16, com export estático servido por `app://`, React 19, Tailwind 4 e shadcn. Ele mostra e controla o time de agentes do Claude Code.

Raiz: `C:\Users\igord\Desktop\AGENTES\escritorio`.

Leia antes:
- `docs/techlead/PLANO.md`: §5 (todos os RF), §6 (RNF-04, RNF-10), O1-FE-01;
- ADR-002 e ADR-009 (em especial confirmações nativas e CSP);
- `docs/seguranca/threat-model.md`: os SR do frontend;
- `docs/techlead/tarefas/_regras-paralelo.md` (**obrigatório**).

A O1-FE-01 foi dividida em duas:
- a instância #1 do lead-frontend faz o **motor isométrico** em `packages/office-engine` e publica a API em `packages/office-engine/API.md` cedo;
- você faz **todas as telas** e embute o motor.

## Entradas
- **UX completa:** `docs/design/ux/*.md`, com 18 arquivos: telas, estados, microcopy PT-BR, `componentes.md`, diálogos nativos e notificações.
- **Tokens:** `packages/design-tokens/generated/` (CSS vars, `shadcn.css`, tema Tailwind 4).
- **Marca:** fontes, ícones e logo em `@escritorio/brand-assets`.
- **Contrato IPC:** `packages/contracts/src/ipc.ts`, com a doc em `docs/contratos/ipc.md`.
- **Estado da cena:** o reducer `office-state` está sendo feito agora pelo lead-backend #2 em `packages/core`.
  - Construa primeiro as telas que não dependem dele.
  - Integre o core quando ele publicar o export (confira `packages/core/src/index.ts`).
  - **Não reimplemente o reducer.** Se no fim ele ainda não estiver pronto, registre isso no relatório.
  - O mapeamento estado do core → `SceneState` do motor é seu.
- **Lacunas de contrato** L-01 a L-20, listadas pelo design no relatório `docs/techlead/relatorios/O0-DS-01-lead-design.md`: use tipos locais `// TODO(contrato)` e registre os pedidos em `docs/techlead/pedidos/O1-FE-01b.md`.

## Entregáveis em `apps/web`
1. **Adaptador de fixtures** que implementa a interface do IPC do contrato e toca `tests/fixtures/events/*.jsonl` em tempo real ou acelerado. A O2 troca esse adaptador pelo IPC real, e o de fixtures continua existindo para os testes.
2. **Telas**, todas com todos os estados da UX (vazio, carregando, erro, ativo):
   - prédio;
   - escritório da sessão, com HUD e a lista acessível espelhando a cena (RF-22);
   - painel do agente;
   - replay com linha do tempo;
   - métricas com gráficos;
   - console da sessão hospedada: chat, pergunta do TechLead, aprovação de plano, cartões de permissão;
   - novo projeto, **sem bypass**, com aviso dos modos permissivos e pré-voo;
   - configurações: hooks, acesso, sons, aparência;
   - confirmações e notificações.
3. **Decisão do techlead sobre a proposta da UX:** com a janela em foco, as notificações aparecem como toast dentro do app; sem foco, como notificação do Windows. Implemente a parte do toast.
4. **Embutir o motor** em escritório e replay pela API da instância #1.
   - Enquanto ele não existir, use um placeholder com o mesmo contrato da API.
   - Antes de entregar, confira se o motor já está utilizável e integre.

## Critérios de aceite
- [ ] As 3 fixtures tocam do início ao fim na tela do escritório e no replay, sem erro de console.
- [ ] Todas as telas da lista, em todos os estados da UX. A microcopy confere com a UX.
- [ ] Nenhum acesso a Node ou ao SDK no renderer, e nenhum dado real nesta onda.
- [ ] axe sem violações nos painéis, com teste de componente ou E2E.
- [ ] Testes de componente das telas principais.
- [ ] `pnpm --filter @escritorio/web lint typecheck test build` verdes, e o export estático gerado.

## Escopo de arquivos
- **Pode:** `apps/web/**`.
- **Não pode:** o resto, em especial:
  - `packages/office-engine/**` (instância #1);
  - `packages/core/**`;
  - `packages/contracts/**`;
  - os pacotes de design;
  - `apps/desktop/**`.
- Se precisar de mudança no CSP ou no protocolo `app://`, faça um pedido.

## Entrega
Relatório em `docs/techlead/relatorios/O1-FE-01b-lead-frontend.md`. Resumo até 40 linhas.
