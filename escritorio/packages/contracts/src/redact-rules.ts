import { z } from 'zod';

/**
 * Shared masking rules file (docs/contratos/redact-regras.md, REC-06): data, not code, consumed by the native hook
 * (Rust, `include_str!`) and by `packages/core` (TS). This module is pure (no I/O): the zod schema of the file, the
 * checker of the regex subset common to both engines (Rust `regex` crate and JS `RegExp` with the `u` flag) and the
 * canonical form whose SHA-256 feeds `REDACT_VERSION` (SR-067; the hash itself is computed in packages/core, O1).
 */

export const REDACT_RULES_FORMAT_VERSION = 1;

/** Marker types: closed list in `[a-z0-9_]{1,40}` (threat model §4.13). */
export const MARKER_TYPE_PATTERN = /^[a-z0-9_]{1,40}$/;
export const RULE_ID_PATTERN = /^[a-z][a-z0-9_]{1,63}$/;
export const GROUP_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]{0,31}$/;
const SEMVER_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

export const RULE_KINDS = [
  'prefix',
  'format',
  'assignment',
  'pem_block',
  'jwt',
  'url_userinfo',
  'header',
  'entropy',
] as const;
export type RuleKind = (typeof RULE_KINDS)[number];

/** Normalized views every implementation scans (SR-054), in this order. */
export const VIEW_IDS = ['raw', 'json_unescape', 'clean', 'percent_decode', 'base64'] as const;

export const MAX_PATTERN_LENGTH = 2000;
/** Upper bound of any `{n,m}` (keeps the Rust NFA small and the JS backtracking bounded). */
export const MAX_REPETITION = 16384;

// ------------------------------------------------------------------------------------- regex subset

export const REGEX_SUBSET_VIOLATIONS = [
  'lookaround',
  'backreference',
  'shorthand_class',
  'word_boundary',
  'unicode_property',
  'dot',
  'unbounded_quantifier',
  'quantifier_too_large',
  'nested_quantifier',
  'quantified_alternation',
  'inline_flags',
  'unnamed_group',
  'python_named_group',
  'invalid_group_name',
  'escape_not_allowed',
  'literal_brace',
  'nested_class',
  'class_set_operation',
  'ambiguous_class_bracket',
  'empty_class',
  'unterminated',
  'too_long',
] as const;
export type RegexSubsetViolation = (typeof REGEX_SUBSET_VIOLATIONS)[number];

export interface SubsetIssue {
  readonly code: RegexSubsetViolation;
  /** Index in the pattern (UTF-16), for the message. */
  readonly at: number;
}

/** Characters that may be escaped anywhere (both engines accept `\` + these). */
const SYNTAX_ESCAPES = new Set([
  '\\',
  '.',
  '*',
  '+',
  '?',
  '(',
  ')',
  '[',
  ']',
  '{',
  '}',
  '|',
  '^',
  '$',
]);
const HEX = /^[0-9A-Fa-f]$/;

interface GroupFrame {
  hasAlternation: boolean;
  hasQuantifier: boolean;
}

/**
 * Checks a pattern against the subset common to Rust `regex` and JS `RegExp` (`u` flag) — see
 * docs/contratos/redact-regras.md §5. Returns every violation found (empty = allowed). It is a syntactic check:
 * the pattern must also compile in both engines (tested separately).
 */
