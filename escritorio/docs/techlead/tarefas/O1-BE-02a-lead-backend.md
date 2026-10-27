# Tarefa O1-BE-02a: Núcleo de domínio (`packages/core`)
Para: lead-backend (instância #2) | De: techlead | Onda: 1 | Tipo: IMPLEMENTACAO | Modelo: Opus, esforço alto

## Contexto
Escritório: app Electron + Next que mostra e controla o time de agentes do Claude Code num escritório em pixel art. Raiz: `C:\Users\igord\Desktop\AGENTES\escritorio`.

Leia antes de começar:
- `docs/techlead/PLANO.md`: §5, §7, §15, O1-BE-02;
- `docs/techlead/adr/ADR-008-semantica-de-controle.md` e `ADR-009-ajustes-de-seguranca-o0.md` (o ADR-009 prevalece);
- `docs/techlead/tarefas/_regras-paralelo.md` (**obrigatório**).

A O1-BE-02 original foi dividida em duas. Você faz o **núcleo puro**. A instância #3 do lead-backend faz `packages/hooks` (binários Rust e instalador) em paralelo. Outra instância sua (#1) ainda está terminando a O0-BE-01 (spike e contratos).

## Objetivo
Toda a lógica pura do domínio, sem I/O, testada e pronta para ser usada pelo runtime (O2-BE-03), pela UI ao vivo e pelo replay (O1-FE-01).

## Entregáveis em `packages/core`
1. **Reducer `office-state`.** Eventos normalizados (`packages/contracts/src/events.ts`) viram o estado de cada sessão e de cada agente:
   - posição lógica (mesa, sala do TechLead, porta, andando);
   - ação atual e frase do balão;
   - pai na hierarquia (`parent_agent_id` ou inferido);
   - status, usando os estados do design: trabalhando, pensando, ocioso, pausado, parado, erro, entregue, precisa de você;
   - contadores.

   Requisitos:
   - Determinístico e puro: o mesmo stream gera o mesmo estado.
   - Suporta snapshot e retomada a partir do snapshot, para o seek do replay (RNF-05: seek ≤ 200 ms com 20 mil eventos).
   - Agentes fora do time viram "visitante", via `resolveAgent` dos contratos.
2. **Frase do balão.**
   - Mapeie ferramenta + alvo para a frase PT-BR.
   - A fonte é o dicionário do design em `docs/design/ux/baloes.json` (schema em `baloes.schema.json`). Consuma o JSON, não reescreva as frases.
   - Ainda falta o design entregar? Use o que existe e registre o que faltou.
3. **`redact` em TypeScript.**
   - Siga o formato de regras compartilhado com o Rust de `docs/contratos/redact-regras.md` (v0, publicado pela O0-BE-01, já concluída).
   - Veja também a prova JS × Rust que a O0-BE-01 fez: ela está descrita no relatório `docs/techlead/relatorios/O0-BE-01-lead-backend.md`.
   - O arquivo de regras (dados) fica em `packages/core/redact/rules.json`. A instância #3 embute esse mesmo arquivo no Rust, então publique-o **cedo**, antes da implementação completa.
   - Registre no relatório qualquer ajuste ao formato v0.
   - Corpus: `docs/seguranca/corpus-segredos.md`. A meta é recall ≥ 99 % nos positivos e zero falsos positivos nos negativos.
   - Inclua `REDACT_VERSION`.
4. **Métricas puras** a partir do stream de eventos: durações, tokens (com "indisponível" quando faltar), ações, erros, gargalos e correções por tarefa.
   - As definições oficiais são do lead-dados, em `docs/dados/metricas.md` (O1-DA-01, rodando em paralelo). Faça esse item **por último**, seguindo o documento.
   - Se ele ainda não existir, implemente o mínimo e registre a divergência possível.

## Critérios de aceite
- [ ] Reducer com cobertura ≥ 90 % e teste por tipo de evento (`kind`).
- [ ] As 3 fixtures (`tests/fixtures/events/*.jsonl`) tocam até o fim sem erro, com estado final verificado.
- [ ] Bench do seek com snapshot, em 20 mil eventos.
- [ ] `redact`: recall ≥ 99 % no corpus e 0 falsos positivos nos negativos, com o comando e a saída.
- [ ] `pnpm --filter @escritorio/core lint typecheck test` verdes.

## Escopo de arquivos
- **Pode:** `packages/core/**`.
- **Não pode:** tudo o mais. Em especial `packages/contracts/**` (faça um pedido, conforme as regras §3) e `packages/hooks/**` (instância #3).

## Fora de escopo
I/O, spool, banco, Electron.

## Entrega
Relatório em `docs/techlead/relatorios/O1-BE-02a-lead-backend.md`. Resumo no formato do protocolo, até 40 linhas.
