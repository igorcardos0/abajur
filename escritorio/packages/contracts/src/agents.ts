import { z } from 'zod';

/**
 * Catalog of the 41 agents of the team (source: ~/.claude/time-dev/PROTOCOLO.md §1). Names match the
 * `agent_type` reported by Claude Code: confirmed in the SDK `system/init` `agents` list (spike g1,
 * tests/fixtures/spike/payloads/sdk/system-init-g1-user.json) — plain names, no plugin prefix.
 */
export const AGENT_AREAS = [
  'techlead',
  'frontend',
  'backend',
  'dados',
  'infra',
  'design',
  'qa',
  'seguranca',
  'mobile',
  'video',
  'social',
] as const;
export type AgentArea = (typeof AGENT_AREAS)[number];

export const AGENT_ROLES = ['techlead', 'lead', 'sub'] as const;
export type AgentRole = (typeof AGENT_ROLES)[number];

export const AgentAreaSchema = z.enum(AGENT_AREAS);
export const AgentRoleSchema = z.enum(AGENT_ROLES);

export const AgentEntrySchema = z.strictObject({
  name: z.string().regex(/^[a-z][a-z0-9-]{1,63}$/),
  area: AgentAreaSchema,
  role: AgentRoleSchema,
  /** Parent in the hierarchy: sub -> its lead, lead -> techlead, techlead -> null. */
  lead: z.string().nullable(),
  /** Short PT-BR label for badges and lists. */
  label: z.string().min(1).max(40),
});
export type AgentEntry = z.infer<typeof AgentEntrySchema>;

type LeadArea = Exclude<AgentArea, 'techlead'>;

const LEAD_LABELS: Record<LeadArea, string> = {
  frontend: 'Lead de Frontend',
  backend: 'Lead de Backend',
  dados: 'Lead de Dados',
  infra: 'Lead de Infra',
  design: 'Lead de Design',
  qa: 'Lead de QA',
  seguranca: 'Lead de Segurança',
  mobile: 'Lead de Mobile',
  video: 'Lead de Vídeo',
  social: 'Lead de Mídia Social',
};

const SUBS: Record<LeadArea, readonly (readonly [name: string, label: string])[]> = {
  frontend: [
    ['frontend-ui', 'UI'],
    ['frontend-performance-seo', 'Performance e SEO'],
    ['frontend-cro-analytics', 'CRO e Analytics'],
  ],
  backend: [
    ['backend-api', 'API'],
    ['backend-dados-cache', 'Dados e Cache'],
    ['backend-async-integracoes', 'Assíncrono e Integrações'],
  ],
  dados: [
    ['dados-modelagem', 'Modelagem'],
    ['dados-pipelines', 'Pipelines'],
    ['dados-warehouse-qualidade', 'Warehouse e Qualidade'],
  ],
  infra: [
    ['infra-iac-cloud', 'IaC e Cloud'],
    ['infra-kubernetes-escala', 'Kubernetes e Escala'],
    ['infra-cicd-observabilidade', 'CI/CD e Observabilidade'],
  ],
  design: [
    ['design-marca-artes', 'Marca e Artes'],
    ['design-icones-fontes', 'Ícones e Fontes'],
    ['design-ux-ui', 'UX e UI'],
  ],
  qa: [
    ['qa-unit-integracao', 'Unit e Integração'],
    ['qa-e2e-visual-a11y', 'E2E, Visual e A11y'],
    ['qa-performance-carga', 'Performance e Carga'],
  ],
  seguranca: [
    ['seguranca-codigo', 'Código'],
    ['seguranca-auth-dados', 'Auth e Dados'],
    ['seguranca-infra-supplychain', 'Infra e Supply Chain'],
  ],
  mobile: [
    ['mobile-app', 'App'],
    ['mobile-dados-offline', 'Dados Offline'],
    ['mobile-release-eas', 'Release (EAS)'],
  ],
  video: [
    ['video-editor', 'Editor e Roteirista'],
    ['video-finalizador', 'Finalizador (FFmpeg)'],
    ['video-motion-designer', 'Motion Designer'],
  ],
  social: [
    ['social-estrategista', 'Estrategista de Conteúdo'],
    ['social-redator', 'Redator de Posts'],
    ['social-designer', 'Designer de Posts'],
  ],
};

