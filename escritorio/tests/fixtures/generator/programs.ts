import { resolveAgent, type JsonObject } from '../../../packages/contracts/src/index.ts';
import {
  callTools,
  compact,
  createActor,
  finalMessage,
  humanPrompt,
  projectFile,
  sessionEnd,
  sessionStart,
  spawn,
  spawnBackground,
  stop,
  taskNotification,
  userPrompt,
  type Actor,
  type ChildRun,
  type SpawnSpec,
  type ToolCall,
  type World,
} from './engine.ts';
import type {
  LeadTask,
  Question,
  Scenario,
  ShellCmd,
  SubTask,
  VisitorTask,
  Wave,
} from './model.ts';
import { DIST, TOKENS, draw } from './timing.ts';

/*
 * Agent programs: how the techlead, a lead, a sub and a visitor work (PROTOCOLO §2–§4, §8), expanded into tool
 * calls with realistic payload shapes. Captured shapes (spike): Read, Bash, Agent, SubagentStart/Stop, Stop,
 * PermissionRequest, compact, SessionStart/End, UserPromptSubmit. Inferred shapes (not captured in the spike):
 * Grep, Glob, Edit, Write, PowerShell, WebFetch, TodoWrite, AskUserQuestion via hook, Notification.
 */

const OPUS = 'claude-opus-5-5';
const HAIKU = 'claude-haiku-5-5';

// ------------------------------------------------------------------------------------- tool builders

function lines(text: string): number {
  return text.split('\n').length;
}

function fileBody(relative: string, title: string): string {
  if (relative.endsWith('.md')) return `# ${title}\n\n- Escopo: ${relative}\n- Status: rascunho\n`;
  if (relative.endsWith('.json'))
    return `{\n  "name": "${title.toLowerCase().replace(/\W+/g, '-')}"\n}\n`;
  if (relative.endsWith('.prisma'))
    return `model Item {\n  id String @id\n  createdAt DateTime @default(now())\n}\n`;
  if (relative.endsWith('.css')) return `:root {\n  --cor-primaria: #6b3e26;\n}\n`;
  if (relative.endsWith('.svg'))
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"></svg>\n`;
  if (relative.endsWith('.yml') || relative.endsWith('.yaml'))
    return `name: ${title}\non: [push]\n`;
  return `// ${title}\nexport const ready = true;\n`;
}

export function readCall(world: World, a: Actor, relative: string, content?: string): ToolCall {
  const path = projectFile(world, relative);
  const body = content ?? fileBody(relative, relative.split('/').pop() ?? relative);
  return {
    tool: 'Read',
    input: { file_path: path },
    durationMs: draw(a.rng, DIST.readMs),
    response: {
      type: 'text',
      file: {
        filePath: path,
        content: body,
        numLines: lines(body),
        startLine: 1,
        totalLines: lines(body),
      },
    },
    resultTokens: draw(a.rng, TOKENS.resultRead),
    reads: path,
    statKey: 'readCount',
  };
}

export function missingReadCall(world: World, a: Actor, relative: string): ToolCall {
  const path = projectFile(world, relative);
  return {
    tool: 'Read',
    input: { file_path: path },
    durationMs: a.rng.int(8, 40),
    response: {},
    error: `File does not exist. Note: your current working directory is ${world.project.root}.`,
    resultTokens: 60,
    statKey: 'readCount',
  };
}

export function grepCall(
  world: World,
  a: Actor,
  pattern: string,
  relative: string,
  hits: readonly string[],
): ToolCall {
  return {
    tool: 'Grep',
    input: { pattern, path: projectFile(world, relative), output_mode: 'files_with_matches' },
    durationMs: draw(a.rng, DIST.readMs),
    response: {
      mode: 'files_with_matches',
      filenames: hits.map((h) => projectFile(world, h)),
      numFiles: hits.length,
    },
    resultTokens: draw(a.rng, TOKENS.resultSearch),
    statKey: 'searchCount',
  };
}

