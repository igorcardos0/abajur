/**
 * Shape and loading of the balloon dictionary (docs/design/ux/baloes.json, owned by the design).
 *
 * The JSON is the single source of every phrase, class and pattern the balloon can show: this package never writes
 * a phrase in code. The shape is validated with zod when the module loads (fail early if the design changes the
 * format) and mirrors docs/design/ux/baloes.schema.json (strict objects everywhere).
 */
import { z } from 'zod';

import { BALLOON_ANIMATIONS, BALLOON_KINDS, BALLOON_PHASES, BALLOON_SOUNDS } from '../ports.ts';
import rawDictionary from '../../../../docs/design/ux/baloes.json' with { type: 'json' };

const idPattern = /^[a-z][a-z0-9-]*$/;
const rangePattern = /^U\+[0-9A-F]{4,6}(-U\+[0-9A-F]{4,6})?$/;
const templatePattern = /^[^{}]*(\{(file|domain|program|agent|parent|server|skill|tool)\}[^{}]*)?$/;

function isRegexSource(source: string): boolean {
  try {
    new RegExp(source, 'u');
    return true;
  } catch {
    try {
      new RegExp(source);
      return true;
    } catch {
      return false;
    }
  }
}

const id = z.string().regex(idPattern);
const regexSource = z
  .string()
  .min(1)
  .refine(isRegexSource, { message: 'not a valid regular expression' });
const stringList = z.array(z.string());
const balloonText = z.string().min(1).max(28);

const phaseSchema = z.enum(BALLOON_PHASES);
const soundSchema = z.enum(BALLOON_SOUNDS).nullable();

const ruleSchema = z.strictObject({
  id,
  description: z.string().optional(),
  match: z.strictObject({
    phase: phaseSchema,
    tool: z
      .array(z.string().regex(/^[A-Za-z][A-Za-z0-9_]*$/))
      .min(1)
      .optional(),
    toolPattern: regexSource.optional(),
  }),
  template: z.string().min(1).max(40).regex(templatePattern).nullable(),
  fallbackTemplate: balloonText.optional(),
  fromCommandClass: z.literal(true).optional(),
  balloon: z.enum(BALLOON_KINDS),
  animation: z.enum(BALLOON_ANIMATIONS),
  category: id,
  sound: soundSchema,
});

const commandMatcherSchema = z
  .strictObject({
    program: stringList.optional(),
    args0: stringList.optional(),
    anyArg: stringList.optional(),
    script: stringList.optional(),
  })
  .refine((m) => m.program !== undefined || m.script !== undefined, {
    message: 'a command matcher needs "program" or "script"',
  });

const commandClassSchema = z.strictObject({
  id: z.string().min(1),
  text: balloonText,
  category: id,
  match: z.array(commandMatcherSchema).min(1),
});

const categorySchema = z.strictObject({
  icon: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
  label: z.string().min(1).max(40),
});

const extractionSchema = z.strictObject({
  stripRanges: z.array(z.string().regex(rangePattern)).min(1),
  ansi: z.string(),
  whitespace: z.string(),
  redactedMarker: z.string().min(1),
  file: z.strictObject({
    order: z.array(z.string()),
    minSegmentsForElision: z.number().int().min(2),
    extensionPattern: regexSource,
    outsideProject: z.literal('basename'),
  }),
  domain: z.strictObject({
    schemes: z.array(z.enum(['http:', 'https:'])).min(1),
    stripPrefix: z.string(),
    truncate: z.literal('start'),
  }),
  program: z.strictObject({
    pattern: regexSource,
    extensions: z.array(z.string().regex(/^\.[a-z0-9]+$/)),
    truncate: z.literal('end'),
  }),
  server: z.strictObject({
    pluginPrefix: z.string(),
    connectorPattern: regexSource,
    pattern: regexSource,
    truncate: z.literal('end'),
  }),
  skill: z.strictObject({ pattern: regexSource, truncate: z.literal('end') }),
  tool: z.strictObject({ pattern: regexSource, truncate: z.literal('end') }),
  agent: z.strictObject({
    source: z.string(),
    overflow: z.literal('badgeLabel'),
    outsideCatalog: z.literal('fallbackTemplate'),
  }),
});

