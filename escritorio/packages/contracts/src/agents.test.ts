import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AGENT_CATALOG, AgentEntrySchema, isTeamAgent, resolveAgent } from './agents.ts';

const TEAM = {
  techlead: null,
  'lead-frontend': ['frontend-ui', 'frontend-performance-seo', 'frontend-cro-analytics'],
  'lead-backend': ['backend-api', 'backend-dados-cache', 'backend-async-integracoes'],
  'lead-dados': ['dados-modelagem', 'dados-pipelines', 'dados-warehouse-qualidade'],
  'lead-infra': ['infra-iac-cloud', 'infra-kubernetes-escala', 'infra-cicd-observabilidade'],
  'lead-design': ['design-marca-artes', 'design-icones-fontes', 'design-ux-ui'],
  'lead-qa': ['qa-unit-integracao', 'qa-e2e-visual-a11y', 'qa-performance-carga'],
  'lead-seguranca': ['seguranca-codigo', 'seguranca-auth-dados', 'seguranca-infra-supplychain'],
  'lead-mobile': ['mobile-app', 'mobile-dados-offline', 'mobile-release-eas'],
  'lead-video': ['video-editor', 'video-finalizador', 'video-motion-designer'],
  'lead-social': ['social-estrategista', 'social-redator', 'social-designer'],
} as const;

describe('AGENT_CATALOG', () => {
  it('has the 41 agents of PROTOCOLO §1 with valid entries', () => {
    expect(AGENT_CATALOG).toHaveLength(41);
    expect(new Set(AGENT_CATALOG.map((a) => a.name)).size).toBe(41);
    for (const entry of AGENT_CATALOG) expect(AgentEntrySchema.parse(entry)).toEqual(entry);
  });

  it('encodes the hierarchy: techlead -> leads -> subs', () => {
    expect(resolveAgent('techlead')).toMatchObject({
      kind: 'team',
      role: 'techlead',
      lead: null,
      area: 'techlead',
    });
    for (const [lead, subs] of Object.entries(TEAM)) {
      if (subs === null) continue;
      const area = lead.replace('lead-', '');
      expect(resolveAgent(lead)).toMatchObject({
        kind: 'team',
        role: 'lead',
        lead: 'techlead',
        area,
      });
      for (const sub of subs) {
        expect(resolveAgent(sub)).toMatchObject({ kind: 'team', role: 'sub', lead, area });
      }
    }
    expect(AGENT_CATALOG.filter((a) => a.role === 'lead')).toHaveLength(10);
    expect(AGENT_CATALOG.filter((a) => a.role === 'sub')).toHaveLength(30);
  });

  it('has short PT-BR labels', () => {
    expect(resolveAgent('lead-backend')).toMatchObject({ label: 'Lead de Backend' });
    expect(resolveAgent('backend-api')).toMatchObject({ label: 'API' });
    for (const entry of AGENT_CATALOG) expect(entry.label.length).toBeLessThanOrEqual(40);
  });

  it('is frozen', () => {
    expect(Object.isFrozen(AGENT_CATALOG)).toBe(true);
    expect(Object.isFrozen(AGENT_CATALOG[0])).toBe(true);
  });

  it('matches the agent names reported by the real SDK system/init (spike g1)', () => {
    const init = JSON.parse(
      readFileSync(
        new URL(
          '../../../tests/fixtures/spike/payloads/sdk/system-init-g1-user.json',
          import.meta.url,
        ),
        'utf8',
      ),
    ) as { agents: string[] };
    // The spike predates the video and social media sectors (2026-10-29): every team agent it saw is in the
    // catalog, and the catalog only adds the eight agents of those two sectors on top of it.
    const team = init.agents.filter((name) => isTeamAgent(name));
    const added = AGENT_CATALOG.filter((a) => a.area === 'video' || a.area === 'social').map(
      (a) => a.name,
    );
    expect(team.sort()).toEqual(
      AGENT_CATALOG.map((a) => a.name)
        .filter((name) => !added.includes(name))
        .sort(),
    );
    expect(added).toEqual([
      'lead-video',
      'video-editor',
      'video-finalizador',
      'video-motion-designer',
      'lead-social',
      'social-estrategista',
      'social-redator',
      'social-designer',
    ]);
  });
});

describe('resolveAgent visitors', () => {
  it.each([
    [undefined, 'main', null],
    [null, 'main', null],
    ['', 'internal', ''],
    ['general-purpose', 'builtin', 'general-purpose'],
    ['Explore', 'builtin', 'Explore'],
    ['Plan', 'builtin', 'Plan'],
    ['claude', 'builtin', 'claude'],
    ['statusline-setup', 'builtin', 'statusline-setup'],
    ['code-simplifier:code-simplifier', 'plugin', 'code-simplifier:code-simplifier'],
    ['rust-review:rust-review-worker', 'plugin', 'rust-review:rust-review-worker'],
    ['spike-a', 'unknown', 'spike-a'],
    ['Techlead', 'unknown', 'Techlead'],
    ['lead-backend ', 'unknown', 'lead-backend '],
    ['__proto__', 'unknown', '__proto__'],
    ['constructor', 'unknown', 'constructor'],
  ] as const)('%j -> visitor %s', (agentType, reason, name) => {
    const r = resolveAgent(agentType);
    expect(r).toMatchObject({ kind: 'visitor', reason, name });
    expect(r.label.length).toBeGreaterThan(0);
    expect(isTeamAgent(agentType)).toBe(false);
  });
});