export function globCall(
  world: World,
  a: Actor,
  pattern: string,
  hits: readonly string[],
): ToolCall {
  const durationMs = draw(a.rng, DIST.readMs);
  return {
    tool: 'Glob',
    input: { pattern, path: world.project.root },
    durationMs,
    response: {
      filenames: hits.map((h) => projectFile(world, h)),
      durationMs: Math.max(1, durationMs - 5),
      numFiles: hits.length,
      truncated: false,
    },
    resultTokens: draw(a.rng, TOKENS.resultSearch),
    statKey: 'searchCount',
  };
}

export function writeCall(
  world: World,
  a: Actor,
  relative: string,
  title: string,
  correction = false,
): ToolCall {
  const path = projectFile(world, relative);
  const content = fileBody(relative, title);
  a.toolStats.linesAdded = (a.toolStats.linesAdded ?? 0) + lines(content);
  return {
    tool: 'Write',
    input: { file_path: path, content },
    durationMs: draw(a.rng, DIST.editMs),
    response: { type: 'create', filePath: path, content, structuredPatch: [], originalFile: null },
    resultTokens: 60,
    writes: path,
    correction,
    statKey: 'editFileCount',
  };
}

export function editCall(
  world: World,
  a: Actor,
  relative: string,
  change: string,
  correction = false,
): ToolCall {
  const path = projectFile(world, relative);
  const oldString = `export const ready = false;`;
  const newString = `export const ready = true; // ${change}`;
  a.toolStats.linesAdded = (a.toolStats.linesAdded ?? 0) + 1;
  a.toolStats.linesRemoved = (a.toolStats.linesRemoved ?? 0) + 1;
  return {
    tool: 'Edit',
    input: { file_path: path, old_string: oldString, new_string: newString, replace_all: false },
    durationMs: draw(a.rng, DIST.editMs),
    response: {
      filePath: path,
      oldString,
      newString,
      originalFile: `// ${relative}\n${oldString}\n`,
      structuredPatch: [
        {
          oldStart: 2,
          oldLines: 1,
          newStart: 2,
          newLines: 1,
          lines: [`-${oldString}`, `+${newString}`],
        },
      ],
      userModified: false,
      replaceAll: false,
    },
    resultTokens: draw(a.rng, TOKENS.resultEdit),
    writes: path,
    correction,
    statKey: 'editFileCount',
  };
}

export function shellCall(a: Actor, cmd: ShellCmd): ToolCall {
  const range =
    cmd.speed === 'quick'
      ? DIST.shellQuickMs
      : cmd.speed === 'medium'
        ? DIST.shellMediumMs
        : DIST.shellSlowMs;
  const stdout = cmd.stdout ?? (cmd.speed === 'quick' ? '' : 'ok');
  const base: ToolCall = {
    tool: cmd.powershell === true ? 'PowerShell' : 'Bash',
    input: { command: cmd.command, description: cmd.description },
    durationMs: draw(a.rng, range),
    response: { stdout, stderr: '', interrupted: false, isImage: false, noOutputExpected: false },
    resultTokens: draw(a.rng, TOKENS.resultShell),
    statKey: 'bashCount',
  };
  const withPermission: ToolCall = cmd.permission === true ? { ...base, permission: true } : base;
  return cmd.fail === undefined
    ? withPermission
    : { ...withPermission, error: `Exit code 1\n${cmd.fail}` };
}

export function webFetchCall(a: Actor, url: string): ToolCall {
  const durationMs = draw(a.rng, DIST.webFetchMs);
  return {
    tool: 'WebFetch',
    input: { url, prompt: 'Resuma as recomendações principais em tópicos curtos.' },
    durationMs,
    response: {
      bytes: a.rng.int(20_000, 180_000),
      code: 200,
      codeText: 'OK',
      result: 'Resumo: priorize conteúdo acima da dobra, imagens otimizadas e contraste AA.',
      durationMs,
      url,
    },
    resultTokens: draw(a.rng, [400, 1_500]),
  };
}

