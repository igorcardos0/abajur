import type { Scenario, SubTask } from '../model.ts';
import { gitStatus, ps, sh, under } from './helpers.ts';

/**
 * Medium product (25 team agents, 4 waves): online ordering for a fictitious bistro.
 * O1 design || dados · O2 backend || frontend · O3 segurança · O4 QA. Covers: AskUserQuestion rounds (`question`),
 * a PermissionRequest + Notification(permission_prompt), auto-compaction of the main thread (internal summarizer
 * agent), visitors (Explore in background with `<task-notification>`, and Explore in foreground), user actions
 * (message queued/delivered, pause/resume), a correction by lead-backend and masked data.
 */
const api = (cmd: string): string => `pnpm --filter @bistro/api ${cmd}`;
const web = (cmd: string): string => `pnpm --filter @bistro/web ${cmd}`;

function sub(s: Omit<SubTask, 'report'> & { summary: string }): SubTask {
  const { summary, ...rest } = s;
  return { ...rest, report: { status: 'CONCLUIDO', summary } };
}

export const produtoMedio: Scenario = {
  name: 'produto-medio',
  description:
    'Pedidos online de um bistrô fictício: 25 agentes do time, 4 ondas, visitantes, compactação.',
  defaultSeed: 202,
  project: 'bistro-pedidos',
  start: '2026-10-20T11:30:00.000Z',
  gitBranch: 'main',
  redactVersion: '0.0.0-fixture+000000000000',
  subCycles: 12,
  initialPrompt:
    '/techlead Quero um sistema de pedidos online para o Bistrô Ponto (fictício): cardápio, carrinho, pagamento na entrega, painel da cozinha e relatórios. Web + API + banco.',
  approvalPrompt: 'Aprovado. Pode seguir com as 4 ondas.',
  visitorsBeforePlan: [
    {
      agentType: 'Explore',
      description: 'Mapear o repositório existente',
      prompt:
        'Liste a estrutura do repositório, a stack em uso e o que já existe de API e banco. Somente leitura.',
      background: true,
      reads: [
        'package.json',
        'pnpm-workspace.yaml',
        'apps/api/package.json',
        'apps/web/package.json',
        'README.md',
        'packages/db/package.json',
      ],
      searches: 4,
      result:
        'Monorepo pnpm com apps/web (Next.js), apps/api (vazio) e packages/db (Prisma, sem modelos). Sem testes E2E.',
    },
    {
      agentType: 'Explore',
      description: 'Levantar integrações citadas no README',
      prompt:
        'Procure no repositório menções a pagamento, impressão de pedidos e notificações. Somente leitura.',
      background: false,
      reads: ['README.md', 'docs/integracoes.md'],
      searches: 3,
      result:
        'README cita impressora térmica na cozinha e WhatsApp para avisos; nenhuma integração implementada.',
    },
  ],
  questionnaire: [
    [
      {
        question: 'Quais formas de pagamento na v1?',
        header: 'Pagamento',
        options: ['Só na entrega', 'Pix + entrega', 'Cartão online'],
        answer: 'Só na entrega',
      },
      {
        question: 'Quantos pedidos por dia no pico?',
        header: 'Volume',
        options: ['Até 200', '200–1.000', 'Mais de 1.000'],
        answer: '200–1.000',
      },
      {
        question: 'A cozinha usa tablet ou impressora?',
        header: 'Cozinha',
        options: ['Tablet', 'Impressora térmica', 'Os dois'],
        answer: 'Os dois',
      },
    ],
    [
      {
        question: 'Precisa de login de cliente?',
        header: 'Contas',
        options: ['Sim, e-mail e senha', 'Só telefone', 'Sem login'],
        answer: 'Só telefone',
      },
      {
        question: 'Onde hospedar?',
        header: 'Hospedagem',
        options: ['VPS', 'PaaS', 'Ainda não sei'],
        answer: 'PaaS',
      },
    ],
    [
      {
        question: 'Relatórios necessários na v1?',
        header: 'Relatórios',
        options: ['Vendas por dia', 'Itens mais pedidos', 'Os dois'],
        answer: 'Os dois',
      },
      {
        question: 'Prazo da primeira versão?',
        header: 'Prazo',
        options: ['2 semanas', '1 mês', 'Sem prazo'],
        answer: '1 mês',
      },
    ],
    [
      {
        question: 'Acessibilidade alvo?',
        header: 'A11y',
        options: ['WCAG 2.2 AA', 'Sem meta'],
        answer: 'WCAG 2.2 AA',
      },
      {
        question: 'Pode usar Redis para filas e cache?',
        header: 'Infra',
        options: ['Sim', 'Não'],
        answer: 'Sim',
      },
    ],
  ],
  planFiles: [
    'docs/techlead/questionario.md',
    'docs/techlead/PLANO.md',
    ...under('docs/techlead/adr', [
      'ADR-001-monorepo.md',
      'ADR-002-api-fastify.md',
      'ADR-003-postgres-prisma.md',
      'ADR-004-filas-redis.md',
    ]),
    'docs/contratos/openapi.yaml',
    'docs/techlead/status.md',
  ],
  compactAfterWave: 2,
  waves: [
    {
      id: 'O1',
      title: 'Design e modelo de dados',
      tasks: [
        {
          lead: 'lead-design',
          taskId: 'O1-DS-01',
          title: 'Identidade, ícones e UX do pedido',
          type: 'ESPECIFICACAO',
          reads: [
            'docs/techlead/questionario.md',
            'docs/design/README.md',
            'docs/techlead/PLANO.md',
          ],
          groups: [
            [
              sub({
                agent: 'design-marca-artes',
                cycleCommand: 'pnpm --filter @bistro/design-tokens exec vitest run',
                taskId: 'O1-DS-01.1',
                title: 'Marca e tokens',
                reads: [
                  'docs/techlead/PLANO.md',
                  'docs/techlead/questionario.md',
                  'packages/design-tokens/package.json',
                  'packages/design-tokens/README.md',
                ],
                writes: [
                  ...under('packages/design-tokens/src', [
                    'tokens.json',
                    'tokens.css',
                    'index.ts',
                    'cores.ts',
                    'tipografia.ts',
                    'espacos.ts',
                    'contrast.test.ts',
                  ]),
                  ...under('packages/brand-assets', [
                    'logo.svg',
                    'logo-mono.svg',
                    'favicon.svg',
                    'og-image.svg',
                    'ilustracao-vazio.svg',
                  ]),
                  'docs/design/marca.md',
                ],
                edits: [
                  'packages/design-tokens/package.json',
                  'packages/design-tokens/README.md',
                  'packages/design-tokens/src/index.ts',
                ],
                searches: 3,
                shell: [gitStatus],
                verify: [
                  sh(
                    'pnpm --filter @bistro/design-tokens build',
                    'Build dos tokens',
                    'medium',
                    'ok',
                  ),
                  sh('pnpm --filter @bistro/design-tokens test', 'Contraste', 'slow', '24/24 AA'),
                ],
                summary:
                  'Paleta, tipografia e espaçamentos com contraste AA; logo e ilustrações em SVG.',
              }),
              sub({
                agent: 'design-icones-fontes',
                cycleCommand: 'pnpm --filter @bistro/brand-assets exec svgo --dry-run',
                taskId: 'O1-DS-01.2',
                title: 'Ícones e fontes',
                reads: [
                  'docs/techlead/PLANO.md',
                  'packages/brand-assets/README.md',
                  'docs/design/README.md',
                ],
                writes: [
                  ...under('packages/brand-assets/icons', [
                    'carrinho.svg',
                    'prato.svg',
                    'cozinha.svg',
                    'entrega.svg',
                    'relogio.svg',
                    'alerta.svg',
                    'mais.svg',
                    'menos.svg',
                    'lixeira.svg',
                  ]),
                  'packages/brand-assets/icons/index.ts',
                  'packages/brand-assets/fonts/LICENSE.md',
                  'docs/design/icones.md',
                ],
                edits: ['packages/brand-assets/package.json', 'packages/brand-assets/README.md'],
                searches: 3,
                webFetch: ['https://fonts.google.com/knowledge/using_type/choosing_a_type_family'],
                verify: [
                  sh(
                    'pnpm --filter @bistro/brand-assets lint:svg',
                    'SVGO em modo check',
                    'medium',
                    '12 files ok',
                  ),
                ],
                summary:
                  '12 ícones em grade de 24 px com título acessível; fonte de licença OFL documentada.',
              }),
              sub({
                agent: 'design-ux-ui',
                taskId: 'O1-DS-01.3',
                title: 'UX do cardápio ao pedido',
                reads: [
                  'docs/techlead/PLANO.md',
                  'docs/techlead/questionario.md',
                  'docs/design/README.md',
                  'docs/integracoes.md',
                ],
                writes: under('docs/design/ux', [
                  'jornada-cliente.md',
                  'wireframe-cardapio.md',
                  'wireframe-carrinho.md',
                  'wireframe-cozinha.md',
                  'wireframe-relatorios.md',
                  'estados-pedido.md',
                  'acessibilidade.md',
                  'microcopy.md',
                  'responsivo.md',
                  'componentes.md',
                  'erros-e-vazios.md',
                ]),
                edits: ['docs/design/README.md', 'docs/design/glossario.md'],
                searches: 4,
                shell: [
                  ps(
                    'Get-ChildItem docs\\design\\ux | Measure-Object',
                    'Conta os wireframes',
                    'Count    : 11',
                  ),
                ],
                verify: [
                  sh(
                    'pnpm exec markdownlint docs/design',
                    'Lint dos documentos',
                    'medium',
                    '0 errors',
                  ),
                ],
                webFetch: ['https://www.w3.org/WAI/WCAG22/quickref/'],
                summary:
                  'Jornada completa, 5 wireframes, estados do pedido e checklist WCAG 2.2 AA.',
              }),
            ],
          ],
          review: [
            sh('pnpm --filter @bistro/design-tokens test', 'Contraste (lead)', 'slow', '24/24 AA'),
          ],
          report: {
            status: 'APROVADO',
            summary: 'Design pronto para o frontend; tokens e ícones publicados.',
          },
        },
        {
          lead: 'lead-dados',
          taskId: 'O1-DA-01',
          title: 'Modelo de dados e métricas',
          type: 'ESPECIFICACAO',
          reads: [
            'docs/techlead/questionario.md',
            'docs/contratos/openapi.yaml',
            'docs/techlead/PLANO.md',
          ],
          groups: [
            [
              sub({
                agent: 'dados-modelagem',
                cycleCommand: 'pnpm --filter @bistro/db exec vitest run',
                taskId: 'O1-DA-01.1',
                title: 'Schema e migrations',
                reads: [
                  'docs/contratos/openapi.yaml',
                  'docs/techlead/PLANO.md',
                  'packages/db/package.json',
                  'packages/db/prisma/schema.prisma',
                ],
                writes: [
                  ...under('packages/db/prisma/migrations/0001_init', ['migration.sql']),
                  ...under('packages/db/prisma/migrations/0002_indices', ['migration.sql']),
                  ...under('packages/db/src', ['client.ts', 'index.ts', 'seed.ts', 'factories.ts']),
                  ...under('docs/dados', ['modelo.md', 'indices.md', 'retencao.md', 'volumes.md']),
                ],
                edits: [
                  'packages/db/prisma/schema.prisma',
                  'packages/db/package.json',
                  'packages/db/README.md',
                ],
                searches: 3,
                shell: [
                  sh(
                    'pnpm --filter @bistro/db exec prisma format',
                    'Formata o schema',
                    'quick',
                    'Formatted prisma/schema.prisma',
                  ),
                ],
                verify: [
                  sh(
                    'pnpm --filter @bistro/db exec prisma validate',
                    'Valida o schema',
                    'medium',
                    'The schema is valid',
                  ),
                  sh('pnpm --filter @bistro/db test', 'Testes do pacote db', 'slow', '18 passed'),
                ],
                summary:
                  '9 entidades (pedido, item, cardápio, cliente por telefone...), índices por (status, criado_em) e seed.',
              }),
              sub({
                agent: 'dados-pipelines',
                cycleCommand: 'pnpm --filter @bistro/db exec vitest run',
                taskId: 'O1-DA-01.2',
                title: 'Eventos e agregados diários',
                reads: [
                  'docs/dados/modelo.md',
                  'docs/techlead/PLANO.md',
                  'packages/db/prisma/schema.prisma',
                ],
                writes: [
                  ...under('packages/db/src/agregados', [
                    'vendas-por-dia.ts',
                    'itens-mais-pedidos.ts',
                    'job.ts',
                    'job.test.ts',
                    'sql.ts',
                  ]),
                  ...under('docs/dados', ['eventos.md', 'agregados.md', 'reprocessamento.md']),
                ],
                edits: ['packages/db/src/index.ts', 'packages/db/package.json'],
                searches: 3,
                verify: [
                  sh(
                    'pnpm --filter @bistro/db test -- agregados',
                    'Testes dos agregados',
                    'slow',
                    '11 passed',
                  ),
                ],
                summary:
                  'Agregados diários idempotentes por data, com reprocessamento por intervalo.',
              }),
              sub({
                agent: 'dados-warehouse-qualidade',
                cycleCommand: 'pnpm --filter @bistro/db exec vitest run',
                taskId: 'O1-DA-01.3',
                title: 'Qualidade de dados e métricas',
                reads: [
                  'docs/dados/modelo.md',
                  'docs/dados/eventos.md',
                  'docs/techlead/questionario.md',
                ],
                writes: [
                  ...under('packages/db/src/qualidade', [
                    'regras.ts',
                    'regras.test.ts',
                    'relatorio.ts',
                  ]),
                  ...under('docs/dados', ['metricas.md', 'qualidade.md', 'dicionario.md']),
                ],
                edits: ['docs/dados/modelo.md', 'packages/db/src/index.ts'],
                searches: 2,
                verify: [
                  sh(
                    'pnpm --filter @bistro/db test -- qualidade',
                    'Testes de qualidade',
                    'slow',
                    '9 passed',
                  ),
                ],
                summary:
                  'Definição oficial das métricas (ticket médio, tempo de preparo) e 12 regras de qualidade.',
              }),
            ],
          ],
          review: [sh('pnpm --filter @bistro/db test', 'Testes do db (lead)', 'slow', '38 passed')],
          report: {
            status: 'APROVADO',
            summary: 'Modelo, agregados e métricas prontos; contrato do banco publicado.',
          },
        },
      ],
    },
    {
      id: 'O2',
      title: 'API e web',
      tasks: [
        {
          lead: 'lead-backend',
          taskId: 'O2-BE-01',
          title: 'API de pedidos',
          type: 'IMPLEMENTACAO',
          reads: [
            'docs/contratos/openapi.yaml',
            'docs/dados/modelo.md',
            'docs/techlead/adr/ADR-004-filas-redis.md',
          ],
          interventions: [
            {
              type: 'message',
              beforeCall: 9,
              text: 'Prefira paginação por cursor nas listagens de pedidos.',
            },
          ],
          groups: [
            [
              sub({
                agent: 'backend-api',
                cycleCommand: 'pnpm --filter @bistro/api exec vitest run',
                taskId: 'O2-BE-01.1',
                title: 'Rotas e validação',
                reads: [
                  'docs/contratos/openapi.yaml',
                  'docs/dados/modelo.md',
                  'apps/api/package.json',
                  'apps/api/src/server.ts',
                ],
                writes: [
                  ...under('apps/api/src/modules/pedidos', [
                    'pedidos.routes.ts',
                    'pedidos.schemas.ts',
                    'pedidos.service.ts',
                    'pedidos.routes.test.ts',
                  ]),
                  ...under('apps/api/src/modules/cardapio', [
                    'cardapio.routes.ts',
                    'cardapio.schemas.ts',
                    'cardapio.service.ts',
                    'cardapio.routes.test.ts',
                  ]),
                  ...under('apps/api/src/plugins', ['erros.ts', 'rate-limit.ts']),
                ],
                edits: [
                  'apps/api/src/server.ts',
                  'apps/api/package.json',
                  'docs/contratos/openapi.yaml',
                ],
                searches: 3,
                shell: [gitStatus, sh(api('typecheck'), 'Typecheck da API', 'medium', 'ok')],
                verify: [
                  sh(api('lint'), 'Lint da API', 'medium', 'ok'),
                  sh(api('test'), 'Testes da API', 'slow', '46 passed'),
                ],
                summary: 'Rotas de cardápio e pedidos com zod, erros RFC 9457 e rate limit.',
              }),
              sub({
                agent: 'backend-dados-cache',
                cycleCommand: 'pnpm --filter @bistro/api exec vitest run',
                taskId: 'O2-BE-01.2',
                title: 'Repositórios e cache',
                reads: [
                  'docs/dados/modelo.md',
                  'packages/db/prisma/schema.prisma',
                  'apps/api/.env',
                  'apps/api/src/modules/pedidos/pedidos.service.ts',
                ],
                readContent: {
                  'apps/api/.env':
                    'DATABASE_URL=postgresql://bistro:[REDACTED:senha]@localhost:5432/bistro\nREDIS_URL=redis://localhost:6379\n',
                },
                writes: [
                  ...under('apps/api/src/modules/pedidos/infra', [
                    'pedidos.repository.ts',
                    'pedidos.repository.test.ts',
                    'paginacao.ts',
                  ]),
                  ...under('apps/api/src/modules/cardapio/infra', [
                    'cardapio.repository.ts',
                    'cardapio.cache.ts',
                    'cardapio.cache.test.ts',
                  ]),
                  ...under('apps/api/src/infra', ['prisma.ts', 'redis.ts']),
                ],
                edits: ['apps/api/src/server.ts', 'apps/api/package.json'],
                searches: 3,
                verify: [
                  sh(
                    api('test -- infra'),
                    'Testes de integração (Testcontainers)',
                    'slow',
                    '21 passed',
                  ),
                ],
                summary:
                  'Repositórios Prisma com paginação por cursor, cache-aside do cardápio com invalidação por evento.',
              }),
              sub({
                agent: 'backend-async-integracoes',
                cycleCommand: 'pnpm --filter @bistro/api exec vitest run',
                taskId: 'O2-BE-01.3',
                title: 'Fila da cozinha e avisos',
                reads: [
                  'docs/techlead/adr/ADR-004-filas-redis.md',
                  'docs/integracoes.md',
                  'apps/api/package.json',
                ],
                writes: [
                  ...under('apps/api/src/modules/cozinha', [
                    'fila.ts',
                    'worker.ts',
                    'impressora.ts',
                    'worker.test.ts',
                  ]),
                  ...under('apps/api/src/modules/avisos', ['whatsapp.ts', 'whatsapp.test.ts']),
                  'docker-compose.yml',
                  'docs/backend/filas.md',
                ],
                edits: ['apps/api/src/server.ts', 'apps/api/package.json'],
                searches: 2,
                shell: [
                  sh(
                    'docker compose up -d redis',
                    'Sobe o Redis local',
                    'medium',
                    'Container bistro-redis-1  Started',
                    { permission: true },
                  ),
                ],
                verify: [sh(api('test -- cozinha avisos'), 'Testes da fila', 'slow', '14 passed')],
                summary:
                  'Fila BullMQ da cozinha com retry e DLQ; impressão térmica e aviso por WhatsApp atrás de interface.',
              }),
            ],
          ],
          review: [
            sh(api('test'), 'Testes da API (lead)', 'slow', '81 passed'),
            sh(api('build'), 'Build da API', 'medium', 'ok'),
          ],
          correction: {
            edits: ['apps/api/src/modules/pedidos/infra/pedidos.repository.ts'],
            verify: [
              sh(api('test -- pedidos'), 'Testes de pedidos após a correção', 'slow', '19 passed'),
            ],
          },
          report: {
            status: 'APROVADO',
            summary: 'API completa; corrigido pelo lead: limite máximo da paginação (take ≤ 100).',
          },
        },
        {
          lead: 'lead-frontend',
          taskId: 'O2-FE-01',
          title: 'Web do cliente e da cozinha',
          type: 'IMPLEMENTACAO',
          reads: [
            'docs/design/ux/jornada-cliente.md',
            'docs/contratos/openapi.yaml',
            'docs/design/marca.md',
          ],
          groups: [
            [
              sub({
                agent: 'frontend-ui',
                cycleCommand: 'pnpm --filter @bistro/web exec vitest run',
                taskId: 'O2-FE-01.1',
                title: 'Telas do cliente e da cozinha',
                reads: [
                  'docs/design/ux/wireframe-cardapio.md',
                  'docs/design/ux/wireframe-carrinho.md',
                  'docs/design/ux/wireframe-cozinha.md',
                  'packages/design-tokens/src/tokens.css',
                  'apps/web/app/layout.tsx',
                ],
                writes: [
                  ...under('apps/web/app', [
                    'cardapio/page.tsx',
                    'carrinho/page.tsx',
                    'pedido/[id]/page.tsx',
                    'cozinha/page.tsx',
                  ]),
                  ...under('apps/web/components', [
                    'ItemCardapio.tsx',
                    'Carrinho.tsx',
                    'ResumoPedido.tsx',
                    'FilaCozinha.tsx',
                    'StatusPedido.tsx',
                  ]),
                  ...under('apps/web/components/__tests__', [
                    'Carrinho.test.tsx',
                    'FilaCozinha.test.tsx',
                  ]),
                  'apps/web/lib/api.ts',
                ],
                edits: [
                  'apps/web/app/layout.tsx',
                  'apps/web/app/globals.css',
                  'apps/web/package.json',
                ],
                searches: 4,
                interventions: [{ type: 'pause', beforeCall: 14, holdMs: 95_000 }],
                shell: [gitStatus, sh(web('typecheck'), 'Typecheck do web', 'medium', 'ok')],
                verify: [
                  sh(web('lint'), 'Lint do web', 'medium', 'ok'),
                  sh(web('test'), 'Testes do web', 'slow', '37 passed'),
                ],
                summary:
                  'Cardápio, carrinho, acompanhamento e fila da cozinha com atualização a cada 5 s.',
              }),
              sub({
                agent: 'frontend-performance-seo',
                cycleCommand:
                  'pnpm --filter @bistro/web exec tsc --noEmit -p . --listFilesOnly | grep',
                taskId: 'O2-FE-01.2',
                title: 'Performance e SEO',
                reads: [
                  'apps/web/next.config.ts',
                  'apps/web/app/layout.tsx',
                  'docs/techlead/PLANO.md',
                ],
                writes: [
                  ...under('apps/web/app', [
                    'sitemap.ts',
                    'robots.ts',
                    'manifest.ts',
                    'opengraph-image.tsx',
                  ]),
                  'apps/web/lighthouserc.json',
                  'docs/frontend/performance.md',
                ],
                edits: ['apps/web/next.config.ts', 'apps/web/package.json'],
                searches: 2,
                webFetch: ['https://nextjs.org/docs/app/building-your-application/caching'],
                verify: [
                  sh(web('build'), 'Build do web', 'slow', 'ok'),
                  sh(
                    web('exec lhci autorun'),
                    'Lighthouse CI',
                    'slow',
                    'LCP 2.1 s · Performance 94',
                  ),
                ],
                summary: 'Cache de rota do cardápio, imagens otimizadas e metadados; LCP 2,1 s.',
              }),
              sub({
                agent: 'frontend-cro-analytics',
                cycleCommand: 'pnpm --filter @bistro/web exec vitest run',
                taskId: 'O2-FE-01.3',
                title: 'Funil do pedido',
                reads: [
                  'docs/design/ux/jornada-cliente.md',
                  'docs/techlead/questionario.md',
                  'apps/web/lib/api.ts',
                ],
                writes: [
                  ...under('apps/web/lib', ['funil.ts', 'eventos.ts', 'funil.test.ts']),
                  'docs/frontend/funil.md',
                ],
                edits: ['apps/web/package.json'],
                searches: 2,
                verify: [sh(web('test -- funil'), 'Testes do funil', 'slow', '8 passed')],
                summary:
                  'Eventos do funil cardápio → carrinho → pedido, sem cookies, com plano de experimento.',
              }),
            ],
          ],
          review: [
            sh(web('lint'), 'Lint (lead)', 'medium', 'ok'),
            sh(web('build'), 'Build (lead)', 'slow', 'ok'),
          ],
          report: {
            status: 'APROVADO',
            summary: 'Web do cliente e da cozinha completa; LCP 2,1 s.',
          },
        },
      ],
    },
    {
      id: 'O3',
      title: 'Segurança',
      tasks: [
        {
          lead: 'lead-seguranca',
          taskId: 'O3-SE-01',
          title: 'Revisão de segurança',
          type: 'REVISAO',
          reads: ['docs/techlead/PLANO.md', 'docs/contratos/openapi.yaml', 'docs/dados/modelo.md'],
          groups: [
            [
              sub({
                agent: 'seguranca-codigo',
                taskId: 'O3-SE-01.1',
                title: 'Revisão de código',
                reads: [
                  'apps/api/src/modules/pedidos/pedidos.routes.ts',
                  'apps/api/src/modules/pedidos/pedidos.schemas.ts',
                  'apps/api/src/plugins/erros.ts',
                  'apps/web/lib/api.ts',
                  'apps/api/src/modules/cardapio/cardapio.routes.ts',
                ],
                writes: under('docs/seguranca', ['revisao-codigo.md', 'achados.md', 'semgrep.md']),
                edits: [],
                searches: 5,
                missingRead: 'apps/api/src/modules/auth/auth.routes.ts',
                shell: [
                  sh(
                    'pnpm dlx semgrep --config p/typescript apps',
                    'Semgrep',
                    'slow',
                    '0 findings (ERROR)',
                  ),
                ],
                verify: [],
                summary:
                  'Sem injeção nem XSS; 2 achados MEDIA (headers de segurança, limite de payload).',
              }),
              sub({
                agent: 'seguranca-auth-dados',
                taskId: 'O3-SE-01.2',
                title: 'Autenticação por telefone e dados pessoais',
                reads: [
                  'docs/dados/modelo.md',
                  'docs/techlead/questionario.md',
                  'apps/api/src/modules/pedidos/pedidos.service.ts',
                  'docs/dados/retencao.md',
                ],
                writes: under('docs/seguranca', ['auth-telefone.md', 'lgpd.md', 'retencao.md']),
                edits: ['docs/seguranca/achados.md'],
                searches: 3,
                verify: [],
                summary:
                  'OTP por SMS com limite de tentativas; telefone com hash e retenção de 12 meses.',
              }),
              sub({
                agent: 'seguranca-infra-supplychain',
                taskId: 'O3-SE-01.3',
                title: 'Supply chain e segredos',
                reads: ['package.json', 'pnpm-workspace.yaml', 'docker-compose.yml'],
                writes: under('docs/seguranca', ['supply-chain.md', 'sbom.md']),
                edits: ['docs/seguranca/achados.md'],
                searches: 2,
                shell: [
                  sh(
                    'gh api repos/bistro-ponto/pedidos/dependabot/alerts -H "Authorization: token [REDACTED:github_pat]"',
                    'Alertas do Dependabot',
                    'quick',
                    '[]',
                  ),
                  ps(
                    'Get-FileHash pnpm-lock.yaml -Algorithm SHA256',
                    'Hash do lockfile',
                    'Algorithm : SHA256',
                  ),
                ],
                verify: [
                  sh(
                    'pnpm audit --prod',
                    'Auditoria de dependências',
                    'medium',
                    'No known vulnerabilities found',
                  ),
                ],
                summary: 'Sem vulnerabilidades conhecidas; lockfile fixado e SBOM gerado.',
              }),
            ],
          ],
          review: [],
          report: {
            status: 'APROVADO_COM_RESSALVAS',
            summary: '0 CRITICA/ALTA; 2 MEDIA viraram pendência com dono (backend).',
          },
        },
      ],
    },
    {
      id: 'O4',
      title: 'Qualidade',
      tasks: [
        {
          lead: 'lead-qa',
          taskId: 'O4-QA-01',
          title: 'Testes de integração, E2E e carga',
          type: 'REVISAO',
          reads: [
            'docs/techlead/PLANO.md',
            'docs/design/ux/acessibilidade.md',
            'docs/contratos/openapi.yaml',
          ],
          groups: [
            [
              sub({
                agent: 'qa-unit-integracao',
                cycleCommand: 'pnpm --filter @bistro/api exec vitest run',
                taskId: 'O4-QA-01.1',
                title: 'Cobertura e integração',
                reads: [
                  'apps/api/package.json',
                  'apps/api/src/modules/pedidos/pedidos.service.ts',
                  'apps/api/vitest.config.ts',
                ],
                writes: under('apps/api/test/integracao', [
                  'pedido-completo.test.ts',
                  'cardapio-cache.test.ts',
                  'fila-cozinha.test.ts',
                  'helpers.ts',
                ]),
                edits: ['apps/api/vitest.config.ts'],
                searches: 2,
                verify: [sh(api('test -- --coverage'), 'Cobertura da API', 'slow', 'Lines 86.2%')],
                summary: 'Cobertura de 86 % na API; 3 fluxos de integração ponta a ponta.',
              }),
              sub({
                agent: 'qa-e2e-visual-a11y',
                cycleCommand: 'pnpm exec playwright test --grep',
                taskId: 'O4-QA-01.2',
                title: 'E2E e acessibilidade',
                reads: [
                  'docs/design/ux/jornada-cliente.md',
                  'docs/design/ux/acessibilidade.md',
                  'apps/web/playwright.config.ts',
                ],
                writes: under('tests/e2e', [
                  'pedido.spec.ts',
                  'cozinha.spec.ts',
                  'a11y.spec.ts',
                  'visual.spec.ts',
                  'fixtures.ts',
                ]),
                edits: ['apps/web/playwright.config.ts'],
                searches: 2,
                verify: [
                  sh('pnpm exec playwright test tests/e2e', 'E2E', 'slow', '22 passed (1.4m)'),
                  sh(
                    'pnpm exec playwright test tests/e2e/a11y.spec.ts',
                    'axe',
                    'slow',
                    '0 violations',
                  ),
                ],
                summary: '22 testes E2E (cliente e cozinha), 0 violações axe.',
              }),
              sub({
                agent: 'qa-performance-carga',
                cycleCommand: 'k6 inspect tests/load',
                taskId: 'O4-QA-01.3',
                title: 'Carga do horário de pico',
                reads: ['docs/techlead/questionario.md', 'docs/contratos/openapi.yaml'],
                writes: [
                  ...under('tests/load', ['pico-almoco.js', 'cardapio.js', 'thresholds.json']),
                  'docs/qa/carga.md',
                ],
                edits: [],
                searches: 2,
                verify: [
                  sh(
                    'k6 run tests/load/pico-almoco.js',
                    'Carga do pico (50 VUs)',
                    'slow',
                    'http_req_duration p(95)=212ms · 0.00% errors',
                  ),
                ],
                summary: 'Pico de 50 usuários: p95 212 ms, 0 erros.',
              }),
            ],
          ],
          review: [
            sh(
              'pnpm exec playwright test tests/e2e --reporter=line',
              'E2E (lead)',
              'slow',
              '22 passed',
            ),
          ],
          report: { status: 'APROVADO', summary: 'Gate de QA aprovado: 0 achados CRITICA/ALTA.' },
        },
      ],
    },
  ],
  finalReport:
    'Entrega concluída em 4 ondas: design e dados, API e web, segurança e QA. 81 testes na API, 22 E2E, p95 de 212 ms no pico. 2 pendências MEDIA com dono. Relatório em docs/techlead/relatorio-final.md.',
};
