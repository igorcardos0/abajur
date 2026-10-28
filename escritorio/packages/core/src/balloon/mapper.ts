/**
 * Balloon mapper (docs/design/ux/baloes.md §5-§6): phase + tool + target -> phrase, balloon kind, animation, category
 * and sound, driven only by the dictionary. Pure and deterministic (no clock, no randomness, no locale).
 */
import type { BalloonBudget, BalloonInput, BalloonOutput } from '../ports.ts';
import { createCommandClassifier } from './command.ts';
import type { BalloonDictionary, BalloonRule } from './dictionary.ts';
import { createTextTools } from './text.ts';

const PLACEHOLDER = /\{(\w+)\}/;
const LEADING_DOT_SLASH = /^(\.\/)+/;
const DRIVE_ABSOLUTE = /^[A-Za-z]:\//;
const MCP_SERVER = /^mcp__(.+?)__/;
const PLUGIN_SEPARATOR = '_';

export type BalloonMapper = (input: BalloonInput, budget?: BalloonBudget) => BalloonOutput;

interface CompiledRule {
  rule: BalloonRule;
  tools: ReadonlySet<string> | null;
  toolPattern: RegExp | null;
}

/** Compiles the dictionary once; the returned function is the whole algorithm of baloes.md §5. */
export function createBalloonMapper(dict: BalloonDictionary): BalloonMapper {
  const text = createTextTools(dict);
  const { ellipsis } = text;
  const classify = createCommandClassifier(dict, text);
  const extraction = dict.extraction;

  const rules: CompiledRule[] = dict.rules.map((rule) => ({
    rule,
    tools: rule.match.tool === undefined ? null : new Set(rule.match.tool),
    toolPattern: rule.match.toolPattern === undefined ? null : new RegExp(rule.match.toolPattern),
  }));
  const idleRule = rules.find((compiled) => compiled.rule.match.phase === 'idle');
  // Own-key lookups only: "constructor" or "__proto__" in a target must not be taken for a catalog agent.
  const catalog = new Map(Object.entries(dict.badgeLabels));
  const fileExtension = new RegExp(extraction.file.extensionPattern);
  const connector = new RegExp(extraction.server.connectorPattern);
  const serverName = new RegExp(extraction.server.pattern);
  const skillName = new RegExp(extraction.skill.pattern);
  const toolName = new RegExp(extraction.tool.pattern);

  // ---- {file} -------------------------------------------------------------------------------------------------

  /** Name cut in the middle: start + ellipsis + end, the tail keeping the extension. */
  const middleTruncate = (name: string, budget: number): string => {
    if (text.length(name) <= budget) return name;
    const all = Array.from(name);
    const extension = fileExtension.exec(name)?.[0] ?? '';
    const available = Math.max(0, budget - 1);
    const tail = Math.min(
      all.length,
      available,
      Math.max(Math.ceil(available / 2), text.length(extension) + 1),
    );
    const head = available - tail;
    return `${all.slice(0, head).join('')}${ellipsis}${all.slice(all.length - tail).join('')}`;
  };

  const file = (
    target: string | undefined,
    projectDir: string | null | undefined,
    budget: number,
  ): string | null => {
    const cleaned = text.clean(target);
    if (cleaned === null || text.isRedacted(cleaned)) return null;
    const path = cleaned.replaceAll('\\', '/');
    const isAbsolute = DRIVE_ABSOLUTE.test(path) || path.startsWith('/');

    let relative: string | null = null;
    if (!isAbsolute) {
      relative = path.replace(LEADING_DOT_SLASH, '');
    } else if (projectDir !== null && projectDir !== undefined && projectDir !== '') {
      const root = projectDir.replaceAll('\\', '/').replace(/\/+$/, '');
      if (path.toLowerCase().startsWith(`${root.toLowerCase()}/`))
        relative = path.slice(root.length + 1);
    }

    const segments = (relative ?? path).split('/').filter((segment) => segment !== '');
    const basename = segments.at(-1) ?? '';
    if (basename === '') return null;
    if (relative !== null && !segments.includes('..')) {
      if (text.length(relative) <= budget) return relative;
      if (segments.length >= extraction.file.minSegmentsForElision) {
        const elided = `${segments[0] ?? ''}/${ellipsis}/${basename}`;
        if (text.length(elided) <= budget) return elided;
      }
    }
    return middleTruncate(basename, budget);
  };

  // ---- {domain} -----------------------------------------------------------------------------------------------

  const domain = (target: string | undefined, budget: number): string | null => {
    const cleaned = text.clean(target);
    if (cleaned === null || text.isRedacted(cleaned)) return null;
    let url: URL;
    try {
      url = new URL(cleaned);
    } catch {
      return null;
    }
    if (!extraction.domain.schemes.some((scheme) => scheme === url.protocol)) return null;
    let host = url.hostname.toLowerCase();
    const prefix = extraction.domain.stripPrefix;
    if (prefix !== '' && host.startsWith(prefix)) host = host.slice(prefix.length);
    return host === '' ? null : text.truncateStart(host, budget);
  };

  // ---- {server}, {tool}, {skill}, {agent}, {parent} ------------------------------------------------------------

  const server = (tool: string | undefined): string | null => {
    if (tool === undefined) return null;
    let name = MCP_SERVER.exec(tool)?.[1] ?? null;
    if (name === null || connector.test(name)) return null;
    if (name.startsWith(extraction.server.pluginPrefix)) {
      name = name.slice(extraction.server.pluginPrefix.length).split(PLUGIN_SEPARATOR)[0] ?? '';
    }
    return serverName.test(name) ? name : null;
  };

  const toolLabel = (tool: string | undefined): string | null => {
    if (tool === undefined) return null;
    if (tool.startsWith('mcp__')) return server(tool);
    return toolName.test(tool) ? tool : null;
  };

  const skill = (target: string | undefined): string | null => {
    const cleaned = text.clean(target);
    if (cleaned === null || text.isRedacted(cleaned) || !skillName.test(cleaned)) return null;
    return cleaned.includes(':') ? (cleaned.split(':').at(-1) ?? null) : cleaned;
  };

  /** Technical name when it fits; the badge label of the catalog when it does not; null outside the catalog. */
  const agent = (target: string | undefined, budget: number): string | null => {
    const cleaned = text.clean(target);
    if (cleaned === null) return null;
    const badge = catalog.get(cleaned);
    if (badge === undefined) return null;
    return text.length(cleaned) <= budget ? cleaned : badge;
  };

  const parent = (name: string | undefined): string | null =>
    name !== undefined && catalog.has(name) ? name : null;

  // ---- template filling --------------------------------------------------------------------------------------

  const fill = (template: string, input: BalloonInput, maxChars: number): string | null => {
    const placeholder = PLACEHOLDER.exec(template)?.[1];
    if (placeholder === undefined) return template;
    const budget = maxChars - text.length(template.replace(`{${placeholder}}`, ''));
    let value: string | null;
    switch (placeholder) {
      case 'file':
        value = file(input.target, input.projectDir, budget);
        break;
      case 'domain':
        value = domain(input.target, budget);
        break;
      case 'agent':
        value = agent(input.target, budget);
        break;
      case 'parent':
        value = parent(input.parent);
        break;
      case 'server':
        value = server(input.tool);
        break;
      case 'skill':
        value = skill(input.target);
        break;
      case 'tool':
        value = toolLabel(input.tool);
        break;
      default:
        value = null;
    }
    if (value === null) return null;
    const shown = text.truncateEnd(value, budget);
    // A function replacer: the value is untrusted and may contain "$&" or "$1".
    return template.replace(`{${placeholder}}`, () => shown);
  };

  const findRule = (input: BalloonInput): CompiledRule | undefined =>
    rules.find((compiled) => {
      const { match } = compiled.rule;
      if (match.phase !== input.phase) return false;
      if (compiled.tools !== null && (input.tool === undefined || !compiled.tools.has(input.tool)))
        return false;
      if (compiled.toolPattern !== null && !compiled.toolPattern.test(input.tool ?? ''))
        return false;
      return true;
    }) ?? idleRule;

  return (input, budget = dict.maxChars) => {
    const compiled = findRule(input);
    if (compiled === undefined) {
      // Only for a dictionary without an "idle" rule (the validated one always has it): an unknown phase falls back
      // to idle above, so a bad phase never crashes the renderer.
      throw new Error('baloes.json has no rule for the "idle" phase');
    }
    const { rule } = compiled;

    let phrase: string | null = null;
    let category = rule.category;
    if (rule.fromCommandClass === true) {
      const command = classify(input.target, budget);
      phrase = command.text;
      category = command.category;
    } else if (rule.template !== null) {
      phrase = fill(rule.template, input, budget) ?? rule.fallbackTemplate ?? null;
    }
    // Final guarantee: never above the budget, counted in code points.
    if (phrase !== null) phrase = text.truncateEnd(phrase, budget);

    return {
      rule: rule.id,
      text: phrase,
      balloon: rule.balloon,
      animation: rule.animation,
      category,
      sound: rule.sound,
    };
  };
}