function todoCall(a: Actor, items: readonly string[], done: number): ToolCall {
  const todos: JsonObject[] = items.map((content, i) => ({
    content,
    status: i < done ? 'completed' : i === done ? 'in_progress' : 'pending',
    activeForm: content,
  }));
  return {
    tool: 'TodoWrite',
    input: { todos },
    durationMs: a.rng.int(3, 20),
    response: { oldTodos: [], newTodos: todos },
    resultTokens: 80,
  };
}

function askCall(a: Actor, questions: readonly Question[]): ToolCall {
  const qs: JsonObject[] = questions.map((q) => ({
    question: q.question,
    header: q.header,
    options: q.options.map((o) => ({ label: o, description: `Opção: ${o}` })),
    multiSelect: false,
  }));
  const answers: JsonObject = {};
  for (const q of questions) answers[q.question] = q.answer;
  return {
    tool: 'AskUserQuestion',
    input: { questions: qs },
    durationMs: a.rng.int(3, 15),
    response: { questions: qs, answers },
    resultTokens: 120,
    humanMs: draw(a.rng, DIST.humanAnswerMs),
  };
}

// -------------------------------------------------------------------------------------- report text

function reportText(taskId: string, agent: string, status: string, summary: string): string {
  return `STATUS: ${status}\nTarefa: ${taskId} | Agente: ${agent}\n\n## O que foi feito\n- ${summary}\n\nRelatório completo em docs/techlead/relatorios/${taskId}-${agent}.md`;
}

function stoppedText(tool: string | undefined): string {
  const name = tool ?? 'ferramenta';
  return `Parei: a chamada ${name} foi bloqueada por hook com a mensagem "PreToolUse:${name} hook error: Parado pelo usuário via Escritório". Trabalho incompleto; nada mais foi alterado.`;
}

// ------------------------------------------------------------------------------------------- actors

function teamChild(
  world: World,
  parent: Actor,
  agentType: string,
  start: number,
  interventions?: SubTask['interventions'],
): Actor {
  const resolved = resolveAgent(agentType);
  if (resolved.kind !== 'team') throw new Error(`not a team agent: ${agentType}`);
  return createActor(world, {
    agentType,
    name: agentType,
    role: resolved.role === 'lead' ? 'lead' : 'sub',
    area: resolved.area,
    model: OPUS,
    effort: resolved.role === 'lead' ? 'xhigh' : 'high',
    parent,
    start,
    promptId: parent.promptId,
    ...(interventions ? { interventions } : {}),
    promptTokens: resolved.role === 'lead' ? TOKENS.agentPrompt.lead : TOKENS.agentPrompt.sub,
  });
}

function pairs<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

// ---------------------------------------------------------------------------------------------- sub

function areaHits(sub: SubTask): string[] {
  return [...sub.reads, ...sub.edits].slice(0, 4);
}

