import { problem } from '@escritorio/contracts';
import { describe, expect, it } from 'vitest';

import {
  placeRefusal,
  validate,
  willAskWindows,
  needsPreflight,
  type FolderPick,
} from '@/components/new-project/model';
import { t } from '@/lib/i18n';

import {
  EMPTY_DRAFT,
  buildAnswers,
  cardKindOf,
  delegatedAnswers,
  diffText,
  draftProblem,
  formComplete,
  permissionBody,
  permissionTitle,
  recommendedAnswers,
  type PendingInteraction,
} from './interaction-model';
import { MODE_RANK, isPermissive, modeStyle } from './mode-meta';
import { threadReducer } from './use-interactions';

describe('permissionTitle: fixed text from the structural tool name', () => {
  it.each([
    ['Bash', 'O Bash quer rodar um comando'],
    ['PowerShell', 'O PowerShell quer rodar um comando'],
    ['Edit', 'O Edit quer editar um arquivo'],
    ['MultiEdit', 'O MultiEdit quer editar um arquivo'],
    ['NotebookEdit', 'O NotebookEdit quer editar um arquivo'],
    ['Write', 'O Write quer criar ou substituir um arquivo'],
    ['WebFetch', 'O WebFetch quer abrir uma página'],
    ['WebSearch', 'O WebSearch quer pesquisar na web'],
    ['mcp__github__create_issue', 'O conector github quer usar create_issue'],
    ['Grep', 'O Grep quer rodar'],
  ])('%s', (tool, title) => {
    expect(permissionTitle(tool)).toBe(title);
  });

  it('escapes a tool name that is not a clean identifier', () => {
    expect(permissionTitle('Ba\u202esh')).toContain('⟨U+202E⟩');
  });
});

describe('permissionBody', () => {
  it('commands, edits (with signs), writes, urls, searches and everything else as JSON', () => {
    expect(permissionBody('Bash', { command: 'ls' })).toEqual({ kind: 'command', command: 'ls' });
    expect(
      permissionBody('Edit', { file_path: 'a.ts', old_string: 'um\ndois', new_string: 'tres' }),
    ).toEqual({
      kind: 'edit',
      path: 'a.ts',
      diff: '- um\n- dois\n+ tres',
    });
    expect(permissionBody('Write', { file_path: 'a.ts', content: 'x' })).toEqual({
      kind: 'write',
      path: 'a.ts',
      content: 'x',
    });
    expect(permissionBody('WebFetch', { url: 'https://exemplo.com/p?q=1' })).toEqual({
      kind: 'url',
      url: 'https://exemplo.com/p?q=1',
      domain: 'exemplo.com',
    });
    expect(permissionBody('WebFetch', { url: 'isto nao e url' })).toMatchObject({ domain: null });
    expect(permissionBody('WebSearch', { query: 'abc' })).toEqual({ kind: 'search', query: 'abc' });
    expect(permissionBody('Task', { a: 1 })).toEqual({ kind: 'json', json: '{\n  "a": 1\n}' });
    // A Bash input without a command is not guessed: it shows as JSON.
    expect(permissionBody('Bash', { outra: 'coisa' }).kind).toBe('json');
  });

  it('a multi edit joins the changes of each edit', () => {
    const body = permissionBody('MultiEdit', {
      file_path: 'a.ts',
      edits: [
        { old_string: 'a', new_string: 'b' },
        { old_string: 'c', new_string: 'd' },
      ],
    });
    expect(body).toEqual({ kind: 'edit', path: 'a.ts', diff: '- a\n+ b\n\n- c\n+ d' });
    expect(diffText('', 'novo')).toBe('+ novo');
  });
});

