import type { Scenario, SubTask } from '../model.ts';
import { gitStatus, sh, under } from './helpers.ts';

/**
 * Failure, correction and reverification (PROTOCOLO §2, §4, §8) for a fictitious veterinary clinic scheduler:
 * - O1: backend-api's tests fail (tool_error) and it reports with caveats; lead-backend corrects personally (Edit
 *   outside docs/ + re-run). In parallel the user stops frontend-performance-seo (stop_agent): its next PreToolUse
 *   is denied (no PostToolUse: pending on purpose) and lead-frontend's Read of its report fails.
 * - O2: QA re-runs the API tests (reverification, passes), runs a load test and finds an E2E failure (tool_error)
 *   -> BLOQUEADO.
 * - O3 (CORRECAO): lead-frontend fixes it personally, no subs.
 * - O4: QA runs the failed E2E again and it passes (reverification).
 */
const API_TEST = 'pnpm --filter @patas/api test';
const E2E_AGENDA = 'pnpm exec playwright test tests/e2e/agendamento.spec.ts';
const E2E_A11Y = 'pnpm exec playwright test tests/e2e/a11y.spec.ts';

function sub(
  s: Omit<SubTask, 'report'> & { summary: string; status?: SubTask['report']['status'] },
): SubTask {
  const { summary, status, ...rest } = s;
  return { ...rest, report: { status: status ?? 'CONCLUIDO', summary } };
}

const qaE2e = (taskId: string, fail: boolean): SubTask =>
  sub({
    agent: 'qa-e2e-visual-a11y',
    cycleCommand: 'pnpm exec playwright test --grep',
    taskId,
    title: fail ? 'E2E do agendamento' : 'Reverificação do E2E do agendamento',
    reads: [
      'docs/techlead/PLANO.md',
      'apps/web/components/ConfirmarAgendamento.tsx',
      'apps/web/playwright.config.ts',
    ],
    writes: fail
      ? under('tests/e2e', [
          'agendamento.spec.ts',
          'a11y.spec.ts',
          'fixtures.ts',
          'paginas/agenda.ts',
        ])
      : ['docs/qa/reverificacao-O4.md'],
    edits: fail ? ['apps/web/playwright.config.ts'] : [],
    searches: fail ? 3 : 1,
    cycles: fail ? 8 : 3,
    verify: [
      fail
        ? sh(E2E_AGENDA, 'E2E do agendamento', 'slow', undefined, {
            fail: '  1) agendamento.spec.ts:41:3 › confirma horário livre\n     Error: locator.click: Timeout 5000ms exceeded (getByRole("button", { name: "Confirmar" }))\n  1 failed, 11 passed (58.3s)',
          })
        : sh(E2E_AGENDA, 'E2E do agendamento (reverificação)', 'slow', '12 passed (55.1s)'),
      fail
        ? sh(E2E_A11Y, 'axe', 'slow', undefined, {
            fail: '  1) a11y.spec.ts:12:3 › agendar sem violações\n     button-name (serious): 1 node\n  1 failed, 4 passed',
          })
        : sh(E2E_A11Y, 'axe (reverificação)', 'slow', '5 passed · 0 violations'),
    ],
    status: fail ? 'CONCLUIDO_COM_RESSALVAS' : 'CONCLUIDO',
    summary: fail
      ? '1 E2E falhando: botão "Confirmar" sem nome acessível (ALTA, frontend); axe aponta button-name.'
      : 'Reverificação: 12 E2E passando e 0 violações axe; achado ALTA resolvido.',
  });

