// QA-112 (O3-CORR ciclo 2, G-QA-02): every rule with a number has a test that fails if the VALUE changes. The other
// tests use the constants themselves (`MAX_STRING_LENGTH + 1`), so any value passed; these write the literal.
import { describe, expect, it } from 'vitest';

import { IPC_CONTRACT, MAX_MESSAGE_CHARS, MAX_PAGE_LIMIT, MAX_STRING_LENGTH } from './ipc.ts';

describe('numeric rules of the IPC contract, by literal', () => {
  it('64 KiB of text per string, 8 000 characters per message, page of 200', () => {
    expect(MAX_STRING_LENGTH).toBe(65_536);
    expect(MAX_MESSAGE_CHARS).toBe(8_000);
    expect(MAX_PAGE_LIMIT).toBe(200);
    expect(IPC_CONTRACT.listProjects.input.safeParse({ limit: 200 }).success).toBe(true);
    expect(IPC_CONTRACT.listProjects.input.safeParse({ limit: 201 }).success).toBe(false);
  });

  it('20 answers every 10 s per session (USO-11); 10 messages a minute per agent; 30 control actions a minute', () => {
    expect(IPC_CONTRACT.answerQuestion.rateLimit).toEqual({
      max: 20,
      windowMs: 10_000,
      per: 'session',
    });
    expect(IPC_CONTRACT.answerPermission.rateLimit).toEqual({
      max: 20,
      windowMs: 10_000,
      per: 'session',
    });
    // Both answers share ONE window (the same limit object): 20 in total, not 20 of each.
    expect(IPC_CONTRACT.answerQuestion.rateLimit).toBe(IPC_CONTRACT.answerPermission.rateLimit);
    expect(IPC_CONTRACT.sendMessage.rateLimit).toEqual({ max: 10, windowMs: 60_000, per: 'agent' });
    expect(IPC_CONTRACT.pauseAgent.rateLimit).toEqual({ max: 30, windowMs: 60_000, per: 'app' });
  });
});
