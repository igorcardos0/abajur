# Contratos entre Áreas

Contrato = artefato que uma área **publica** e outras **consomem**. Ninguém consome "de cabeça":
lê o arquivo do contrato. Ninguém altera contrato de outra área: pede ao techlead, que roteia ao dono.

---

## 1. Mapa de contratos

| Contrato | Produtor | Consumidores | Caminho | Formato |
|---|---|---|---|---|
| Plano mestre | techlead | todos | `docs/techlead/PLANO.md` | Markdown |
| Decisões de arquitetura | techlead | todos | `docs/techlead/adr/ADR-NNN-*.md` | MADR |
| Design tokens | lead-design | frontend, mobile | `packages/design-tokens/tokens.json` (+ builds em `dist/`) | W3C DTCG JSON |
| Guia de marca | lead-design | frontend, mobile, todos | `docs/design/brand-guide.md` | Markdown |
| Assets de marca | lead-design | frontend, mobile | `packages/brand-assets/{logos,icons,fonts,og}/` | SVG otimizado, WOFF2/OTF/TTF, PNG |
| Especificação de UX/UI | lead-design | frontend, mobile, qa | `docs/design/ux/*.md` (fluxos, wireframes, estados, `componentes.md`) | Markdown + Mermaid/SVG |
| Guia de ícones e tipografia | lead-design | frontend, mobile | `docs/design/icones.md`, `docs/design/tipografia.md` | Markdown |
| Modelo de dados | lead-dados | backend, qa | `docs/dados/modelo.md` + `packages/db/prisma/schema.prisma` | Markdown + Mermaid ERD + Prisma |
| Catálogo de eventos/analytics | lead-dados (com frontend) | frontend, mobile, backend | `docs/dados/eventos.md` | Markdown (tabela) |
| Definição de métricas e dicionário de dados | lead-dados | techlead, frontend, backend | `docs/dados/metricas.md`, `docs/dados/dicionario.md` | Markdown |
| Contrato da API | lead-backend | frontend, mobile, qa, seguranca | `docs/contratos/openapi.yaml` | OpenAPI 3.1 |
| Cliente da API | lead-backend | frontend, mobile | `packages/api-client/` | TypeScript gerado |
| Eventos assíncronos | lead-backend | dados, backend | `docs/contratos/eventos-async.md` (ou AsyncAPI) | Markdown/AsyncAPI |
| Plano de tracking | lead-frontend | dados, mobile | `docs/frontend/tracking-plan.md` | Markdown |
| Estratégia de renderização/cache | lead-frontend | infra | `docs/frontend/rotas.md` | Markdown |
| Catálogo de variáveis de ambiente | lead-infra | todos | `docs/infra/env.md` + `.env.example` | Markdown |
| Topologia e runbook | lead-infra | todos | `docs/infra/arquitetura.md`, `docs/infra/runbook.md` | Markdown + Mermaid |
| Processo de release mobile | lead-mobile | techlead, infra, qa | `docs/mobile/release.md` | Markdown |
| Threat model e requisitos de segurança | lead-seguranca | todos | `docs/seguranca/threat-model.md` (requisitos numa seção do mesmo arquivo) | Markdown (STRIDE) |
| Relatório de segurança | lead-seguranca | techlead | `docs/seguranca/relatorio-<data>.md` | Markdown |
| Estratégia e relatório de QA | lead-qa | techlead | `docs/qa/estrategia.md`, `docs/qa/relatorio-<data>.md` | Markdown |

---

## 2. Fluxo típico de dependências

```mermaid
flowchart LR
  TL[techlead: PLANO + ADRs] --> DS[design: tokens + marca + UX]
  TL --> DA[dados: modelo]
  TL --> SE[seguranca: threat model]
  TL --> IN0[infra: fundação do repo + CI]
  DA --> BE[backend: OpenAPI + API]
  SE --> BE
  DS --> FE[frontend]
  DS --> MO[mobile]
  BE --> FE
  BE --> MO
  FE --> QA[qa + seguranca: gates]
  MO --> QA
  BE --> QA
  QA --> IN[infra: deploy + autoscaling + carga]
```

---

## 3. Regras de mudança de contrato

1. Quem precisa da mudança escala ao techlead com: contrato, mudança desejada, motivo, impacto.
2. O techlead decide e envia tarefa ao **dono** do contrato.
3. Mudança incompatível (breaking) exige: versão nova (ex.: `/v2`, token renomeado com alias), lista de consumidores afetados e tarefa de migração para cada um.
4. O dono atualiza o artefato **e** registra a mudança no topo do arquivo (seção "Changelog").

---

## 4. Regras de formato

- **OpenAPI**: todo endpoint com `operationId`, schemas reutilizáveis em `components`, exemplos, respostas de erro RFC 9457, segurança declarada.
- **Tokens DTCG**: camadas `primitive` → `semantic` → `component`; consumidores usam só `semantic`/`component`.
- **Modelo de dados**: cada entidade com propósito, chaves, índices, volume estimado, política de retenção e classificação LGPD (pessoal / sensível / nenhum).
- **Eventos**: nome `objeto_acao` em snake_case (ex.: `lead_submitted`), propriedades tipadas, quem dispara, onde é consumido.