export function findRegexSubsetViolations(pattern: string): SubsetIssue[] {
  const issues: SubsetIssue[] = [];
  const add = (code: RegexSubsetViolation, at: number): void => {
    issues.push({ code, at });
  };
  if (pattern.length > MAX_PATTERN_LENGTH) add('too_long', 0);

  const stack: GroupFrame[] = [{ hasAlternation: false, hasQuantifier: false }];
  const top = (): GroupFrame =>
    stack[stack.length - 1] ?? { hasAlternation: false, hasQuantifier: false };
  /** Frame of the group just closed (the atom a following quantifier applies to). */
  let lastClosed: GroupFrame | null = null;
  let atomStart = false;
  let i = 0;

  const readQuantifier = (at: number): { max: number; len: number } | null => {
    const c = pattern[at];
    if (c === '?') return { max: 1, len: 1 };
    if (c === '*' || c === '+') return { max: Number.POSITIVE_INFINITY, len: 1 };
    if (c !== '{') return null;
    const m = /^\{(\d{1,6})(,(\d{0,6}))?\}/.exec(pattern.slice(at));
    if (!m) return null;
    const min = Number(m[1]);
    const max =
      m[2] === undefined
        ? min
        : m[3] === '' || m[3] === undefined
          ? Number.POSITIVE_INFINITY
          : Number(m[3]);
    if (max < min) return null;
    return { max, len: m[0].length };
  };

  while (i < pattern.length) {
    const c = pattern[i] ?? '';
    if (c === '\\') {
      const n = pattern[i + 1];
      if (n === undefined) {
        add('unterminated', i);
        break;
      }
      if ('dDwWsS'.includes(n)) add('shorthand_class', i);
      else if ('bB'.includes(n)) add('word_boundary', i);
      else if ('pP'.includes(n)) add('unicode_property', i);
      else if (/[1-9]/.test(n) || n === 'k') add('backreference', i);
      else if (n === 'x') {
        if (!(HEX.test(pattern[i + 2] ?? '') && HEX.test(pattern[i + 3] ?? '')))
          add('escape_not_allowed', i);
        else i += 2;
      } else if (n === 'u') {
        const hex = pattern.slice(i + 2, i + 6);
        if (!/^[0-9A-Fa-f]{4}$/.test(hex)) add('escape_not_allowed', i);
        else i += 4;
      } else if (!'tnr'.includes(n) && !SYNTAX_ESCAPES.has(n)) add('escape_not_allowed', i);
      i += 2;
      atomStart = true;
      lastClosed = null;
    } else if (c === '[') {
      // Character class: ASCII ranges and escapes only, no nesting / set operations (Rust syntax), no `[]`.
      let j = i + 1;
      if (pattern[j] === '^') j += 1;
      if (pattern[j] === ']')
        add(pattern[j + 1] === undefined ? 'empty_class' : 'ambiguous_class_bracket', j);
      let closed = false;
      while (j < pattern.length) {
        const d = pattern[j] ?? '';
        if (d === '\\') {
          const n = pattern[j + 1] ?? '';
          if ('dDwWsS'.includes(n)) add('shorthand_class', j);
          else if ('bB'.includes(n)) add('word_boundary', j);
          else if ('pP'.includes(n)) add('unicode_property', j);
          else if (n === 'x') {
            if (!(HEX.test(pattern[j + 2] ?? '') && HEX.test(pattern[j + 3] ?? '')))
              add('escape_not_allowed', j);
            else j += 2;
          } else if (n === 'u') {
            if (!/^[0-9A-Fa-f]{4}$/.test(pattern.slice(j + 2, j + 6))) add('escape_not_allowed', j);
            else j += 4;
          } else if (!'tnr-'.includes(n) && !SYNTAX_ESCAPES.has(n)) add('escape_not_allowed', j);
          j += 2;
          continue;
        }
        if (d === '[') add('nested_class', j);
        const pair = pattern.slice(j, j + 2);
        if (pair === '&&' || pair === '--' || pair === '~~') add('class_set_operation', j);
        if (d === ']') {
          closed = true;
          break;
        }
        j += 1;
      }
      if (!closed) {
        add('unterminated', i);
        break;
      }
      i = j + 1;
      atomStart = true;
      lastClosed = null;
    } else if (c === '(') {
      if (pattern[i + 1] === '?') {
        const rest = pattern.slice(i + 2);
        if (rest.startsWith(':')) i += 3;
        else if (
          rest.startsWith('=') ||
          rest.startsWith('!') ||
          rest.startsWith('<=') ||
          rest.startsWith('<!')
        ) {
          add('lookaround', i);
          i += 3;
        } else if (rest.startsWith('P<')) {
          add('python_named_group', i);
          i += 4;
        } else if (rest.startsWith('<')) {
          const m = /^<([^>]{0,64})>/.exec(rest);
          if (!m || !GROUP_NAME_PATTERN.test(m[1] ?? '')) add('invalid_group_name', i);
          i += 2 + (m ? m[0].length : 1);
        } else {
          add('inline_flags', i);
          i += 2;
        }
      } else {
        add('unnamed_group', i);
        i += 1;
      }
      stack.push({ hasAlternation: false, hasQuantifier: false });
      atomStart = false;
      lastClosed = null;
    } else if (c === ')') {
      const frame = stack.length > 1 ? stack.pop() : undefined;
      if (!frame) add('unterminated', i);
      lastClosed = frame ?? null;
      if (frame) {
        // What a group contains also counts for the groups around it (a quantifier applied to any of them).
        if (frame.hasQuantifier) top().hasQuantifier = true;
        if (frame.hasAlternation) top().hasAlternation = true;
      }
      i += 1;
      atomStart = true;
    } else if (c === '|') {
      top().hasAlternation = true;
      i += 1;
      atomStart = false;
      lastClosed = null;
    } else if (c === '.') {
      add('dot', i);
      i += 1;
      atomStart = true;
      lastClosed = null;
    } else if (c === '*' || c === '+' || c === '?' || c === '{') {
      const q = readQuantifier(i);
      if (q === null) {
        add('literal_brace', i);
        i += 1;
        continue;
      }
      if (!atomStart) {
        add('literal_brace', i);
        i += q.len;
        continue;
      }
      if (q.max === Number.POSITIVE_INFINITY) add('unbounded_quantifier', i);
      else if (q.max > MAX_REPETITION) add('quantifier_too_large', i);
      if (lastClosed && q.max > 1) {
        if (lastClosed.hasQuantifier) add('nested_quantifier', i);
        if (lastClosed.hasAlternation) add('quantified_alternation', i);
      }
      top().hasQuantifier = true;
      i += q.len;
      if (pattern[i] === '?') i += 1; // lazy
      atomStart = false;
      lastClosed = null;
    } else if (c === '}' || c === ']') {
      add('literal_brace', i);
      i += 1;
    } else {
      i += 1;
      atomStart = true;
      lastClosed = null;
    }
  }
  if (stack.length > 1) add('unterminated', pattern.length);
  return issues;
}