function buildCatalog(): readonly AgentEntry[] {
  const entries: AgentEntry[] = [
    { name: 'techlead', area: 'techlead', role: 'techlead', lead: null, label: 'TechLead' },
  ];
  for (const area of AGENT_AREAS) {
    if (area === 'techlead') continue;
    const leadName = `lead-${area}`;
    entries.push({
      name: leadName,
      area,
      role: 'lead',
      lead: 'techlead',
      label: LEAD_LABELS[area],
    });
    for (const [name, label] of SUBS[area]) {
      entries.push({ name, area, role: 'sub', lead: leadName, label });
    }
  }
  return Object.freeze(entries.map((e) => Object.freeze(e)));
}

/** The 41 team agents, in hierarchy order (techlead, then each lead followed by its subs). */
export const AGENT_CATALOG: readonly AgentEntry[] = buildCatalog();

const BY_NAME: ReadonlyMap<string, AgentEntry> = new Map(AGENT_CATALOG.map((e) => [e.name, e]));

/** Built-in Claude Code agent types (seen in system/init: `claude`, `Explore`, `general-purpose`, `Plan`, `statusline-setup`). */
export const BUILTIN_AGENT_TYPES: readonly string[] = Object.freeze([
  'claude',
  'Explore',
  'general-purpose',
  'Plan',
  'statusline-setup',
]);

export const VISITOR_REASONS = ['main', 'internal', 'builtin', 'plugin', 'unknown'] as const;
export type VisitorReason = (typeof VISITOR_REASONS)[number];

export interface TeamAgent extends AgentEntry {
  readonly kind: 'team';
}

export interface VisitorAgent {
  readonly kind: 'visitor';
  /** The raw `agent_type` (untrusted text: escape before display), or null when absent. */
  readonly name: string | null;
  /**
   * - `main`: no `agent_type` (main thread of a session; the reducer decides whether it is the techlead);
   * - `internal`: empty `agent_type` (Claude Code internal agent, e.g. the `/compact` summarizer);
   * - `builtin`: a built-in type (`general-purpose`, `Explore`...);
   * - `plugin`: a plugin agent (`plugin:agent`);
   * - `unknown`: any other type (project or user agent outside the team).
   */
  readonly reason: VisitorReason;
  readonly label: string;
}

export type ResolvedAgent = TeamAgent | VisitorAgent;

/**
 * `main` is the main thread of a session the user started in the Claude Code chat without the /techlead: it shows
 * up as "Claude Códigos", the in-house joke name the user picked on 2026-10-29.
 */
const VISITOR_LABELS: Record<VisitorReason, string> = {
  main: 'Claude Códigos',
  internal: 'Agente interno',
  builtin: 'Visitante',
  plugin: 'Visitante (plugin)',
  unknown: 'Visitante',
};

function visitor(name: string | null, reason: VisitorReason): VisitorAgent {
  return { kind: 'visitor', name, reason, label: VISITOR_LABELS[reason] };
}

/**
 * Maps an `agent_type` to the team catalog. Exact, case-sensitive match only: anything else is a typed
 * "visitor" (RF-03). A project agent that reuses a team name (e.g. a repository shipping its own
 * `techlead`) cannot be told apart here; see docs/contratos/eventos.md (RD-05).
 */
export function resolveAgent(agentType?: string | null): ResolvedAgent {
  if (agentType === undefined || agentType === null) return visitor(null, 'main');
  if (agentType === '') return visitor('', 'internal');
  const entry = BY_NAME.get(agentType);
  if (entry) return { kind: 'team', ...entry };
  if (BUILTIN_AGENT_TYPES.includes(agentType)) return visitor(agentType, 'builtin');
  if (agentType.includes(':')) return visitor(agentType, 'plugin');
  return visitor(agentType, 'unknown');
}

export function isTeamAgent(agentType?: string | null): boolean {
  return agentType !== undefined && agentType !== null && BY_NAME.has(agentType);
}
