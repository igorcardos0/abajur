import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { BALLOON_PHASES, type BalloonBudget, type BalloonInput } from '../ports.ts';
import { balloonFor, BALLOONS_VERSION } from './index.ts';
import {
  balloonDictionary,
  balloonExampleSchema,
  parseBalloonDictionary,
  type BalloonExample,
} from './dictionary.ts';
import { createBalloonMapper } from './mapper.ts';
import rawDictionary from '../../../../docs/design/ux/baloes.json' with { type: 'json' };

const examples: BalloonExample[] = balloonDictionary.examples.map((example) =>
  balloonExampleSchema.parse(example),
);

/** `exactOptionalPropertyTypes`: only the keys the example has are passed. */
function inputOf(example: BalloonExample): BalloonInput {
  const { phase, tool, target, projectDir, parent } = example.input;
  return {
    phase,
    ...(tool !== undefined && { tool }),
    ...(target !== undefined && { target }),
    ...(projectDir !== undefined && { projectDir }),
    ...(parent !== undefined && { parent }),
  };
}

const length = (text: string): number => Array.from(text).length;
const MARKER = '[redacted:';

function tool(target: string, name = 'Bash'): ReturnType<typeof balloonFor> {
  return balloonFor({ phase: 'tool', tool: name, target });
}