export function runSub(world: World, a: Actor, task: SubTask): string {
  const briefing = `docs/techlead/tarefas/${task.taskId}-${task.agent}.md`;
  callTools(world, a, [
    readCall(world, a, briefing, `# Tarefa ${task.taskId} — ${task.title}\nPara: ${task.agent}\n`),
  ]);
  // Contracts and references in parallel (up to 3 per message).
  const [firstReads, ...restReads] = pairs(task.reads, 3);
  const read = (r: string): ToolCall => readCall(world, a, r, task.readContent?.[r]);
  if (firstReads) callTools(world, a, firstReads.map(read));
  for (let i = 0; i < task.searches; i += 1) {
    const hits = areaHits(task);
    const call =
      i % 2 === 0
        ? globCall(
            world,
            a,
            `${(task.writes[0] ?? task.edits[0] ?? 'src/x.ts').split('/').slice(0, 2).join('/')}/**/*`,
            hits,
          )
        : grepCall(
            world,
            a,
            a.rng.pick([
              'export function',
              'TODO',
              'useState',
              'describe\\(',
              'model ',
              'z\\.object',
            ]),
            (task.edits[0] ?? task.reads[0] ?? '.').split('/').slice(0, 1).join('/'),
            hits,
          );
    callTools(world, a, [call]);
  }
  for (const url of task.webFetch ?? []) callTools(world, a, [webFetchCall(a, url)]);
  if (task.missingRead !== undefined)
    callTools(world, a, [missingReadCall(world, a, task.missingRead)]);
  for (const group of restReads) callTools(world, a, group.map(read));

  const shell = [...(task.shell ?? [])];
  let sinceShell = 0;
  const flushShell = (): void => {
    const next = shell.shift();
    if (next) callTools(world, a, [shellCall(a, next)]);
    sinceShell = 0;
  };
  const references = task.reads.length > 0 ? task.reads : [briefing];
  for (const w of task.writes) {
    // Looks at a reference (contract, sibling file) before writing, then sometimes fixes what it wrote.
    if (a.rng.chance(0.4)) callTools(world, a, [read(a.rng.pick(references))]);
    callTools(world, a, [writeCall(world, a, w, task.title)]);
    if (a.rng.chance(0.3)) callTools(world, a, [editCall(world, a, w, `${task.title} (ajuste)`)]);
    sinceShell += 1;
    if (sinceShell >= 3) flushShell();
  }
  for (const e of task.edits) {
    callTools(world, a, [readCall(world, a, e)]);
    if (a.rng.chance(0.3))
      callTools(world, a, [
        grepCall(
          world,
          a,
          a.rng.pick(['import ', 'export ', 'props']),
          e.split('/').slice(0, -1).join('/') || '.',
          [e],
        ),
      ]);
    callTools(world, a, [editCall(world, a, e, task.title)]);
    if (a.rng.chance(0.35)) callTools(world, a, [editCall(world, a, e, `${task.title} (ajuste)`)]);
    sinceShell += 1;
    if (sinceShell >= 3) flushShell();
  }
  while (shell.length > 0 && !a.stopped) flushShell();
  const produced = [...task.writes, ...task.edits];
  for (let i = 0; i < (task.cycles ?? 0) && produced.length > 0; i += 1) {
    const file = produced[i % produced.length] ?? '';
    callTools(world, a, [readCall(world, a, file)]);
    callTools(world, a, [editCall(world, a, file, `${task.title} (iteração ${String(i + 1)})`)]);
    const stem = (file.split('/').pop() ?? file).replace(/\.[^.]+$/, '');
    if (task.cycleCommand !== undefined) {
      callTools(world, a, [
        shellCall(a, {
          command: `${task.cycleCommand} ${stem}`,
          description: `Checa ${stem}`,
          speed: a.rng.chance(0.5) ? 'quick' : 'medium',
          stdout: 'ok',
        }),
      ]);
    } else {
      callTools(world, a, [
        grepCall(world, a, stem, file.split('/').slice(0, -1).join('/') || '.', [file]),
      ]);
    }
  }
  for (const v of task.verify) {
    callTools(world, a, [shellCall(a, v)]);
    if (v.fail !== undefined) {
      // Investigates the failure (reads the failing file, greps the symbol) and reports it with caveats.
      callTools(world, a, [
        readCall(world, a, a.rng.pick(produced.length > 0 ? produced : references)),
      ]);
      callTools(world, a, [grepCall(world, a, 'describe\\(|it\\(', '.', produced.slice(0, 2))]);
    } else if (produced.length > 0 && a.rng.chance(0.25)) {
      // Lint/type fix and re-run of the same command.
      callTools(world, a, [editCall(world, a, a.rng.pick(produced), 'correção de lint')]);
      callTools(world, a, [shellCall(a, v)]);
    }
  }
  if (produced.length > 0) {
    // Self-review before the report (agent prompt §5).
    callTools(world, a, [grepCall(world, a, 'TODO|console\\.log', '.', [])]);
    callTools(
      world,
      a,
      produced.slice(0, 2).map((f) => readCall(world, a, f)),
    );
  }
  callTools(world, a, [
    writeCall(
      world,
      a,
      `docs/techlead/relatorios/${task.taskId}-${task.agent}.md`,
      `Relatório ${task.taskId}`,
    ),
  ]);
  if (a.stopped) return finalMessage(world, a, stoppedText(a.deniedTool));
  return finalMessage(
    world,
    a,
    reportText(task.taskId, task.agent, task.report.status, task.report.summary),
  );
}