/** Named groups declared in a pattern, in order. */
export function namedGroups(pattern: string): string[] {
  return [...pattern.matchAll(/\(\?<([A-Za-z_][A-Za-z0-9_]{0,31})>/g)].map((m) => m[1] ?? '');
}

// ------------------------------------------------------------------------------------------- schema

const MarkerType = z.string().regex(MARKER_TYPE_PATTERN);

const SubsetPattern = z
  .string()
  .min(1)
  .max(MAX_PATTERN_LENGTH)
  .superRefine((p, ctx) => {
    for (const issue of findRegexSubsetViolations(p)) {
      ctx.addIssue({
        code: 'custom',
        message: `regex fora do subconjunto: ${issue.code} (posição ${String(issue.at)})`,
      });
    }
  });

const CorpusRef = z.string().regex(/^[PN]-\d{3}$/);

export const RuleVectorSchema = z.strictObject({
  input: z.string().min(1).max(8192),
  /** Exact substrings the mask group must capture (in order). */
  masked: z.array(z.string().min(1)).min(1),
  /** Substrings that must survive the masking. */
  preserved: z.array(z.string().min(1)),
});

export const RedactRuleSchema = z
  .strictObject({
    id: z.string().regex(RULE_ID_PATTERN),
    kind: z.enum(RULE_KINDS),
    description: z.string().min(1).max(300),
    pattern: SubsetPattern,
    /** Declared per rule (each engine applies it its own way: `i` flag / `RegexBuilder::case_insensitive`). */
    case_insensitive: z.boolean(),
    /** Named group replaced by the marker. */
    mask_group: z.string().regex(GROUP_NAME_PATTERN),
    /** Named groups kept verbatim (context: variable name, operator, `Bearer `, URL scheme/user/host). */
    preserve_groups: z.array(z.string().regex(GROUP_NAME_PATTERN)),
    marker_type: MarkerType,
    /** Higher first; an overlapping match of a lower-priority rule is dropped. */
    priority: z.int().min(0).max(1000),
    /** Literal pre-filter: the rule only runs when one of them occurs (lower case when `case_insensitive`). */
    literals: z.array(z.string().min(2).max(64)).min(1),
    /** Entropy post-filter (kind `entropy`; SR-059) — mask only when the masked text passes it. */
    entropy_filter: z.boolean(),
    /** Identifier exclusions apply to the masked text (SR-059). */
    identifier_exclusions: z.boolean(),
    /** Value-reference exclusions apply to the masked text (SR-058). */
    reference_exclusions: z.boolean(),
    tests: z.strictObject({
      positive: z.array(RuleVectorSchema).min(1),
      negative: z.array(z.string().min(1).max(8192)).min(1),
      corpus_refs: z.array(CorpusRef),
    }),
  })
  .superRefine((rule, ctx) => {
    const groups = namedGroups(rule.pattern);
    if (!groups.includes(rule.mask_group))
      ctx.addIssue({
        code: 'custom',
        path: ['mask_group'],
        message: 'mask_group ausente do padrão',
      });
    for (const g of rule.preserve_groups) {
      if (!groups.includes(g))
        ctx.addIssue({
          code: 'custom',
          path: ['preserve_groups'],
          message: `grupo ${g} ausente do padrão`,
        });
    }
    if (rule.preserve_groups.includes(rule.mask_group))
      ctx.addIssue({
        code: 'custom',
        path: ['preserve_groups'],
        message: 'mask_group não pode ser preservado',
      });
    if (new Set(groups).size !== groups.length)
      ctx.addIssue({ code: 'custom', path: ['pattern'], message: 'grupo nomeado repetido' });
    if (rule.case_insensitive && rule.literals.some((l) => l !== l.toLowerCase()))
      ctx.addIssue({
        code: 'custom',
        path: ['literals'],
        message: 'literais em minúsculas quando case_insensitive',
      });
    if (rule.kind === 'entropy' && !rule.entropy_filter)
      ctx.addIssue({
        code: 'custom',
        path: ['entropy_filter'],
        message: 'regra de entropia exige entropy_filter',
      });
  });
export type RedactRule = z.infer<typeof RedactRuleSchema>;

const ExclusionSchema = z.strictObject({
  id: z.string().regex(RULE_ID_PATTERN),
  description: z.string().min(1).max(300),
  /** Full-match pattern (anchored with `^...$`), same subset as the rules. */
  pattern: SubsetPattern.refine(
    (p) => p.startsWith('^') && p.endsWith('$'),
    'exclusão deve ser ancorada (^...$)',
  ),
  tests: z.strictObject({
    match: z.array(z.string().min(1)).min(1),
    no_match: z.array(z.string().min(1)).min(1),
    corpus_refs: z.array(CorpusRef),
  }),
});

const ViewSchema = z.discriminatedUnion('id', [
  z.strictObject({ id: z.literal('raw') }),
  z.strictObject({ id: z.literal('json_unescape'), depth: z.int().min(1).max(3) }),
  z.strictObject({
    id: z.literal('clean'),
    strip: z.array(z.enum(['ansi_csi', 'ansi_osc', 'zero_width', 'soft_hyphen'])),
    to_space: z.array(z.string().regex(/^U\+[0-9A-F]{4}$/)),
    nfkc: z.boolean(),
    crlf_to_lf: z.boolean(),
  }),
  z.strictObject({
    id: z.literal('percent_decode'),
    contexts: z.array(z.enum(['url', 'userinfo', 'form'])),
  }),
  z.strictObject({
    id: z.literal('base64'),
    min_length: z.int().min(8),
    min_printable_permille: z.int().min(0).max(1000),
    max_sequences: z.int().min(1),
    max_decoded_bytes: z.int().min(1),
    levels: z.int().min(1).max(2),
  }),
]);

export const RedactRulesFileSchema = z
  .strictObject({
    format_version: z.literal(REDACT_RULES_FORMAT_VERSION),
    /** Semver of the catalog; REDACT_VERSION = `<catalog_version>+<sha256(canonical)[0..12]>` (SR-067). */
    catalog_version: z.string().regex(SEMVER_PATTERN),
    marker: z.strictObject({
      prefix: z.literal('[REDACTED:'),
      suffix: z.literal(']'),
      type_pattern: z.literal('^[a-z0-9_]{1,40}$'),
    }),
    marker_types: z.array(MarkerType).min(1),
    fail_closed: z.strictObject({
      marker_type: MarkerType,
      max_input_bytes: z.int().min(1),
      reasons: z
        .array(z.enum(['exception', 'budget_exceeded', 'too_large', 'invalid_spool_line']))
        .min(1),
    }),
    not_located_marker_type: MarkerType,
    views: z.array(ViewSchema).min(1),
    keywords: z.strictObject({
      assignment_suffixes: z.array(z.string().regex(/^[a-z_]{3,32}$/)).min(1),
      headers: z.array(z.string().regex(/^[a-z][a-z-]{1,40}$/)).min(1),
    }),
    entropy: z.strictObject({
      min_length: z.int().min(8),
      /** Shannon entropy threshold in millibits per character (integers keep the canonical form portable). */
      min_millibits_per_char: z.int().min(1000).max(8000),
      after_keyword_max_chars: z.int().min(1).max(256),
      continuation_line: z.boolean(),
    }),
    identifier_exclusions: z.array(ExclusionSchema),
    reference_exclusions: z.array(ExclusionSchema),
    rules: z.array(RedactRuleSchema).min(1),
  })
  .superRefine((file, ctx) => {
    const types = new Set(file.marker_types);
    const ids = new Set<string>();
    file.rules.forEach((rule, i) => {
      if (!types.has(rule.marker_type))
        ctx.addIssue({
          code: 'custom',
          path: ['rules', i, 'marker_type'],
          message: 'marker_type fora da lista fechada',
        });
      if (ids.has(rule.id))
        ctx.addIssue({ code: 'custom', path: ['rules', i, 'id'], message: 'id repetido' });
      ids.add(rule.id);
    });
    for (const t of [file.fail_closed.marker_type, file.not_located_marker_type]) {
      if (!types.has(t))
        ctx.addIssue({
          code: 'custom',
          path: ['marker_types'],
          message: `marker_type ${t} ausente`,
        });
    }
    if (file.views[0]?.id !== 'raw')
      ctx.addIssue({ code: 'custom', path: ['views'], message: 'a primeira visão é raw' });
  });
export type RedactRulesFile = z.infer<typeof RedactRulesFileSchema>;

// ------------------------------------------------------------------------------------ canonical form

/**
 * Canonical JSON of the rules file (RFC 8785 JCS for this data): keys sorted by UTF-16 code units, no whitespace,
 * strings escaped as `JSON.stringify` does, numbers as ECMAScript `Number#toString`. The file only has integers and
 * ASCII keys, so `serde_json` with sorted maps produces the same bytes (proved by tests/fixtures/spike/redact-compat).
 * Its SHA-256 (first 12 hex) is the build part of `REDACT_VERSION` — computed in packages/core (O1).
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('canonicalJson: non-finite number');
    return JSON.stringify(value);
  }
  if (typeof value === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj)
      .filter((k) => obj[k] !== undefined)
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`;
  }
  throw new TypeError(`canonicalJson: unsupported ${typeof value}`);
}

/**
 * Validates the file and returns its canonical form (used for `REDACT_VERSION`). The schema has no defaults, so the
 * validated object has exactly the keys of the file and both implementations hash the same bytes.
 */
export function canonicalizeRedactRules(file: unknown): string {
  RedactRulesFileSchema.parse(file);
  return canonicalJson(file);
}