const commandParsingSchema = z.strictObject({
  separators: z.array(z.string().min(1)).min(1),
  assignments: z.array(regexSource),
  trivial: stringList,
  wrappers: stringList,
  execWrappers: z.record(z.string(), stringList),
  shellWrappers: z.record(z.string(), stringList),
  runners: stringList,
  runnerSubcommands: stringList,
  flagsWithValue: stringList,
  knownBinaries: stringList,
});

/** One worked example of the dictionary: the same input must give exactly this output (they are the tests). */
export const balloonExampleSchema = z.strictObject({
  id,
  note: z.string().optional(),
  input: z.strictObject({
    phase: phaseSchema,
    tool: z.string().optional(),
    target: z.string().optional(),
    projectDir: z.string().nullable().optional(),
    parent: z.string().optional(),
  }),
  expected: z.strictObject({
    rule: id,
    text: balloonText.nullable(),
    balloon: z.enum(BALLOON_KINDS),
    animation: z.enum(BALLOON_ANIMATIONS),
    category: id,
    sound: soundSchema,
  }),
});
export type BalloonExample = z.infer<typeof balloonExampleSchema>;

export const balloonDictionarySchema = z
  .strictObject({
    $schema: z.string().optional(),
    $comment: z.string().optional(),
    version: z.string().regex(/^\d+\.\d+\.\d+$/),
    maxChars: z.literal(28),
    ellipsis: z.literal('…'),
    font: z.string(),
    extraction: extractionSchema,
    badgeLabels: z.record(z.string(), z.string().min(1).max(10)),
    categories: z.record(id, categorySchema),
    commandParsing: commandParsingSchema,
    commandClasses: z.array(commandClassSchema).min(1),
    genericCommand: z.strictObject({
      template: z.string().regex(/\{program\}/),
      fallbackTemplate: balloonText,
      category: id,
    }),
    rules: z.array(ruleSchema).min(1),
    // The examples are validated by balloonExampleSchema in the tests; the runtime does not need them.
    examples: z.array(z.unknown()),
  })
  .superRefine((dict, ctx) => {
    const fail = (message: string): void => {
      ctx.addIssue({ code: 'custom', message });
    };
    for (const phase of BALLOON_PHASES) {
      if (!dict.rules.some((rule) => rule.match.phase === phase))
        fail(`no rule for phase "${phase}"`);
    }
    const ruleIds = new Set<string>();
    for (const rule of dict.rules) {
      if (ruleIds.has(rule.id)) fail(`duplicated rule id "${rule.id}"`);
      ruleIds.add(rule.id);
      if (!(rule.category in dict.categories))
        fail(`rule "${rule.id}": unknown category "${rule.category}"`);
      if (rule.fromCommandClass === true && rule.template !== null) {
        fail(`rule "${rule.id}": fromCommandClass requires template null`);
      }
    }
    for (const cls of dict.commandClasses) {
      if (!(cls.category in dict.categories))
        fail(`command class "${cls.id}": unknown category "${cls.category}"`);
    }
    if (!(dict.genericCommand.category in dict.categories))
      fail('genericCommand: unknown category');
    if (!dict.rules.some((rule) => rule.fromCommandClass === true))
      fail('no rule with fromCommandClass');
    const last = dict.rules.at(-1);
    if (last?.match.tool !== undefined || last?.match.toolPattern !== undefined) {
      fail('the last rule must be the catch-all of the "tool" phase');
    }
  });

export type BalloonDictionary = z.infer<typeof balloonDictionarySchema>;
export type BalloonRule = BalloonDictionary['rules'][number];

/** Validates a parsed JSON against the dictionary shape; throws a readable error when the format changed. */
export function parseBalloonDictionary(raw: unknown): BalloonDictionary {
  const result = balloonDictionarySchema.safeParse(raw);
  if (!result.success) {
    const issues = result.error.issues
      .slice(0, 8)
      .map((issue) => `${issue.path.map(String).join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`baloes.json does not match the expected format: ${issues}`);
  }
  return result.data;
}

/** The design dictionary, validated once when the module loads. */
export const balloonDictionary: BalloonDictionary = parseBalloonDictionary(rawDictionary);

/** Version of baloes.json in use (semver, docs/design/ux/baloes.md changelog). */
export const BALLOONS_VERSION: string = balloonDictionary.version;