describe('cards and answers', () => {
  const base = {
    requestId: '0192f0c0-0000-7000-8000-000000000001',
    toolUseId: 'tu1',
    sessionId: 'sessao-12345',
    agentId: null,
    inputSha256: 'a'.repeat(64),
    createdAt: '2026-10-28T10:00:00.000Z',
    expiresAt: '2026-10-28T10:30:00.000Z',
    input: {},
  } as const;

  it('tells the three cards apart: ExitPlanMode is the plan', () => {
    const make = (extra: Partial<PendingInteraction>): PendingInteraction => ({
      ...base,
      kind: 'permission',
      toolName: 'Bash',
      ...extra,
    });
    expect(cardKindOf(make({}))).toBe('permission');
    expect(cardKindOf(make({ toolName: 'ExitPlanMode' }))).toBe('plan');
    expect(cardKindOf(make({ kind: 'question', toolName: 'AskUserQuestion' }))).toBe('question');
  });

  const questions = [
    { question: 'Q1', header: 'a', multiSelect: false, options: [] },
    { question: 'Q2', header: 'b', multiSelect: true, options: [] },
  ];

  it('one answer per question: a label, several labels with the "Outro" text, and the notes', () => {
    const drafts = [
      { ...EMPTY_DRAFT, selected: ['Sim'] },
      {
        ...EMPTY_DRAFT,
        selected: ['A', 'B'],
        other: true,
        otherText: '  meu texto ',
        notes: ' obs ',
      },
    ];
    expect(formComplete(questions, drafts)).toBe(true);
    expect(buildAnswers(questions, drafts)).toEqual({
      answers: { Q1: 'Sim', Q2: 'A, B, meu texto' },
      annotations: { Q2: { notes: 'obs' } },
    });
  });

  it('an unanswered question, an empty "Outro" or an answer over 4,096 characters blocks the form', () => {
    expect(draftProblem(EMPTY_DRAFT)).toBe('empty');
    expect(draftProblem({ ...EMPTY_DRAFT, other: true, otherText: '   ' })).toBe('other-empty');
    expect(draftProblem({ ...EMPTY_DRAFT, selected: ['x'.repeat(4_097)] })).toBe('too-long');
    expect(formComplete(questions, [{ ...EMPTY_DRAFT, selected: ['Sim'] }, EMPTY_DRAFT])).toBe(
      false,
    );
    expect(formComplete([], [])).toBe(false);
  });
});

describe('thread reducer', () => {
  const interaction = (n: number): PendingInteraction => ({
    requestId: `0192f0c0-0000-7000-8000-00000000000${String(n)}`,
    toolUseId: `tu${String(n)}`,
    sessionId: 'sessao-12345',
    agentId: null,
    kind: 'permission',
    toolName: 'Bash',
    input: {},
    inputSha256: 'a'.repeat(64),
    createdAt: `2026-10-28T10:0${String(n)}:00.000Z`,
    expiresAt: '2026-10-28T10:30:00.000Z',
  });

  it('adds each request once, in order of creation, and keeps the answered ones', () => {
    let state = threadReducer(
      { items: [] },
      { type: 'add', interactions: [interaction(2), interaction(1)], nowMs: 1 },
    );
    state = threadReducer(state, { type: 'add', interactions: [interaction(1)], nowMs: 2 });
    expect(state.items.map((i) => i.interaction.toolUseId)).toEqual(['tu1', 'tu2']);
    state = threadReducer(state, {
      type: 'resolve',
      requestId: interaction(1).requestId,
      resolution: { kind: 'allow-once', atMs: 3 },
    });
    expect(state.items[0]?.resolution).toEqual({ kind: 'allow-once', atMs: 3 });
    // A later push never overwrites the first end of a request.
    state = threadReducer(state, {
      type: 'remote',
      requestId: interaction(1).requestId,
      outcome: 'expired',
      nowMs: 4,
    });
    expect(state.items[0]?.resolution?.kind).toBe('allow-once');
  });

  it('a request that changed is replaced and its guard restarts', () => {
    let state = threadReducer(
      { items: [] },
      { type: 'add', interactions: [interaction(1)], nowMs: 1 },
    );
    state = threadReducer(state, {
      type: 'replace',
      interaction: { ...interaction(1), inputSha256: 'b'.repeat(64) },
    });
    expect(state.items[0]).toMatchObject({ epoch: 1, changed: true });
    expect(state.items[0]?.interaction.inputSha256).toBe('b'.repeat(64));
    state = threadReducer(state, { type: 'restart-guard', requestId: interaction(1).requestId });
    expect(state.items[0]?.epoch).toBe(2);
  });
});

describe('modes', () => {
  it('order of permissiveness and styles', () => {
    expect(
      Object.entries(MODE_RANK)
        .sort((a, b) => a[1] - b[1])
        .map(([mode]) => mode),
    ).toEqual(['plan', 'dontAsk', 'default', 'acceptEdits', 'auto']);
    expect(isPermissive('auto') && isPermissive('acceptEdits') && !isPermissive('default')).toBe(
      true,
    );
    expect([
      modeStyle('default'),
      modeStyle('plan'),
      modeStyle('dontAsk'),
      modeStyle('auto'),
    ]).toEqual(['default', 'restricted', 'restricted', 'permissive']);
    expect(t('console.mode.default')).toBe('Padrão');
  });
});