// --------------------------------------------------------------------------------------------- lead

function subSpawn(world: World, lead: Actor, sub: SubTask): SpawnSpec {
  return {
    agentType: sub.agent,
    description: `${sub.taskId} ${sub.title}`,
    prompt: `Leia e execute o briefing em docs/techlead/tarefas/${sub.taskId}-${sub.agent}.md`,
    make: (start): ChildRun => {
      const actor = teamChild(world, lead, sub.agent, start, sub.interventions);
      return { actor, run: () => runSub(world, actor, sub) };
    },
  };
}

export function runLead(world: World, a: Actor, task: LeadTask): string {
  callTools(world, a, [
    readCall(
      world,
      a,
      `docs/techlead/tarefas/${task.taskId}-${task.lead}.md`,
      `# Tarefa ${task.taskId} — ${task.title}\nPara: ${task.lead} | Tipo: ${task.type}\n`,
    ),
  ]);
  callTools(world, a, [
    readCall(world, a, 'docs/techlead/PLANO.md'),
    globCall(world, a, 'docs/**/*.md', task.reads.slice(0, 3)),
  ]);
  for (const group of pairs(task.reads, 2))
    callTools(
      world,
      a,
      group.map((r) => readCall(world, a, r)),
    );
  const subs = task.groups.flat();
  for (const sub of subs) {
    // Briefings are self-contained (PROTOCOLO §5): the lead checks an input of the front before writing it.
    const input = sub.reads[0];
    if (input !== undefined && a.rng.chance(0.5)) callTools(world, a, [readCall(world, a, input)]);
    callTools(world, a, [
      writeCall(
        world,
        a,
        `docs/techlead/tarefas/${sub.taskId}-${sub.agent}.md`,
        `Tarefa ${sub.taskId} — ${sub.title}`,
      ),
    ]);
  }
  const stoppedSubs = new Set<string>();
  for (const group of task.groups) {
    const text = group.length > 1 ? 'Escopos disjuntos: os subs rodam em paralelo.' : undefined;
    const result = spawn(
      world,
      a,
      group.map((s) => subSpawn(world, a, s)),
      text,
    );
    group.forEach((s, i) => {
      if (result.actors[i]?.stopped === true) stoppedSubs.add(s.taskId);
    });
    // A sub stopped by the user never wrote its report: the lead's Read of it fails.
    callTools(
      world,
      a,
      group.map((s) => {
        const report = `docs/techlead/relatorios/${s.taskId}-${s.agent}.md`;
        return stoppedSubs.has(s.taskId)
          ? missingReadCall(world, a, report)
          : readCall(world, a, report);
      }),
    );
  }
  // Review (PROTOCOLO §7): reads what the subs produced, greps for leftovers, re-runs the checks itself.
  const produced = subs
    .filter((sub) => !stoppedSubs.has(sub.taskId))
    .flatMap((sub) => [...sub.writes, ...sub.edits])
    .filter((f, i, all) => all.indexOf(f) === i);
  for (const group of pairs(produced.slice(0, 9), 3))
    callTools(
      world,
      a,
      group.map((f) => readCall(world, a, f)),
    );
  if (produced.length > 0)
    callTools(world, a, [grepCall(world, a, 'TODO|FIXME|console\\.log', '.', [])]);
  for (const r of task.review) callTools(world, a, [shellCall(a, r)]);
  if (task.correction) {
    for (const e of task.correction.edits) {
      callTools(world, a, [readCall(world, a, e)]);
      const stem = (e.split('/').pop() ?? e).replace(/\.[^.]+$/, '');
      callTools(world, a, [grepCall(world, a, stem, e.split('/').slice(0, 2).join('/'), [e])]);
      callTools(world, a, [editCall(world, a, e, `correção ${task.taskId}`, true)], {
        text: 'Correção feita pelo lead (regra de ouro).',
      });
    }
    for (const v of task.correction.verify) callTools(world, a, [shellCall(a, v)]);
  }
  callTools(world, a, [
    writeCall(
      world,
      a,
      `docs/techlead/relatorios/${task.taskId}-${task.lead}.md`,
      `Relatório ${task.taskId}`,
    ),
  ]);
  if (a.stopped) return finalMessage(world, a, stoppedText(a.deniedTool));
  return finalMessage(
    world,
    a,
    reportText(task.taskId, task.lead, task.report.status, task.report.summary),
  );
}

