import type { Scenario } from '../model.ts';
import { gitStatus, ps, sh, under } from './helpers.ts';

/**
 * Small landing page (10 team agents, 3 waves): techlead -> lead-design (marca, then UX: the UX uses the tokens) -> lead-frontend
 * (frontend-ui first, then performance and CRO in parallel) -> lead-qa (1 sub). One visitor (`general-purpose`,
 * launched by the techlead outside the protocol on purpose so the UI shows a visitor), one Read of a missing file
 * (tool_error) and data already masked by the hook (`[REDACTED:bearer]`, `[REDACTED:segredo]`).
 */
const lint = sh(
  'pnpm --filter web lint',
  'Lint do app web',
  'medium',
  'No ESLint warnings or errors',
);
const typecheck = sh(
  'pnpm --filter web typecheck',
  'Typecheck do app web',
  'medium',
  'tsc --noEmit: ok',
);
const test = sh(
  'pnpm --filter web test',
  'Testes do app web',
  'slow',
  'Test Files  9 passed (9)\n     Tests  58 passed (58)',
);
const build = sh(
  'pnpm --filter web build',
  'Build de produção',
  'slow',
  'Compiled successfully. Route (app) / 4.8 kB',
);

export const landingPequena: Scenario = {
  name: 'landing-pequena',
  description: 'Landing page de uma cafeteria fictícia: 10 agentes do time, 3 ondas, 1 visitante.',
  defaultSeed: 101,
  project: 'cafe-aurora',
  start: '2026-10-19T12:00:00.000Z',
  gitBranch: 'main',
  redactVersion: '0.0.0-fixture+000000000000',
  subCycles: 2,
  initialPrompt:
    '/techlead Quero uma landing page para o Café Aurora (cafeteria fictícia): hero, cardápio, depoimentos e formulário de reserva. Next.js, rápida e acessível.',
  approvalPrompt: 'Plano aprovado. Pode executar as ondas.',
  visitorsBeforePlan: [
    {
      agentType: 'general-purpose',
      description: 'Referências de landing de cafeteria',
      prompt:
        'Pesquise referências públicas de landing page de cafeteria e resuma os padrões de seção.',
      background: false,
      reads: ['README.md', 'package.json'],
      searches: 1,
      webFetch: ['https://web.dev/articles/vitals'],
      result:
        'Padrões: hero com CTA de reserva, cardápio em cards, prova social e mapa. Fonte: web.dev (Core Web Vitals).',
    },
  ],
  questionnaire: [
    [
      {
        question: 'Qual é o objetivo principal da página?',
        header: 'Objetivo',
        options: ['Reservas', 'Pedidos online', 'Divulgação'],
        answer: 'Reservas',
      },
      {
        question: 'Há identidade visual pronta?',
        header: 'Marca',
        options: ['Sim', 'Não, criar'],
        answer: 'Não, criar',
      },
    ],
    [
      {
        question: 'Onde a página será publicada?',
        header: 'Hospedagem',
        options: ['Vercel', 'Servidor próprio'],
        answer: 'Vercel',
      },
      {
        question: 'Precisa de analytics?',
        header: 'Analytics',
        options: ['Sim, sem cookies', 'Não'],
        answer: 'Sim, sem cookies',
      },
    ],
    [
      {
        question: 'Meta de performance?',
        header: 'Performance',
        options: ['LCP < 2,5 s', 'Sem meta'],
        answer: 'LCP < 2,5 s',
      },
    ],
  ],
  planFiles: [
    'docs/techlead/questionario.md',
    'docs/techlead/PLANO.md',
    'docs/techlead/adr/ADR-001-stack.md',
    'docs/techlead/status.md',
  ],
  waves: [
    {
      id: 'O1',
      title: 'Identidade e UX',
      tasks: [
        {
          lead: 'lead-design',
          taskId: 'O1-DS-01',
          title: 'Identidade, tokens e wireframes',
          type: 'ESPECIFICACAO',
          reads: ['docs/techlead/questionario.md', 'docs/design/README.md'],
          groups: [
            [
              {
                agent: 'design-marca-artes',
                cycleCommand: 'pnpm --filter @aurora/design-tokens exec vitest run',
                taskId: 'O1-DS-01.2',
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
                    'contrast.test.ts',
                    'typography.ts',
                  ]),
                  ...under('packages/brand-assets', [
                    'logo.svg',
                    'logo-mono.svg',
                    'favicon.svg',
                    'og-image.svg',
                  ]),
                  'docs/design/marca.md',
                ],
                edits: [
                  'packages/design-tokens/package.json',
                  'packages/design-tokens/src/index.ts',
                  'packages/design-tokens/README.md',
                ],
                searches: 3,
                shell: [gitStatus],
                verify: [
                  sh(
                    'pnpm --filter @aurora/design-tokens build',
                    'Build dos tokens',
                    'medium',
                    'tokens.css gerado (42 variáveis)',
                  ),
                  sh(
                    'pnpm --filter @aurora/design-tokens test',
                    'Contraste dos tokens',
                    'slow',
                    'contrast: 18/18 pares AA',
                  ),
                ],
                report: {
                  status: 'CONCLUIDO',
                  summary:
                    'Paleta café/creme com contraste AA, tipografia e logo em SVG; tokens em CSS e TS.',
                },
              },
            ],
            [
              {
                agent: 'design-ux-ui',
                taskId: 'O1-DS-01.1',
                title: 'Wireframes e fluxo de reserva',
                reads: [
                  'docs/techlead/PLANO.md',
                  'docs/techlead/questionario.md',
                  'docs/design/README.md',
                  'docs/design/referencias.md',
                ],
                writes: under('docs/design/ux', [
                  'wireframes.md',
                  'fluxo-reserva.md',
                  'componentes.md',
                  'acessibilidade.md',
                  'microcopy.md',
                  'estados.md',
                  'responsivo.md',
                  'jornada.md',
                  'formulario.md',
                ]),
                edits: [
                  'docs/design/README.md',
                  'docs/design/referencias.md',
                  'docs/design/glossario.md',
                ],
                searches: 4,
                shell: [
                  ps(
                    'Get-ChildItem docs\\design -Recurse -Filter *.md | Measure-Object',
                    'Conta os documentos de design',
                    'Count    : 14',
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
                report: {
                  status: 'CONCLUIDO',
                  summary:
                    'Wireframes das 5 seções, fluxo de reserva em 3 passos e checklist WCAG 2.2 AA.',
                },
              },
            ],
          ],
          review: [
            sh(
              'pnpm --filter @aurora/design-tokens test',
              'Contraste dos tokens (lead)',
              'slow',
              'contrast: 18/18 pares AA',
            ),
          ],
          report: {
            status: 'APROVADO',
            summary: 'Identidade e UX prontas; tokens publicados em packages/design-tokens.',
          },
        },
      ],
    },
    {
      id: 'O2',
      title: 'Implementação da landing',
      tasks: [
        {
          lead: 'lead-frontend',
          taskId: 'O2-FE-01',
          title: 'Landing em Next.js',
          type: 'IMPLEMENTACAO',
          reads: ['docs/design/ux/wireframes.md', 'docs/design/marca.md'],
          groups: [
            [
              {
                agent: 'frontend-ui',
                cycleCommand: 'pnpm --filter web exec vitest run',
                taskId: 'O2-FE-01.1',
                title: 'Seções e componentes',
                reads: [
                  'docs/design/ux/wireframes.md',
                  'docs/design/ux/componentes.md',
                  'packages/design-tokens/src/tokens.css',
                  'apps/web/app/layout.tsx',
                  'apps/web/package.json',
                ],
                writes: [
                  ...under('apps/web/components', [
                    'Hero.tsx',
                    'Cardapio.tsx',
                    'ItemCardapio.tsx',
                    'Depoimentos.tsx',
                    'Reserva.tsx',
                    'Rodape.tsx',
                    'Mapa.tsx',
                  ]),
                  ...under('apps/web/components/__tests__', ['Hero.test.tsx', 'Reserva.test.tsx']),
                  'apps/web/app/reserva/actions.ts',
                ],
                edits: [
                  'apps/web/app/page.tsx',
                  'apps/web/app/layout.tsx',
                  'apps/web/app/globals.css',
                  'apps/web/package.json',
                ],
                searches: 4,
                shell: [
                  gitStatus,
                  sh(
                    'pnpm --filter web typecheck',
                    'Typecheck parcial',
                    'medium',
                    'tsc --noEmit: ok',
                  ),
                ],
                missingRead: 'apps/web/components/Header.tsx',
                verify: [lint, typecheck, test],
                report: {
                  status: 'CONCLUIDO',
                  summary:
                    '5 seções responsivas, reserva com server action e testes de componente.',
                },
              },
            ],
            [
              {
                agent: 'frontend-performance-seo',
                taskId: 'O2-FE-01.2',
                title: 'Performance e SEO',
                reads: [
                  'apps/web/app/layout.tsx',
                  'apps/web/next.config.ts',
                  'apps/web/components/Hero.tsx',
                  'docs/techlead/PLANO.md',
                ],
                writes: [
                  ...under('apps/web/app', [
                    'sitemap.ts',
                    'robots.ts',
                    'opengraph-image.tsx',
                    'manifest.ts',
                  ]),
                  'apps/web/lighthouserc.json',
                  'docs/frontend/performance.md',
                ],
                edits: [
                  'apps/web/app/layout.tsx',
                  'apps/web/next.config.ts',
                  'apps/web/components/Hero.tsx',
                  'apps/web/components/Mapa.tsx',
                ],
                searches: 3,
                webFetch: [
                  'https://nextjs.org/docs/app/building-your-application/optimizing/images',
                ],
                verify: [
                  build,
                  sh(
                    'pnpm --filter web exec lhci autorun',
                    'Lighthouse CI',
                    'slow',
                    'LCP 1.9 s · CLS 0.01 · Performance 97',
                  ),
                ],
                report: {
                  status: 'CONCLUIDO',
                  summary:
                    'next/image com prioridade no hero, metadados e sitemap; LCP 1,9 s no Lighthouse.',
                },
              },
              {
                agent: 'frontend-cro-analytics',
                cycleCommand: 'pnpm --filter web exec vitest run',
                taskId: 'O2-FE-01.3',
                title: 'Analytics sem cookies e CTA',
                reads: [
                  'apps/web/components/Reserva.tsx',
                  'apps/web/.env.local',
                  'apps/web/app/page.tsx',
                  'docs/techlead/questionario.md',
                ],
                readContent: {
                  'apps/web/.env.local':
                    'NEXT_PUBLIC_SITE_URL=http://localhost:3000\nANALYTICS_API_TOKEN=[REDACTED:segredo]\n',
                },
                writes: [
                  ...under('apps/web/lib', ['analytics.ts', 'eventos.ts', 'experimento-hero.ts']),
                  'apps/web/lib/__tests__/analytics.test.ts',
                  'docs/frontend/eventos-analytics.md',
                ],
                edits: [
                  'apps/web/components/Reserva.tsx',
                  'apps/web/components/Depoimentos.tsx',
                  'apps/web/components/Cardapio.tsx',
                ],
                searches: 3,
                shell: [
                  sh(
                    'curl -s -H "Authorization: Bearer [REDACTED:bearer]" https://analytics.example.test/api/v1/sites',
                    'Confere o site no provedor de analytics',
                    'quick',
                    '{"sites":[{"domain":"cafe-aurora.example.test"}]}',
                  ),
                ],
                verify: [lint, test],
                report: {
                  status: 'CONCLUIDO',
                  summary: 'Eventos de CTA e reserva sem cookies; experimento do hero documentado.',
                },
              },
            ],
          ],
          review: [lint, typecheck, build],
          report: {
            status: 'APROVADO',
            summary: 'Landing completa, LCP 1,9 s, analytics sem cookies.',
          },
        },
      ],
    },
    {
      id: 'O3',
      title: 'Qualidade',
      tasks: [
        {
          lead: 'lead-qa',
          taskId: 'O3-QA-01',
          title: 'E2E, visual e acessibilidade',
          type: 'REVISAO',
          reads: ['docs/techlead/PLANO.md', 'docs/design/ux/acessibilidade.md'],
          groups: [
            [
              {
                agent: 'qa-e2e-visual-a11y',
                cycleCommand: 'pnpm exec playwright test --grep',
                taskId: 'O3-QA-01.1',
                title: 'E2E e a11y da landing',
                reads: [
                  'docs/design/ux/fluxo-reserva.md',
                  'docs/design/ux/acessibilidade.md',
                  'apps/web/components/Reserva.tsx',
                  'apps/web/playwright.config.ts',
                  'apps/web/app/page.tsx',
                ],
                writes: [
                  ...under('tests/e2e', [
                    'reserva.spec.ts',
                    'a11y.spec.ts',
                    'visual.spec.ts',
                    'navegacao.spec.ts',
                    'fixtures.ts',
                    'paginas/landing.ts',
                  ]),
                  'docs/qa/relatorio-landing.md',
                ],
                edits: ['apps/web/playwright.config.ts', 'apps/web/package.json'],
                searches: 3,
                shell: [
                  sh(
                    'pnpm exec playwright install chromium',
                    'Instala o navegador de teste',
                    'medium',
                    'chromium downloaded',
                  ),
                ],
                verify: [
                  sh(
                    'pnpm exec playwright test tests/e2e',
                    'E2E da landing',
                    'slow',
                    '14 passed (51.2s)',
                  ),
                  sh(
                    'pnpm exec playwright test tests/e2e/a11y.spec.ts --project=chromium',
                    'axe nas 5 seções',
                    'slow',
                    '5 passed · 0 violations',
                  ),
                  sh(
                    'pnpm exec playwright test tests/e2e/visual.spec.ts',
                    'Snapshots visuais',
                    'slow',
                    '3 passed',
                  ),
                ],
                report: {
                  status: 'CONCLUIDO',
                  summary: '14 testes E2E, 0 violações axe, 3 snapshots visuais.',
                },
              },
            ],
          ],
          review: [
            sh(
              'pnpm exec playwright test tests/e2e --reporter=line',
              'Rerun do lead',
              'slow',
              '14 passed',
            ),
          ],
          report: {
            status: 'APROVADO',
            summary: 'Sem achados CRITICA/ALTA; 1 BAIXA registrada (texto alternativo do mapa).',
          },
        },
      ],
    },
  ],
  finalReport:
    'Entrega concluída: landing do Café Aurora em 3 ondas (design, frontend, QA). LCP 1,9 s, 14 testes E2E e 0 violações axe. Relatório em docs/techlead/relatorio-final.md.',
};