describe('new project rules', () => {
  const picked: FolderPick = {
    outcome: 'picked',
    folderToken: 'x',
    displayPath: 'C:/projetos/p',
    warnings: ['has_project_mcp'],
  };

  it('validates in the order of the form', () => {
    const values = {
      projectKind: 'site',
      videoFormat: null,
      videoSource: null,
      folder: null,
      access: 'api-key',
      apiKeyConfigured: false,
      mode: 'default',
      description: '  ',
      loadProjectSettings: false,
    } as const;
    expect(validate(values).map((e) => e.error)).toEqual([
      'folder-missing',
      'key-missing',
      'description-required',
    ]);
    expect(
      validate({
        ...values,
        folder: picked,
        access: 'claude-login',
        description: 'x'.repeat(8_001),
      }).map((e) => e.error),
    ).toEqual(['description-too-long']);
    expect(
      validate({ ...values, folder: picked, access: 'claude-login', description: 'ok' }),
    ).toEqual([]);
    // R29: the type of project is required, and a video also needs its format and starting point.
    const ready = { ...values, folder: picked, access: 'claude-login', description: 'ok' } as const;
    expect(validate({ ...ready, projectKind: null }).map((e) => e.error)).toEqual(['kind-missing']);
    expect(validate({ ...ready, projectKind: 'video' }).map((e) => e.error)).toEqual([
      'video-missing',
    ]);
    expect(
      validate({ ...ready, projectKind: 'video', videoFormat: 'reels', videoSource: 'prompt' }),
    ).toEqual([]);
  });

  it('the pre-flight and the Windows dialog follow the folder, the mode and the choice', () => {
    expect(needsPreflight(null)).toBe(false);
    expect(needsPreflight(picked)).toBe(true);
    expect(needsPreflight({ ...picked, warnings: ['desktop_or_documents_root'] })).toBe(false);
    expect(willAskWindows('default', false)).toBe(false);
    expect(willAskWindows('plan', false)).toBe(false);
    expect(willAskWindows('acceptEdits', false)).toBe(true);
    expect(willAskWindows('auto', false)).toBe(true);
    expect(willAskWindows('default', true)).toBe(true);
  });

  it('places the refusals of the server', () => {
    expect(placeRefusal(problem('FOLDER_NOT_ALLOWED')).kind).toBe('folder-not-allowed');
    expect(placeRefusal(problem('NOT_FOUND')).kind).toBe('folder-expired');
    expect(placeRefusal(problem('API_KEY_NOT_CONFIGURED'))).toEqual({
      field: 'access',
      kind: 'key-missing',
    });
    expect(placeRefusal(problem('RATE_LIMITED')).kind).toBe('busy');
    expect(
      placeRefusal(
        problem('VALIDATION_FAILED', {
          errors: [{ path: 'description', code: 'TOO_SMALL', message: 'x' }],
        }),
      ),
    ).toEqual({ field: 'description', kind: 'field' });
    expect(placeRefusal(problem('INTERNAL_ERROR'))).toEqual({ field: null, kind: 'other' });
  });
});

describe('R29: question card shortcuts', () => {
  const questions = [
    {
      question: 'Qual estilo?',
      header: 'Estilo',
      multiSelect: false,
      options: [
        { label: 'Escuro', description: 'a' },
        { label: 'Claro (Recomendado)', description: 'b' },
      ],
    },
    {
      question: 'Quais páginas?',
      header: 'Páginas',
      multiSelect: true,
      options: [
        { label: 'Home (Recommended)', description: 'a' },
        { label: 'Blog', description: 'b' },
        { label: 'Contato (Recomendada)', description: 'c' },
      ],
    },
    {
      question: 'Sem marca?',
      header: 'X',
      multiSelect: false,
      options: [
        { label: 'A', description: '' },
        { label: 'B', description: '' },
      ],
    },
  ] as unknown as Parameters<typeof recommendedAnswers>[0];

  it('"Aceitar recomendadas" picks the marked options, else the first one', () => {
    expect(recommendedAnswers(questions)).toEqual({
      'Qual estilo?': 'Claro (Recomendado)',
      'Quais páginas?': 'Home (Recommended), Contato (Recomendada)',
      'Sem marca?': 'A',
    });
  });

  it('"Deixar o agente decidir" answers every question with the same text', () => {
    expect(Object.values(delegatedAnswers(questions, 'Decida você.'))).toEqual([
      'Decida você.',
      'Decida você.',
      'Decida você.',
    ]);
  });
});
