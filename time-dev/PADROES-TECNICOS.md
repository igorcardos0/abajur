# Padrões Técnicos do Time

Padrões **default**. O `docs/techlead/PLANO.md` e os ADRs do projeto podem sobrescrever qualquer item — sempre com justificativa registrada.

---

## 1. Versões e documentação

- Use a **versão estável atual** de cada ferramenta. Antes de fixar versão ou usar uma API, confirme:
  `npm view <pacote> version`, changelog oficial ou documentação via context7 (quando autorizado).
- Em projeto existente, **respeite as versões já instaladas** e leia a documentação daquela versão
  (ex.: o modelo de cache do Next.js muda entre majors).
- Nunca invente flags, opções ou APIs. Se não conseguir confirmar, diga no relatório.

---

## 2. Stack padrão por área

| Área | Default | Alternativas aceitas (com ADR) |
|---|---|---|
| Web | Next.js (App Router, RSC, Server Actions), TypeScript, Tailwind CSS, shadcn/ui (Radix), Motion, next-intl, React Hook Form + Zod | Astro (sites 100% estáticos de conteúdo), Remix/React Router |
| API | NestJS (adapter Fastify), TypeScript, Prisma, PostgreSQL, Redis, BullMQ, OpenAPI via `@nestjs/swagger`, Pino, OpenTelemetry | Drizzle, GraphQL (code-first), gRPC entre serviços |
| Dados | PostgreSQL + PgBouncer, réplicas de leitura, particionamento; Debezium/Kafka (ou Redpanda) para CDC; dbt; Dagster; ClickHouse | Airflow, BigQuery, Snowflake, Iceberg em S3 |
| Infra | Docker, AWS, Terraform/OpenTofu, Cloudflare (DNS/CDN/WAF), GitHub Actions; ECS Fargate (escala média) ou EKS + Karpenter + KEDA (escala alta); Vercel para sites Next.js | GCP (Cloud Run/GKE), Fly.io, Railway (protótipos) |
| Observabilidade | OpenTelemetry → Grafana (Prometheus/Loki/Tempo) ou Grafana Cloud; Sentry para erros | Datadog, New Relic |
| Design | SVG autoral, tokens no formato W3C DTCG, Style Dictionary, SVGO, fonttools/fontmake, Figma (MCP), Canva (MCP) | — |
| QA | Vitest, Testing Library, Supertest, Testcontainers, Playwright, axe-core, k6, Lighthouse CI, Maestro (mobile) | Jest, Cypress, Artillery, Detox |
| Segurança | Semgrep, CodeQL, gitleaks, Trivy, OSV-Scanner/`pnpm audit`, Checkov, OWASP ZAP, helmet, CSP estrita | Snyk, SonarQube |
| Mobile | Expo (dev client) + Expo Router, React Native, TypeScript, TanStack Query, MMKV/expo-sqlite, expo-secure-store, Reanimated, FlashList, EAS Build/Submit/Update, Sentry | React Native CLI (bare) |
| Monorepo | pnpm workspaces + Turborepo | Nx |

---

## 3. Estrutura padrão de repositório

Produto com mais de uma aplicação → monorepo:

```
.
├── apps/
│   ├── web/              # Next.js
│   ├── api/              # NestJS
│   └── mobile/           # Expo
├── packages/
│   ├── design-tokens/    # tokens DTCG + build (CSS vars, Tailwind, RN theme)
│   ├── brand-assets/     # logos, ícones SVG, fontes
│   ├── ui/               # componentes web compartilhados
│   ├── api-client/       # cliente tipado gerado do OpenAPI
│   ├── db/               # schema Prisma, migrations, seeds
│   └── config/           # eslint, tsconfig, prettier compartilhados
├── data/                 # pipelines, dbt, orquestração
├── infra/                # terraform, helm/k8s, scripts de deploy
├── tests/
│   ├── e2e/              # Playwright
│   └── load/             # k6
├── docs/
│   ├── techlead/  contratos/  design/  dados/  qa/  seguranca/  infra/
├── .github/workflows/
├── turbo.json  pnpm-workspace.yaml  package.json  .env.example
```