function leadSpawn(world: World, main: Actor, task: LeadTask): SpawnSpec {
  return {
    agentType: task.lead,
    description: `${task.taskId} ${task.title}`,
    prompt: `Leia e execute o briefing em docs/techlead/tarefas/${task.taskId}-${task.lead}.md`,
    make: (start): ChildRun => {
      const actor = teamChild(world, main, task.lead, start, task.interventions);
      return { actor, run: () => runLead(world, actor, task) };
    },
  };
}

// ------------------------------------------------------------------------------------------ visitor

function visitorSpawn(world: World, main: Actor, v: VisitorTask): SpawnSpec {
  return {
    agentType: v.agentType,
    description: v.description,
    prompt: v.prompt,
    make: (start): ChildRun => {
      const resolved = resolveAgent(v.agentType);
      const actor = createActor(world, {
        agentType: v.agentType,
        name: v.agentType,
        role: 'visitor',
        area: resolved.kind === 'team' ? resolved.area : 'visitante',
        model: v.agentType === 'Explore' ? HAIKU : OPUS,
        effort: 'medium',
        parent: main,
        start,
        promptId: main.promptId,
        promptTokens: [2_000, 4_000],
      });
      return {
        actor,
        run: () => {
          callTools(world, actor, [globCall(world, actor, '**/*', v.reads.slice(0, 5))]);
          for (let i = 1; i < v.searches; i += 1) {
            callTools(world, actor, [
              grepCall(
                world,
                actor,
                actor.rng.pick(['import', 'export', 'TODO', 'route']),
                '.',
                v.reads.slice(0, 3),
              ),
            ]);
          }
          for (const group of pairs(v.reads, 3))
            callTools(
              world,
              actor,
              group.map((r) => readCall(world, actor, r)),
            );
          for (const url of v.webFetch ?? []) callTools(world, actor, [webFetchCall(actor, url)]);
          return finalMessage(world, actor, v.result);
        },
      };
    },
  };
}

// ----------------------------------------------------------------------------------------- techlead