export const comErroECorrecao: Scenario = {
  name: 'com-erro-e-correcao',
  description:
    'Agenda de clínica veterinária fictícia: falha, correção pelo lead, parada pelo usuário e reverificação.',
  defaultSeed: 303,
  project: 'agenda-patas',
  start: '2026-10-21T13:15:00.000Z',
  gitBranch: 'main',
  redactVersion: '0.0.0-fixture+000000000000',
  subCycles: 10,
  initialPrompt:
    '/techlead Preciso de uma agenda online para a Clínica Patas (fictícia): o tutor escolhe o serviço e o horário, a recepção confirma. API + web.',
  approvalPrompt: 'Ok, pode executar.',
  visitorsBeforePlan: [],
  questionnaire: [
    [
      {
        question: 'Quem confirma o agendamento?',
        header: 'Fluxo',
        options: ['Recepção', 'Automático'],
        answer: 'Recepção',
      },
      {
        question: 'Duração padrão da consulta?',
        header: 'Agenda',
        options: ['30 min', '45 min', '60 min'],
        answer: '30 min',
      },
    ],
    [
      {
        question: 'Precisa de lembrete?',
        header: 'Avisos',
        options: ['E-mail', 'Não na v1'],
        answer: 'Não na v1',
      },
    ],
  ],
  planFiles: [
    'docs/techlead/questionario.md',
    'docs/techlead/PLANO.md',
    'docs/contratos/openapi.yaml',
    'docs/techlead/status.md',
  ],
  waves: [
    {
      id: 'O1',
      title: 'API e web',
      tasks: [
        {
          lead: 'lead-backend',
          taskId: 'O1-BE-01',
          title: 'API de agendamentos',
          type: 'IMPLEMENTACAO',
          reads: ['docs/contratos/openapi.yaml', 'docs/techlead/PLANO.md'],
          groups: [
            [
              sub({
                agent: 'backend-api',
                cycleCommand: 'pnpm --filter @patas/api exec vitest run',
                taskId: 'O1-BE-01.1',
                title: 'Rotas de agendamento',
                reads: [
                  'docs/contratos/openapi.yaml',
                  'apps/api/package.json',
                  'apps/api/src/server.ts',
                  'docs/techlead/PLANO.md',
                ],
                writes: [
                  ...under('apps/api/src/modules/agendamentos', [
                    'agendamentos.routes.ts',
                    'agendamentos.schemas.ts',
                    'agendamentos.service.ts',
                    'agendamentos.routes.test.ts',
                    'conflitos.ts',
                  ]),
                  ...under('apps/api/src/modules/servicos', [
                    'servicos.routes.ts',
                    'servicos.service.ts',
                  ]),
                ],
                edits: ['apps/api/src/server.ts', 'apps/api/package.json'],
                searches: 3,
                shell: [
                  gitStatus,
                  sh(
                    'curl -s -H "Authorization: Bearer [REDACTED:jwt]" http://localhost:3333/agendamentos?dia=2026-10-22',
                    'Testa a rota local',
                    'quick',
                    '{"itens":[],"nextCursor":null}',
                  ),
                ],
                verify: [
                  sh('pnpm --filter @patas/api lint', 'Lint da API', 'medium', 'ok'),
                  sh(API_TEST, 'Testes da API', 'slow', undefined, {
                    fail: ' FAIL  src/modules/agendamentos/agendamentos.routes.test.ts > rejeita horário ocupado\n AssertionError: expected 201 to be 409\n Tests  1 failed | 23 passed (24)',
                  }),
                ],
                status: 'CONCLUIDO_COM_RESSALVAS',
                summary:
                  'Rotas prontas; 1 teste falhando (conflito de horário retorna 201 em vez de 409).',
              }),
              sub({
                agent: 'backend-dados-cache',
                cycleCommand: 'pnpm --filter @patas/api exec vitest run',
                taskId: 'O1-BE-01.2',
                title: 'Repositório e unicidade de horário',
                reads: [
                  'docs/contratos/openapi.yaml',
                  'packages/db/prisma/schema.prisma',
                  'apps/api/.env',
                ],
                readContent: {
                  'apps/api/.env':
                    'DATABASE_URL=postgresql://patas:[REDACTED:senha]@localhost:5432/patas\n',
                },
                writes: under('apps/api/src/modules/agendamentos/infra', [
                  'agendamentos.repository.ts',
                  'agendamentos.repository.test.ts',
                  'paginacao.ts',
                ]),
                edits: ['apps/api/src/server.ts'],
                searches: 2,
                verify: [
                  sh(
                    'pnpm --filter @patas/api test -- infra',
                    'Testes de integração',
                    'slow',
                    '9 passed',
                  ),
                ],
                summary:
                  'Repositório com paginação por cursor; pedido ao lead-dados: unique(veterinario_id, inicio).',
              }),
            ],
          ],
          review: [sh('pnpm --filter @patas/api lint', 'Lint (lead)', 'medium', 'ok')],
          correction: {
            edits: [
              'apps/api/src/modules/agendamentos/agendamentos.service.ts',
              'apps/api/src/modules/agendamentos/conflitos.ts',
            ],
            verify: [
              sh(
                API_TEST,
                'Testes da API após a correção do lead',
                'slow',
                'Tests  24 passed (24)',
              ),
            ],
          },
          report: {
            status: 'APROVADO_COM_RESSALVAS',
            summary:
              'Corrigido pelo lead: conflito de horário agora retorna 409. Pendência: índice único (lead-dados).',
          },
        },
        {
          lead: 'lead-frontend',
          taskId: 'O1-FE-01',
          title: 'Web do tutor e da recepção',
          type: 'IMPLEMENTACAO',
          reads: ['docs/contratos/openapi.yaml', 'docs/techlead/PLANO.md'],
          groups: [
            [
              sub({
                agent: 'frontend-ui',
                cycleCommand: 'pnpm --filter @patas/web exec vitest run',
                taskId: 'O1-FE-01.1',
                title: 'Telas de agendamento',
                reads: [
                  'docs/contratos/openapi.yaml',
                  'apps/web/app/layout.tsx',
                  'apps/web/package.json',
                ],
                writes: [
                  ...under('apps/web/app', ['agendar/page.tsx', 'recepcao/page.tsx']),
                  ...under('apps/web/components', [
                    'SlotHorario.tsx',
                    'ConfirmarAgendamento.tsx',
                    'ListaRecepcao.tsx',
                    'SlotHorario.test.tsx',
                  ]),
                  'apps/web/lib/api.ts',
                ],
                edits: ['apps/web/app/layout.tsx', 'apps/web/package.json'],
                searches: 3,
                verify: [
                  sh('pnpm --filter @patas/web lint', 'Lint do web', 'medium', 'ok'),
                  sh('pnpm --filter @patas/web test', 'Testes do web', 'slow', '17 passed'),
                ],
                summary: 'Fluxo do tutor em 3 passos e lista da recepção com confirmação.',
              }),
              sub({
                agent: 'frontend-performance-seo',
                cycleCommand: 'pnpm --filter @patas/web exec next build --debug | grep',
                taskId: 'O1-FE-01.2',
                title: 'Performance das telas',
                reads: ['apps/web/next.config.ts', 'apps/web/app/layout.tsx'],
                writes: [
                  ...under('apps/web/app', ['sitemap.ts', 'robots.ts']),
                  'apps/web/lighthouserc.json',
                ],
                edits: ['apps/web/next.config.ts'],
                searches: 2,
                interventions: [{ type: 'stop', beforeCall: 14 }],
                verify: [sh('pnpm --filter @patas/web build', 'Build do web', 'slow', 'ok')],
                summary: 'Não concluído (parado pelo usuário).',
              }),
            ],
          ],
          review: [sh('pnpm --filter @patas/web build', 'Build (lead)', 'slow', 'ok')],
          report: {
            status: 'APROVADO_COM_RESSALVAS',
            summary:
              'Telas prontas; frontend-performance-seo parado pelo usuário: performance fica como pendência.',
          },
        },
      ],
    },
    {
      id: 'O2',
      title: 'Qualidade',
      tasks: [
        {
          lead: 'lead-qa',
          taskId: 'O2-QA-01',
          title: 'Integração e E2E',
          type: 'REVISAO',
          reads: ['docs/techlead/PLANO.md', 'docs/contratos/openapi.yaml'],
          groups: [
            [
              sub({
                agent: 'qa-unit-integracao',
                cycleCommand: 'pnpm --filter @patas/api exec vitest run',
                taskId: 'O2-QA-01.1',
                title: 'Integração da API',
                reads: [
                  'apps/api/package.json',
                  'apps/api/src/modules/agendamentos/agendamentos.service.ts',
                ],
                writes: under('apps/api/test/integracao', [
                  'agendamento-completo.test.ts',
                  'conflito.test.ts',
                ]),
                edits: [],
                searches: 2,
                verify: [
                  sh(
                    API_TEST,
                    'Testes da API (reverificação do achado da O1)',
                    'slow',
                    'Tests  24 passed (24)',
                  ),
                ],
                summary:
                  'Testes da API passando após a correção do lead-backend; 2 fluxos de integração novos.',
              }),
              qaE2e('O2-QA-01.2', true),
              sub({
                agent: 'qa-performance-carga',
                cycleCommand: 'k6 inspect tests/load',
                taskId: 'O2-QA-01.3',
                title: 'Carga da agenda',
                reads: [
                  'docs/techlead/questionario.md',
                  'docs/contratos/openapi.yaml',
                  'apps/api/src/modules/agendamentos/agendamentos.routes.ts',
                ],
                writes: [
                  ...under('tests/load', ['agenda-pico.js', 'slots.js', 'thresholds.json']),
                  'docs/qa/carga-agenda.md',
                ],
                edits: [],
                searches: 2,
                verify: [
                  sh(
                    'k6 run tests/load/agenda-pico.js',
                    'Carga (30 VUs)',
                    'slow',
                    'http_req_duration p(95)=148ms · 0.00% errors',
                  ),
                ],
                summary: '30 usuários simultâneos escolhendo horário: p95 148 ms, 0 erros.',
              }),
            ],
          ],
          review: [],
          report: {
            status: 'BLOQUEADO',
            summary:
              'Achado ALTA (frontend): botão "Confirmar" sem nome acessível quebra o E2E. Correção pedida ao lead-frontend.',
          },
        },
      ],
    },
    {
      id: 'O3',
      title: 'Correção do achado de QA',
      tasks: [
        {
          lead: 'lead-frontend',
          taskId: 'O3-FE-02',
          title: 'Correção: nome acessível do botão Confirmar',
          type: 'CORRECAO',
          reads: [
            'docs/techlead/relatorios/O2-QA-01-lead-qa.md',
            'docs/techlead/relatorios/O2-QA-01.2-qa-e2e-visual-a11y.md',
            'tests/e2e/agendamento.spec.ts',
            'tests/e2e/a11y.spec.ts',
            'apps/web/components/ListaRecepcao.tsx',
            'docs/design/acessibilidade.md',
          ],
          groups: [],
          review: [
            sh('pnpm --filter @patas/web lint', 'Lint do web', 'medium', 'ok'),
            sh('pnpm --filter @patas/web typecheck', 'Typecheck do web', 'medium', 'ok'),
            sh('pnpm --filter @patas/web build', 'Build do web', 'slow', 'ok'),
          ],
          correction: {
            edits: [
              'apps/web/components/ConfirmarAgendamento.tsx',
              'apps/web/components/SlotHorario.tsx',
              'apps/web/components/SlotHorario.test.tsx',
              'apps/web/components/ListaRecepcao.tsx',
              'apps/web/app/agendar/page.tsx',
            ],
            verify: [
              sh('pnpm --filter @patas/web test', 'Testes do web', 'slow', '18 passed'),
              sh(E2E_AGENDA, 'E2E do agendamento (lead)', 'slow', '12 passed (54.0s)'),
              sh(E2E_A11Y, 'axe (lead)', 'slow', '5 passed · 0 violations'),
            ],
          },
          report: {
            status: 'APROVADO',
            summary: 'Botão com nome acessível e foco visível; E2E local passando.',
          },
        },
      ],
    },
    {
      id: 'O4',
      title: 'Reverificação',
      tasks: [
        {
          lead: 'lead-qa',
          taskId: 'O4-QA-02',
          title: 'Reverificação do achado ALTA',
          type: 'REVISAO',
          reads: ['docs/techlead/relatorios/O3-FE-02-lead-frontend.md'],
          groups: [[qaE2e('O4-QA-02.1', false)]],
          review: [
            sh(
              'pnpm exec playwright test tests/e2e --reporter=line',
              'Suíte E2E completa (lead)',
              'slow',
              '17 passed (1.2m)',
            ),
            sh(
              'pnpm --filter @patas/api test -- --coverage',
              'Cobertura da API (lead)',
              'slow',
              'Lines 84.9%',
            ),
          ],
          report: {
            status: 'APROVADO',
            summary: 'Reverificação aprovada: achado ALTA resolvido; gate liberado.',
          },
        },
      ],
    },
  ],
  finalReport:
    'Entrega concluída com 1 ciclo de correção: falha de teste corrigida pelo lead-backend, achado ALTA de QA corrigido pelo lead-frontend e reverificado. Pendências: performance (agente parado pelo usuário) e índice único (lead-dados).',
};