Projeto simples (ex.: um site institucional só) → app Next.js único na raiz, mantendo `docs/` e `tests/`.

---

## 4. Convenções gerais

- **TypeScript `strict: true`** em tudo. Sem `any` implícito; `any` explícito só com comentário justificando.
- **Código, identificadores, nomes de arquivo e commits em inglês.** Documentação, relatórios e textos do produto no idioma do usuário (padrão PT-BR).
- Nomes: arquivos `kebab-case`, componentes React `PascalCase`, variáveis/funções `camelCase`, constantes `SCREAMING_SNAKE_CASE`, tabelas/colunas `snake_case`.
- ESLint + Prettier configurados em `packages/config`. Zero warnings novos.
- **Validação de ambiente**: toda variável de ambiente é validada no boot (Zod) e documentada em `.env.example` e `docs/infra/env.md`.
- **Validação de entrada** em toda fronteira (HTTP, filas, webhooks, formulários) com schema (Zod / class-validator).
- Erros: nunca engolir exceção; logar com contexto; responder ao cliente sem vazar detalhes internos.
- Sem dependência nova sem necessidade clara; prefira a biblioteca já usada no projeto.
- Funções pequenas, módulos coesos, sem código morto, sem `console.log` esquecido.

---

## 5. Padrões de API

- REST com recursos no plural, versionamento por caminho (`/v1`), JSON `camelCase`.
- **OpenAPI é a fonte da verdade** (`docs/contratos/openapi.yaml`), contract-first para APIs consumidas por web/mobile.
- Erros no formato **RFC 9457** (`application/problem+json`): `type`, `title`, `status`, `detail`, `instance`, `code`, `errors[]`.
- Paginação **por cursor** (`?cursor=&limit=`) em listas que crescem; limite máximo de página definido.
- `Idempotency-Key` obrigatório em POST que cria recurso financeiro, pedido ou envio de mensagem.
- Cabeçalhos: `X-Request-Id` propagado; `RateLimit-*` em endpoints públicos.
- Datas em ISO 8601 UTC; dinheiro em inteiro (centavos) + moeda; IDs públicos não sequenciais (UUIDv7/ULID).
- Timeouts explícitos em toda chamada de saída; retries só em operações idempotentes, com backoff e jitter.

---

## 6. Escalabilidade — checklist universal

Cada lead aplica a parte que lhe cabe:

**Aplicação**
- [ ] Serviços **stateless** (sessão em Redis/JWT, arquivos em object storage) → escala horizontal.
- [ ] Health (`/health/live`, `/health/ready`) e **graceful shutdown**.
- [ ] Trabalho lento/pesado fora do request (filas/jobs); request responde rápido.
- [ ] Timeouts, retries com backoff, circuit breaker em dependências externas.
- [ ] Limites: rate limiting, tamanho de payload, paginação obrigatória.

**Cache (de fora para dentro)**
- [ ] CDN/edge para estáticos e páginas (`s-maxage` + `stale-while-revalidate`).
- [ ] Renderização estática/ISR para páginas públicas; dinâmico só onde precisa.
- [ ] Cache de aplicação em Redis com TTL e invalidação definida; proteção contra stampede.

**Dados**
- [ ] Índices para todas as consultas quentes (verificado com `EXPLAIN ANALYZE`).
- [ ] Connection pooling (PgBouncer/Prisma Accelerate ou equivalente).
- [ ] Leituras pesadas em réplica; analytics fora do banco transacional.
- [ ] Migrations compatíveis com zero downtime (expand → migrate → contract).
- [ ] Estratégia para tabelas que crescem sem limite (particionamento, retenção, arquivamento).

