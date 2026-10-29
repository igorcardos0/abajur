// Contract v1.4 (hosted-perms): `PendingInteraction.sessionRule.scope` and `.target`. Only compatible additions:
// every v1.3 card stays valid, and `sessionRule` keeps meaning "the card offers 'aprovar para a sessão'".
import { describe, expect, it } from 'vitest';
import {
  IPC_CONTRACT,
  IPC_CONTRACT_VERSION,
  PendingInteractionSchema,
  SESSION_RULE_SCOPES,
  SessionRuleScopeSchema,
} from './ipc.ts';

const TS = '2026-10-28T12:00:00.000Z';
const v13Card = {
  requestId: '5b3c8e1a-6c0e-4f6b-9a67-0d1e2f3a4b51',
  toolUseId: 'toolu_01',
  sessionId: '2420a440-4efe-4f52-ba7b-770525fb8b92',
  agentId: null,
  kind: 'permission',
  toolName: 'Bash',
  input: { command: 'npm run build' },
  inputSha256: 'a'.repeat(64),
  sessionRule: { toolName: 'Bash', ruleContent: 'npm run build' },
  createdAt: TS,
  expiresAt: TS,
} as const;

const readCard = {
  ...v13Card,
  toolName: 'Read',
  input: { file_path: 'C:\\Users\\tester\\Projetos\\outro\\README.md' },
  sessionRule: {
    toolName: 'Read',
    ruleContent: '//c/Users/tester/Projetos/outro/README.md',
    scope: 'read_file',
    target: 'C:\\Users\\tester\\Projetos\\outro\\README.md',
  },
} as const;

describe('PendingInteraction.sessionRule (v1.4)', () => {
  it('is version 1.4', () => {
    expect(IPC_CONTRACT_VERSION).toBe('1.4');
  });

  it('lists the four scopes of v1.4 and edit_folder (USO-05); command_prefix was dropped by USO-05-CORR', () => {
    expect([...SESSION_RULE_SCOPES]).toEqual([
      'command',
      'domain',
      'read_file',
      'read_folder',
      'edit_folder',
    ]);
    // USO-05-CORR (security review): the host never offers a prefix command rule, so the scope no longer exists.
    expect([...SESSION_RULE_SCOPES]).not.toContain('command_prefix');
  });

  it('a v1.3 card (no scope, no target) and a card without a rule stay valid', () => {
    expect(PendingInteractionSchema.safeParse(v13Card).success).toBe(true);
    const { sessionRule: _rule, ...noRule } = v13Card;
    expect(PendingInteractionSchema.safeParse(noRule).success).toBe(true);
  });

  it('accepts every scope with a target, in the push and in listPendingInteractions', () => {
    for (const scope of SESSION_RULE_SCOPES) {
      const card = { ...readCard, sessionRule: { ...readCard.sessionRule, scope } };
      expect(PendingInteractionSchema.safeParse(card).success, scope).toBe(true);
      expect(IPC_CONTRACT.onInteractionRequest.payload.safeParse(card).success, scope).toBe(true);
      expect(
        IPC_CONTRACT.listPendingInteractions.output.safeParse({ items: [card] }).success,
        scope,
      ).toBe(true);
    }
  });

  it('rejects an unknown scope, an extra field and a target over 4,096 characters', () => {
    // `command_prefix` is rejected now (USO-05-CORR dropped it); the host emits only the exact `command`.
    for (const bad of ['write', 'read', 'READ_FILE', 'command_prefix', '', 1]) {
      expect(SessionRuleScopeSchema.safeParse(bad).success, String(bad)).toBe(false);
    }
    const extra = { ...readCard, sessionRule: { ...readCard.sessionRule, destination: 'session' } };
    expect(PendingInteractionSchema.safeParse(extra).success).toBe(false);
    const long = {
      ...readCard,
      sessionRule: { ...readCard.sessionRule, target: 'x'.repeat(4097) },
    };
    expect(PendingInteractionSchema.safeParse(long).success).toBe(false);
  });

  it('the answer did not change: the renderer still sends only the decision (SR-093)', () => {
    const answer = {
      sessionId: v13Card.sessionId,
      requestId: v13Card.requestId,
      toolUseId: v13Card.toolUseId,
      inputSha256: v13Card.inputSha256,
      decision: 'allow_session',
    };
    expect(IPC_CONTRACT.answerPermission.input.safeParse(answer).success).toBe(true);
    for (const smuggled of [
      { updatedPermissions: [] },
      { sessionRule: readCard.sessionRule },
      { scope: 'read_folder' },
    ]) {
      expect(
        IPC_CONTRACT.answerPermission.input.safeParse({ ...answer, ...smuggled }).success,
      ).toBe(false);
    }
  });
});