function runWave(world: World, main: Actor, wave: Wave, index: number, plan: string[]): void {
  for (const task of wave.tasks) {
    callTools(world, main, [
      writeCall(
        world,
        main,
        `docs/techlead/tarefas/${task.taskId}-${task.lead}.md`,
        `Tarefa ${task.taskId} — ${task.title}`,
      ),
    ]);
  }
  callTools(world, main, [
    editCall(world, main, 'docs/techlead/status.md', `onda ${wave.id} em andamento`),
    todoCall(main, plan, index - 1),
  ]);
  const text =
    wave.tasks.length > 1
      ? `Onda ${wave.id}: ${wave.title}. Leads em paralelo (escopos disjuntos).`
      : `Onda ${wave.id}: ${wave.title}.`;
  const result = spawn(
    world,
    main,
    wave.tasks.map((t) => leadSpawn(world, main, t)),
    text,
  );
  world.truth.waves.push({
    index,
    id: wave.id,
    leads: wave.tasks.map((t) => t.lead),
    start: Math.min(...result.pres),
    end: Math.max(...result.posts),
  });
  callTools(
    world,
    main,
    wave.tasks.map((t) =>
      readCall(world, main, `docs/techlead/relatorios/${t.taskId}-${t.lead}.md`),
    ),
  );
  callTools(world, main, [
    editCall(world, main, 'docs/techlead/status.md', `onda ${wave.id} concluída`),
  ]);
}

/** Runs the whole scenario on the main thread (the techlead is the main thread: no agent_id/agent_type). */
export function runTechlead(
  world: World,
  scenario: Scenario,
  startMs: number,
  waves: readonly Wave[],
): void {
  const main = createActor(world, {
    agentType: undefined,
    name: 'techlead',
    role: 'techlead',
    area: 'techlead',
    model: OPUS,
    effort: 'xhigh',
    parent: null,
    start: startMs,
    promptId: '',
    promptTokens: TOKENS.agentPrompt.techlead,
  });
  sessionStart(world, main);
  // First prompt: typed right after the session starts (no idle notification).
  main.t += main.rng.int(3_000, 20_000);
  userPrompt(world, main, scenario.initialPrompt);

  // Visitors before the plan (Explore reconnaissance is allowed to the techlead, PROTOCOLO §3).
  for (const v of scenario.visitorsBeforePlan) {
    const spec = visitorSpawn(world, main, v);
    if (v.background) {
      const bg = spawnBackground(world, main, spec);
      finalMessage(
        world,
        main,
        'Enquanto o Explore mapeia o repositório, aguardo o resultado para montar o questionário.',
      );
      stop(world, main, 'Aguardando o Explore.', [
        { id: bg.child.agentId ?? '', description: v.description, agentType: v.agentType },
      ]);
      taskNotification(world, main, {
        child: bg.child,
        toolUseId: bg.toolUseId,
        text: bg.text,
        description: v.description,
      });
    } else {
      spawn(world, main, [spec]);
    }
  }

  callTools(world, main, [globCall(world, main, '**/*.{md,json}', ['package.json', 'README.md'])]);
  for (const round of scenario.questionnaire) {
    callTools(world, main, [askCall(main, round)], { output: TOKENS.outputQuestion });
  }
  for (const f of scenario.planFiles)
    callTools(world, main, [writeCall(world, main, f, f.split('/').pop() ?? f)]);
  const planText = 'Plano pronto em docs/techlead/PLANO.md. Posso seguir com a execução em ondas?';
  finalMessage(world, main, planText);
  stop(world, main, planText);
  humanPrompt(world, main, scenario.approvalPrompt);

  const plan = waves.map((w) => `Onda ${w.id}: ${w.title}`);
  callTools(world, main, [todoCall(main, plan, 0)]);
  waves.forEach((wave, i) => {
    runWave(world, main, wave, i + 1, plan);
    if (scenario.compactAfterWave === i + 1) {
      compact(
        world,
        main,
        `<summary>Ondas ${waves
          .slice(0, i + 1)
          .map((w) => w.id)
          .join(', ')} concluídas; próxima: ${waves[i + 1]?.id ?? '-'}.</summary>`,
      );
    }
  });
  callTools(world, main, [
    writeCall(world, main, 'docs/techlead/relatorio-final.md', 'Relatório final'),
  ]);
  finalMessage(world, main, scenario.finalReport);
  stop(world, main, scenario.finalReport);
  sessionEnd(world, main);
}