**Infra**
- [ ] Autoscaling por CPU/memória **e** por métrica de negócio/fila (KEDA) com mínimos e máximos definidos.
- [ ] Multi-AZ para estado; backups testados; RPO/RTO definidos.
- [ ] Teste de carga com o pico esperado × 2 antes de lançamento.
- [ ] Custos estimados por faixa de tráfego.

---

## 7. Metas de performance (NFR default)

| Métrica | Meta |
|---|---|
| LCP (p75, mobile) | < 2,5 s (landing: < 2,0 s) |
| INP (p75) | < 200 ms |
| CLS (p75) | < 0,1 |
| Lighthouse mobile (Perf/A11y/BP/SEO) | ≥ 90 em todas (landing: ≥ 95 em Perf) |
| JS de primeira carga (landing) | < 170 KB gzip |
| API leitura p95 / p99 | < 200 ms / < 500 ms |
| API escrita p95 | < 500 ms |
| Taxa de erro 5xx | < 0,1 % |
| Disponibilidade | ≥ 99,9 % (ajustar conforme o plano) |
| App mobile cold start (Android médio) | < 2 s |

---

## 8. Segurança base

- OWASP ASVS nível 2 como referência; OWASP Top 10 (web e API) como checklist mínimo.
- Autenticação por provedor consolidado ou biblioteca auditada; senhas com Argon2id; MFA disponível para admins.
- Autorização verificada **no servidor** em todo recurso (sem IDOR); RBAC/ABAC explícito.
- Segredos em secret manager / variáveis de ambiente; nunca no repositório.
- Cabeçalhos: HSTS, CSP estrita, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, `frame-ancestors`.
- CORS com allowlist explícita. Cookies `HttpOnly`, `Secure`, `SameSite`.
- **LGPD**: mapear dados pessoais, base legal, consentimento para tracking, retenção e direito de exclusão.
- Dependências auditadas no CI; imagens escaneadas; IaC escaneado.

---

## 9. Acessibilidade

- **WCAG 2.2 AA**: contraste ≥ 4,5:1 (texto) / 3:1 (componentes), navegação por teclado, foco visível,
  landmarks e hierarquia de headings corretas, `alt` em imagens, rótulos em campos, `prefers-reduced-motion` respeitado,
  alvos de toque ≥ 44×44 px no mobile.
- Zero violações "serious"/"critical" no axe.

---

## 10. Testes

- Pirâmide: muitos unitários → integração → poucos E2E nos fluxos críticos (conversão, cadastro, pagamento, login).
- Lógica de domínio ≥ 80 % de cobertura de linhas; o importante é cobrir regras e bordas, não o número.
- Testes determinísticos (sem dependência de horário, ordem ou rede externa); Testcontainers para banco/Redis.
- Todo bug corrigido ganha um teste que falhava antes.

---

## 11. Observabilidade

- Logs estruturados em JSON com `requestId`, `userId` (quando houver), nível e contexto — sem dados pessoais sensíveis.
- Traces distribuídos (OpenTelemetry) entre web → api → filas → banco.
- Métricas RED (rate, errors, duration) por endpoint e USE por recurso; SLOs com alertas de burn rate.
- Erros de front, back e mobile no Sentry com source maps e release.

---

## 12. Git e entrega

- Branches `feat/…`, `fix/…`, `chore/…`. Commits no padrão **Conventional Commits**.
- Commit, push e PR **somente com autorização do usuário** (ver PROTOCOLO §10).
- CI mínimo: install → lint → typecheck → test → build → scans de segurança.

---

## 13. Definição de Pronto (DoD)

Uma tarefa só está pronta quando:
1. Critérios de aceite do briefing verificados com evidência.
2. Lint, typecheck, testes e build passam.
3. Testes novos cobrem o comportamento novo.
4. Checklist de escalabilidade da área aplicado.
5. Sem segredos, entradas validadas, autorização no servidor.
6. Acessibilidade AA (quando há interface).
7. Contratos e documentação atualizados (`.env.example`, README da app, docs da área).
8. Relatório escrito em `docs/techlead/relatorios/`.
