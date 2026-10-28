// QA-112 (O3-CORR ciclo 2, G-QA-02, SR-036/SR-037): the numbers of the control channel and of the hosted cards, by
// literal. A change of value must be deliberate (and update the contract docs), never silent.
import { describe, expect, it } from 'vitest';

import { DEFAULT_INTERACTION_TIMEOUT_MS } from '../../../session-host/worker/interactions.ts';
import { CARD_MIN_AGE_MS } from '../../ipc/handlers-hosted.ts';
import {
  CLIENT_MAX_WAIT_MS,
  MAX_CONTEXT_UNITS,
  MAX_HELD_PER_SESSION,
  MAX_PAUSE_MS,
  MAX_REQUEST_BYTES,
  MAX_USER_TEXT_UNITS,
  RELEASE_MARGIN_MS,
} from './ports.ts';

describe('numeric rules of the control and of the cards, by literal', () => {
  it('control channel (SR-036, SR-037, REC-04)', () => {
    expect(MAX_REQUEST_BYTES).toBe(65_536);
    expect(MAX_CONTEXT_UNITS).toBe(9_000);
    expect(MAX_USER_TEXT_UNITS).toBe(8_000);
    expect(CLIENT_MAX_WAIT_MS).toBe(570_000);
    expect(RELEASE_MARGIN_MS).toBe(5_000);
    expect(MAX_PAUSE_MS).toBe(565_000);
    expect(MAX_HELD_PER_SESSION).toBe(64);
  });

  it('hosted session cards: 30 min to answer, 700 ms before a card can be approved (SR-077)', () => {
    expect(DEFAULT_INTERACTION_TIMEOUT_MS).toBe(1_800_000);
    expect(CARD_MIN_AGE_MS).toBe(700);
  });
});
