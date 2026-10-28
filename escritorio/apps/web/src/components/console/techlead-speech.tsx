'use client';

import type { NormalizedEvent } from '@escritorio/contracts';
import { useMemo, useState } from 'react';

import { MarkdownView } from '@/components/untrusted/markdown-view';
import { openExternal } from '@/components/untrusted/open-external';
import { UntrustedContent } from '@/components/untrusted/untrusted-content';
import { formatClock } from '@/lib/format';
import { t } from '@/lib/i18n';
import { useIpcPages, useIpcSubscription } from '@/lib/ipc';

// What the TechLead says in the conversation of a hosted session (L-09, approximation). The contract has no event for the
// text of the assistant yet (`assistant_text`), so the console shows the text of the END OF EACH TURN: the `stop` event of the
// main thread carries it in `payload.result` (SDK, the final message of the turn) or `payload.last_assistant_message`
// (hook `Stop`). Both arrive already masked by the main.
//
// It is AGENT content: it only reaches the screen through `UntrustedContent` + `MarkdownView`, with the origin and the time
// as the label. The payload is opaque JSON, so every field is read defensively: anything that is not a non-empty string
// (a number, an object, a missing field, blanks only) makes no bubble.
export interface Speech {
  readonly id: string;
  readonly atMs: number;
  readonly text: string;
}

/** The most text of one speech kept in memory; the view shows 64 KB and offers "Mostrar mais" for the rest. */
export const MAX_SPEECH_CHARS = 262_144;

function textOf(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  if (value.trim() === '') return null;
  return value.length > MAX_SPEECH_CHARS ? value.slice(0, MAX_SPEECH_CHARS) : value;
}

/** The speech of one event, or `null`: only the `stop` of the main thread counts (a sub-agent has its own panel). */
export function speechOf(event: NormalizedEvent): Speech | null {
  if (event.kind !== 'stop' || event.agent_id !== undefined) return null;
  const text = textOf(event.payload.result) ?? textOf(event.payload.last_assistant_message);
  if (text === null) return null;
  const atMs = Date.parse(event.ts);
  if (!Number.isFinite(atMs)) return null;
  return { id: event.event_id, atMs, text };
}

/**
 * The speeches of a list of events, oldest first. When the SDK and the hook both report the end of the same turn the text is
 * the same: the second one is not repeated.
 */
export function speechesOf(events: readonly NormalizedEvent[]): Speech[] {
  const seen = new Set<string>();
  const found: Speech[] = [];
  for (const event of events) {
    if (seen.has(event.event_id)) continue;
    seen.add(event.event_id);
    const speech = speechOf(event);
    if (speech !== null) found.push(speech);
  }
  found.sort((a, b) => a.atMs - b.atMs);
  const result: Speech[] = [];
  for (const speech of found) {
    if (result[result.length - 1]?.text !== speech.text) result.push(speech);
  }
  return result;
}

/** The `stop` events of the session: the ones already stored plus the ones that arrive while the console is open. */
export function useTechLeadSpeech(sessionId: string): readonly Speech[] {
  const stored = useIpcPages('getSessionTimeline', { sessionId, kinds: ['stop'] }, { maxItems: 500 });
  const [arrived, setArrived] = useState<readonly NormalizedEvent[]>([]);
  useIpcSubscription('onEvents', ({ events }) => {
    const mine = events.filter(
      (event) => event.session_id === sessionId && event.kind === 'stop',
    );
    if (mine.length > 0) setArrived((current) => [...current, ...mine]);
  });
  return useMemo(
    () => speechesOf([...stored.items, ...arrived]),
    [stored.items, arrived],
  );
}

export interface SpeechBubbleProps {
  readonly text: string;
  readonly atMs: number;
}

/** The left bubble of the conversation: label "TechLead · 21:41", then the Markdown of the text, in the untrusted frame. */
export function SpeechBubble({ text, atMs }: SpeechBubbleProps) {
  return (
    <div className="flex max-w-full flex-col items-start">
      <UntrustedContent
        variant="bubble"
        origin={{
          kind: 'agent-text',
          agent: t('console.agent', { rotulo: t('painel.role.techlead'), hora: formatClock(atMs) }),
        }}
        className="max-w-full"
      >
        <MarkdownView source={text} onOpenExternal={openExternal} />
      </UntrustedContent>
    </div>
  );
}
