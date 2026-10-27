# PLANO — <Nome do projeto>

| Versão | Data | Status | Responsável |
|---|---|---|---|
| 1.0 | AAAA-MM-DD | Rascunho / Aprovado / Em execução / Entregue | techlead |

## Changelog
- 1.0 — versão inicial a partir do questionário (`docs/techlead/questionario.md`).

---

## 1. Resumo executivo
<5–8 linhas: o que é, para quem, por que, como vamos construir, em quantas ondas.>

## 2. Contexto e objetivos
- Problema que resolvemos:
- Objetivo de negócio nº 1:
- Métricas de sucesso (com número e prazo): ex.: "taxa de conversão da landing ≥ 4 % em 60 dias".

## 3. Público e jornadas principais
| Persona | Objetivo | Jornada crítica (passo a passo) |
|---|---|---|

## 4. Escopo
- **MVP (dentro):**
- **Fora do MVP:**
- **Futuro (backlog):**

## 5. Requisitos funcionais
| ID | Requisito | Prioridade (Must/Should/Could) | Área |
|---|---|---|---|
| RF-01 | | | |

## 6. Requisitos não funcionais (com números)
| ID | Categoria | Requisito | Como verificar |
|---|---|---|---|
| RNF-01 | Performance | LCP p75 mobile < 2,5 s | Lighthouse CI + RUM |
| RNF-02 | Escala | Suportar <N> req/s com p95 < 200 ms | k6 |
| RNF-03 | Disponibilidade | 99,9 % mensal | SLO + alertas |
| RNF-04 | Segurança | OWASP ASVS L2, zero achados críticos/altos | Gate de segurança |
| RNF-05 | Acessibilidade | WCAG 2.2 AA | axe + revisão manual |
| RNF-06 | Custo | ≤ <valor>/mês até <N> usuários | Estimativa de infra |

## 7. Arquitetura
```mermaid
flowchart LR
  user[Usuário] --> cdn[CDN/Edge]
  cdn --> web[Web Next.js]
  web --> api[API NestJS]
  api --> db[(PostgreSQL)]
  api --> cache[(Redis)]
  api --> queue[[Filas]]
```
- Componentes e responsabilidades:
- Fluxos de dados principais:
- Integrações externas:

## 8. Stack e decisões
| Camada | Escolha | ADR |
|---|---|---|

## 9. Estrutura do repositório e ownership
<árvore de pastas + tabela de donos (ajustes em relação ao PROTOCOLO §12)>

## 10. Contratos entre áreas
| Contrato | Produtor | Consumidores | Onda em que fica pronto |
|---|---|---|---|

## 11. Estratégia de escala
- Estimativas de carga (média, pico, crescimento):
- Camadas de cache:
- Autoscaling (métricas, mínimos, máximos):
- Banco (pooling, réplicas, particionamento, retenção):
- Custo estimado por faixa de tráfego:

## 12. Segurança e LGPD
- Dados pessoais tratados e base legal:
- Autenticação e autorização:
- Principais ameaças (do threat model) e mitigação:

## 13. Estratégia de qualidade
- Níveis de teste por área:
- Fluxos críticos com E2E:
- Gates (o que bloqueia a entrega):

## 14. Ondas de execução
| Onda | Objetivo | Tarefas (IDs) | Leads | Depende de |
|---|---|---|---|---|
| 0 | Fundação | | | — |

## 15. Tarefas detalhadas
### O0-IN-01 — <título>
- Lead: lead-infra | Tipo: IMPLEMENTACAO
- Objetivo:
- Entregáveis:
- Critérios de aceite:
  - [ ]
- Escopo de arquivos:
- Depende de:

## 16. Leads não envolvidos
| Lead | Motivo |
|---|---|

## 17. Riscos e mitigação
| Risco | Probabilidade | Impacto | Mitigação | Dono |
|---|---|---|---|---|

## 18. Autorizações do usuário
- Commits locais: sim/não · Push/PR: sim/não · Deploy staging: sim/não · Deploy produção: sim/não · Gastos em cloud: limite

## 19. Premissas e questões em aberto
- Premissa:
- Em aberto (e quem decide):

## 20. Definição de pronto do projeto
- [ ] Todas as tarefas Must aprovadas pelos leads com evidência
- [ ] Gates de QA e segurança sem achados CRITICA/ALTA
- [ ] Verificação final na raiz passando (lint, typecheck, test, build, E2E)
- [ ] NFRs verificados (performance, carga, a11y)
- [ ] Documentação de execução local, deploy e runbook