describe('baloes.json (the design contract)', () => {
  it('has the shape the code expects and exposes its version', () => {
    expect(BALLOONS_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
    expect(BALLOONS_VERSION).toBe(rawDictionary.version);
  });

  it('carries the 104 worked examples', () => {
    expect(examples.length).toBeGreaterThanOrEqual(104);
    expect(new Set(examples.map((example) => example.id)).size).toBe(examples.length);
  });

  it('fails early when the format changes', () => {
    const clone = (): Record<string, unknown> =>
      structuredClone<Record<string, unknown>>({ ...rawDictionary });

    expect(() => parseBalloonDictionary(null)).toThrow(/does not match/);

    const unknownKey = { ...clone(), surprise: true };
    expect(() => parseBalloonDictionary(unknownKey)).toThrow(/surprise|unrecognized/i);

    const noRules = { ...clone(), rules: [] };
    expect(() => parseBalloonDictionary(noRules)).toThrow(/does not match/);

    const withoutThinking = clone();
    withoutThinking.rules = (rawDictionary.rules as { match: { phase: string } }[]).filter(
      (rule) => rule.match.phase !== 'thinking',
    );
    expect(() => parseBalloonDictionary(withoutThinking)).toThrow(/no rule for phase "thinking"/);

    const badRegex = clone();
    const rules = structuredClone(rawDictionary.rules) as { match: { toolPattern?: string } }[];
    const mcp = rules.find((rule) => rule.match.toolPattern !== undefined);
    if (mcp?.match.toolPattern === undefined)
      throw new Error('fixture assumption: a toolPattern rule exists');
    mcp.match.toolPattern = '(unclosed';
    badRegex.rules = rules;
    expect(() => parseBalloonDictionary(badRegex)).toThrow(/regular expression/);

    const badPlaceholder = clone();
    const placeholderRules = structuredClone(rawDictionary.rules) as { template: string | null }[];
    const withTemplate = placeholderRules.find((rule) => rule.template?.includes('{file}'));
    if (withTemplate === undefined) throw new Error('fixture assumption: a {file} rule exists');
    withTemplate.template = 'Lendo {nope}';
    badPlaceholder.rules = placeholderRules;
    expect(() => parseBalloonDictionary(badPlaceholder)).toThrow(/does not match/);
  });
});

describe('balloonFor: the 104 examples of baloes.json', () => {
  it.each(examples.map((example) => [example.id, example] as const))('%s', (_id, example) => {
    expect(balloonFor(inputOf(example))).toEqual(example.expected);
  });

  it('gives the same output for the same input (pure)', () => {
    for (const example of examples) {
      expect(balloonFor(inputOf(example))).toEqual(balloonFor(inputOf(example)));
    }
  });

  it('keeps every example text within 28 code points', () => {
    for (const example of examples)
      expect(length(balloonFor(inputOf(example)).text ?? '')).toBeLessThanOrEqual(28);
  });
});

describe('balloonFor: the 60-point budget of the list and the panel', () => {
  it('shows more of a long path', () => {
    const input: BalloonInput = {
      phase: 'tool',
      tool: 'Edit',
      target: 'C:\\Users\\voce\\projetos\\loja\\apps\\web\\src\\app\\page.tsx',
      projectDir: 'C:\\Users\\voce\\projetos\\loja',
    };
    expect(balloonFor(input).text).toBe('Editando apps/…/page.tsx');
    expect(balloonFor(input, 60).text).toBe('Editando apps/web/src/app/page.tsx');
  });

  it('shows the whole domain and the whole program name', () => {
    expect(
      balloonFor(
        {
          phase: 'tool',
          tool: 'WebFetch',
          target: 'https://docs.um-subdominio-bem-comprido.exemplo.com/a',
        },
        60,
      ).text,
    ).toBe('Lendo docs.um-subdominio-bem-comprido.exemplo.com');
    expect(tool('meu-script-de-implantacao-final.sh --prod').text).toBe(
      'Rodando meu-script-de-impla…',
    );
    expect(
      balloonFor(
        { phase: 'tool', tool: 'Bash', target: 'meu-script-de-implantacao-final.sh --prod' },
        60,
      ).text,
    ).toBe('Rodando meu-script-de-implantacao-final');
  });

  it('prefers the technical agent name when it fits, the crachá label when it does not', () => {
    const input: BalloonInput = {
      phase: 'tool',
      tool: 'Agent',
      target: 'infra-cicd-observabilidade',
    };
    expect(balloonFor(input).text).toBe('Delegando ao CI/CD');
    expect(balloonFor(input, 60).text).toBe('Delegando ao infra-cicd-observabilidade');
  });

  it('never exceeds 60 code points', () => {
    for (const example of examples) {
      expect(length(balloonFor(inputOf(example), 60).text ?? '')).toBeLessThanOrEqual(60);
    }
  });
});

describe('balloonFor: what never goes into a balloon (baloes.md §2)', () => {
  it('hides command arguments, flags, values and secrets', () => {
    const secret = 'sk-live-Zq81xYtopSecret';
    const commands = [
      `curl -H "Authorization: Bearer ${secret}" https://api.exemplo.com/v1/users?token=${secret}`,
      `psql postgres://admin:${secret}@db.interno:5432/prod -c "drop table users"`,
      `git commit -m "troca a senha ${secret}"`,
      `pnpm test -- --reporter=${secret}`,
      `API_KEY=${secret} node server.js`,
      `$env:API_KEY='${secret}'; pwsh -File run.ps1 ${secret}`,
      `echo ${secret} | docker login --password-stdin`,
      `cmd /c "set TOKEN=${secret} && npm run build"`,
    ];
    for (const command of commands) {
      for (const name of ['Bash', 'PowerShell']) {
        const text = tool(command, name).text ?? '';
        expect(text).not.toContain(secret);
        expect(text).not.toContain('Zq81');
        expect(text).not.toContain('Bearer');
        expect(text).not.toContain('postgres');
        expect(text).not.toContain('admin');
      }
    }
  });

  it('uses only the class text or "Rodando <program>" for commands', () => {
    expect(tool('git push --force origin main').text).toBe('Usando o git');
    expect(tool('rm -rf /important --no-preserve-root').text).toBe('Rodando rm');
    expect(tool('docker run -e SECRET=abc --rm img').text).toBe('Usando o Docker');
  });

  it('does not echo the search text of Grep, Glob and WebSearch', () => {
    for (const name of ['Grep', 'Glob', 'WebSearch']) {
      const text = tool('senha-do-banco-123 api_key', name).text ?? '';
      expect(text).not.toMatch(/senha|api_key|123/);
    }
  });

  it('does not echo the question of AskUserQuestion, the body of SendMessage or the todo content', () => {
    for (const name of ['AskUserQuestion', 'SendMessage', 'TodoWrite', 'Task', 'ToolSearch']) {
      const text = tool('Posso apagar a pasta secreta-cliente?', name).text ?? '';
      expect(text).not.toMatch(/apagar|secreta|cliente|Posso/);
    }
  });

  it('shows only the domain of a URL: no scheme, credentials, port, path, query or hash', () => {
    const text =
      tool(
        'https://admin:hunter2@www.Exemplo.com:8443/caminho/segredo?token=abc123#frag',
        'WebFetch',
      ).text ?? '';
    expect(text).toBe('Lendo exemplo.com');
    for (const leak of [
      'admin',
      'hunter2',
      '8443',
      'caminho',
      'segredo',
      'token',
      'abc123',
      'frag',
      'https',
    ]) {
      expect(text).not.toContain(leak);
    }
    expect(tool('ftp://exemplo.com/a', 'WebFetch').text).toBe('Lendo uma página');
    expect(tool('javascript:alert(1)', 'WebFetch').text).toBe('Lendo uma página');
    expect(tool('http://[::1]:3000/a?b=c', 'WebFetch').text).toBe('Lendo [::1]');
  });

  it('shows only the file name of a path outside the project', () => {
    const input: BalloonInput = {
      phase: 'tool',
      tool: 'Read',
      target: 'C:\\Users\\voce\\Documents\\privado\\extrato.pdf',
      projectDir: 'C:\\Users\\voce\\projetos\\loja',
    };
    const text = balloonFor(input).text ?? '';
    expect(text).toBe('Lendo extrato.pdf');
    expect(text).not.toMatch(/Users|voce|privado|Documents/);
  });

  it('shows names outside the team catalog as "visitante" or the neutral fallback', () => {
    expect(tool('agente-secreto-do-cliente', 'Agent').text).toBe('Delegando a um visitante');
    expect(balloonFor({ phase: 'delivered', parent: 'cliente-vip' }).text).toBe(
      'Relatório entregue',
    );
    expect(tool('<script>alert(1)</script>', 'Skill').text).toBe('Usando um skill');
    expect(balloonFor({ phase: 'tool-error', tool: 'ferramenta.com:estranha' }).text).toBe(
      'Erro numa ferramenta',
    );
  });

  it('does not take prototype keys for catalog entries or command wrappers', () => {
    for (const name of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
      expect(tool(name, 'Agent').text).toBe('Delegando a um visitante');
      expect(balloonFor({ phase: 'delivered', parent: name }).text).toBe('Relatório entregue');
      // "__proto__" does not match the safe program pattern; the others are plain program names.
      expect(tool(`${name} --help`).text).toBe(
        name === '__proto__' ? 'Rodando um comando' : `Rodando ${name}`,
      );
    }
  });

  it('treats "$&" and "$1" in an untrusted value literally', () => {
    expect(tool('src/$&.ts', 'Edit').text).toBe('Editando src/$&.ts');
    expect(tool('$1', 'Skill').text).toBe('Usando um skill');
    expect(tool('$&-tool --x').text).toBe('Rodando um comando');
  });

  it('never shows the redaction marker, in any letter case', () => {
    const targets = [
      'C:\\keys\\[REDACTED:aws-access-key].txt',
      'src/[redacted:x]/a.ts',
      '[REDACTED:anthropic-key] --help',
      'https://[REDACTED:host].com/x',
      '[REDAC\u200BTED:ssh]',
      'skill:[REDACTED:x]',
    ];
    for (const target of targets) {
      for (const name of [
        'Read',
        'Edit',
        'Bash',
        'PowerShell',
        'WebFetch',
        'Skill',
        'Agent',
        'Task',
        'Grep',
        'Foo',
      ]) {
        for (const budget of [28, 60] as const) {
          const text = balloonFor({ phase: 'tool', tool: name, target }, budget).text ?? '';
          expect(text.toLowerCase()).not.toContain(MARKER);
        }
      }
    }
    expect(balloonFor({ phase: 'tool-error', tool: 'mcp__[REDACTED:x]__t' }).text).toBe(
      'Erro numa ferramenta',
    );
  });

  it('strips ANSI, bidi and zero-width characters before anything else', () => {
    expect(tool('\u001b[31msrc/a\u202E.ts\u001b[0m', 'Edit').text).toBe('Editando src/a.ts');
    expect(tool('pnpm\u0009test').text).toBe('Rodando testes');
    expect(tool('cd apps/web\npnpm test').text).toBe('Rodando testes');
    expect(tool('cd apps/web\r\nnpm run build').text).toBe('Rodando o build');
  });
});

describe('balloonFor: phases', () => {
  it('answers every phase of the reducer without a tool', () => {
    for (const phase of BALLOON_PHASES) {
      const output = balloonFor({ phase });
      expect(output.rule).toBeTruthy();
      expect(output.text === null || length(output.text) <= 28).toBe(true);
    }
  });

  it('falls back to the idle balloon for a phase the dictionary does not know (never crashes the renderer)', () => {
    const output = balloonFor({ phase: 'not-a-phase' as BalloonInput['phase'] });
    expect(output.rule).toBe('idle');
    expect(output.text).toBeNull();
  });

  it('throws only when the dictionary itself has no idle rule', () => {
    const noIdle = parseBalloonDictionary({
      ...structuredClone(rawDictionary),
      rules: rawDictionary.rules,
    });
    const mapper = createBalloonMapper({
      ...noIdle,
      rules: noIdle.rules.map((rule) =>
        rule.id === 'idle' ? { ...rule, match: { phase: 'sleeping' as const } } : rule,
      ),
    });
    expect(() => mapper({ phase: 'not-a-phase' as BalloonInput['phase'] })).toThrow(/idle/);
  });

  it('lets a pending permission win over the running tool', () => {
    expect(
      balloonFor({ phase: 'waiting-permission', tool: 'Bash', target: 'rm -rf dist' }).text,
    ).toBe('Esperando sua permissão');
  });
});

describe('balloonFor: properties', () => {
  const toolNames = fc.oneof(
    fc.constantFrom(
      'Read',
      'Edit',
      'Write',
      'Bash',
      'PowerShell',
      'WebFetch',
      'Agent',
      'Task',
      'Skill',
      'Grep',
      'mcp__github__create_issue',
    ),
    fc.string({ unit: 'binary', maxLength: 80 }),
    fc.string({ maxLength: 40 }).map((s) => `mcp__${s}__x`),
  );
  const targets = fc.oneof(
    fc.string({ unit: 'binary', maxLength: 400 }),
    fc.string({ maxLength: 400 }),
    fc
      .array(
        fc.constantFrom(
          'a',
          'b.ts',
          '..',
          '.',
          '[REDACTED:x]',
          '\\',
          '/',
          ' ',
          '$&',
          'é',
          '😀',
          '\u202E',
          '\u001b[0m',
        ),
        {
          maxLength: 40,
        },
      )
      .map((parts) => parts.join('')),
    fc.constantFrom(
      'pnpm test',
      'https://user:pw@host.com:1/p?q=1',
      '& "C:\\a b\\git.exe" status',
      'cmd /c "npm run build"',
      'a && b || c | d ; e\nf',
    ),
  );
  const inputs: fc.Arbitrary<BalloonInput> = fc.record(
    {
      phase: fc.constantFrom(...BALLOON_PHASES),
      tool: toolNames,
      target: targets,
      projectDir: fc.option(
        fc.oneof(fc.string({ maxLength: 60 }), fc.constantFrom('C:\\p\\x', '/home/u/x', '')),
        { nil: null },
      ),
      parent: fc.oneof(
        fc.string({ maxLength: 40 }),
        fc.constantFrom('techlead', 'lead-frontend', 'constructor'),
      ),
    },
    { requiredKeys: ['phase'] },
  );
  const budgets = fc.constantFrom<BalloonBudget>(28, 60);

  it('never throws, never exceeds the budget and never carries the marker', () => {
    fc.assert(
      fc.property(inputs, budgets, (input, budget) => {
        const output = balloonFor(input, budget);
        if (output.text !== null) {
          expect(length(output.text)).toBeLessThanOrEqual(budget);
          expect(output.text.toLowerCase()).not.toContain(MARKER);
        }
      }),
      { numRuns: 3000 },
    );
  });

  it('is deterministic', () => {
    fc.assert(
      fc.property(inputs, budgets, (input, budget) => {
        expect(balloonFor(input, budget)).toEqual(balloonFor(structuredClone(input), budget));
      }),
      { numRuns: 500 },
    );
  });

  it('never leaks a command argument', () => {
    const programs = fc.constantFrom('git', 'curl', 'pnpm', 'node', 'docker', 'unknowncli', 'rm');
    const flags = fc.constantFrom('--token', '-H', '--password', '-e', '--name', '-m');
    fc.assert(
      fc.property(
        programs,
        flags,
        fc.stringMatching(/^ZQ[0-9a-f]{12}$/),
        fc.constantFrom('Bash', 'PowerShell'),
        budgets,
        (program, flag, secret, name, budget) => {
          const output = balloonFor(
            { phase: 'tool', tool: name, target: `${program} ${flag} ${secret} "${secret}"` },
            budget,
          );
          expect(output.text ?? '').not.toContain(secret);
          expect(output.text ?? '').not.toContain('ZQ');
        },
      ),
      { numRuns: 500 },
    );
  });

  it('never leaks a URL path, query or credential', () => {
    fc.assert(
      fc.property(
        fc.stringMatching(/^[a-z][a-z0-9]{2,10}$/),
        fc.stringMatching(/^ZQ[0-9a-f]{12}$/),
        budgets,
        (host, secret, budget) => {
          const url = `https://${secret}:${secret}@${host}.com:8443/${secret}/x?k=${secret}#${secret}`;
          const output = balloonFor({ phase: 'tool', tool: 'WebFetch', target: url }, budget);
          expect(output.text ?? '').not.toContain(secret);
          expect(output.text).toBe(`Lendo ${host}.com`);
        },
      ),
      { numRuns: 300 },
    );
  });
});
