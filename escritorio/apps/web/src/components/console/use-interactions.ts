'use client';

import type { NormalizedEvent, Problem } from '@escritorio/contracts';
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';

import { useToast } from '@/components/feedback/toast';
import { problemText } from '@/lib/format/problem';
import { t } from '@/lib/i18n';
import { useEscritorio, useIpcQuery, useIpcSubscription } from '@/lib/ipc';

import {
  HISTORY_KINDS,
  buildHistory,
  sameRequest,
  type HistoryNote,
} from './history-model';
import type { PendingInteraction, Resolution, ThreadInteraction } from './interaction-model';

// The pending requests of one hosted session (docs/design/ux/console-sessao.md sections 4 and 7 to 9): the list read from
// `listPendingInteractions`, the ones that arrive by `onInteractionRequest`, and how each one ends (`onInteractionResolved`
// or the answer of this window). Requests are kept after they are answered, as a summary, for the life of the window.
export interface ThreadState {
  readonly items: readonly ThreadInteraction[];
}

type Action =
  | {
      readonly type: 'add';
      readonly interactions: readonly PendingInteraction[];
      readonly nowMs: number;
    }
  /** USO-13: the requests of the timeline, in their final state. A real request (pending list, push) wins over them. */
  | { readonly type: 'history'; readonly items: readonly ThreadInteraction[] }
  | { readonly type: 'resolve'; readonly requestId: string; readonly resolution: Resolution }
  | {
      readonly type: 'remote';
      readonly requestId: string;
      readonly outcome: 'answered' | 'denied' | 'expired' | 'aborted' | 'session_closed';
      readonly nowMs: number;
    }
  | { readonly type: 'replace'; readonly interaction: PendingInteraction }
  | { readonly type: 'restart-guard'; readonly requestId: string }
  /** The host has no session rule for this request after all: the card stops offering "Aprovar para esta sessão". */
  | { readonly type: 'drop-session-rule'; readonly requestId: string };

function byCreation(a: ThreadInteraction, b: ThreadInteraction): number {
  return a.interaction.createdAt < b.interaction.createdAt
    ? -1
    : a.interaction.createdAt > b.interaction.createdAt
      ? 1
      : a.arrivedAtMs - b.arrivedAtMs;
}

export function threadReducer(state: ThreadState, action: Action): ThreadState {
  switch (action.type) {
    case 'add': {
      const known = new Set(state.items.map((item) => item.interaction.requestId));
      const fresh = action.interactions.filter((i) => !known.has(i.requestId));
      if (fresh.length === 0) return state;
      // A request that the timeline already showed (it was recorded before it reached this window) is the same card: the real
      // one takes its place, so it can be answered.
      let kept = state.items;
      for (const interaction of fresh) {
        const twin = kept.find(
          (item) =>
            item.historic === true &&
            item.resolution === null &&
            sameRequest(interaction, item.interaction),
        );
        if (twin !== undefined) kept = kept.filter((item) => item !== twin);
      }
      const added: ThreadInteraction[] = fresh.map((interaction) => ({
        interaction,
        resolution: null,
        arrivedAtMs: action.nowMs,
        epoch: 0,
        changed: false,
      }));
      return { items: [...kept, ...added].sort(byCreation) };
    }
    case 'history': {
      const known = new Set(state.items.map((item) => item.interaction.requestId));
      // Each real card covers at most one request of the timeline.
      const real = state.items.filter((item) => item.historic !== true);
      const taken = new Set<ThreadInteraction>();
      const fresh = action.items.filter((candidate) => {
        if (known.has(candidate.interaction.requestId)) return false;
        const twin = real.find(
          (item) => !taken.has(item) && sameRequest(item.interaction, candidate.interaction),
        );
        if (twin === undefined) return true;
        taken.add(twin);
        return false;
      });
      if (fresh.length === 0) return state;
      return { items: [...state.items, ...fresh].sort(byCreation) };
    }
    case 'resolve':
      return {
        items: state.items.map((item) =>
          item.interaction.requestId === action.requestId && item.resolution === null
            ? { ...item, resolution: action.resolution }
            : item,
        ),
      };
    case 'remote': {
      const resolution: Resolution =
        action.outcome === 'expired'
          ? { kind: 'expired', atMs: action.nowMs }
          : action.outcome === 'aborted'
            ? { kind: 'aborted', atMs: action.nowMs }
            : action.outcome === 'session_closed'
              ? { kind: 'session-closed', atMs: action.nowMs }
              : { kind: 'already-answered', atMs: action.nowMs };
      return threadReducer(state, { type: 'resolve', requestId: action.requestId, resolution });
    }
    case 'replace':
      return {
        items: state.items.map((item) =>
          item.interaction.requestId === action.interaction.requestId
            ? { ...item, interaction: action.interaction, epoch: item.epoch + 1, changed: true }
            : item,
        ),
      };
    case 'restart-guard':
      return {
        items: state.items.map((item) =>
          item.interaction.requestId === action.requestId
            ? { ...item, epoch: item.epoch + 1 }
            : item,
        ),
      };
    case 'drop-session-rule':
      return {
        items: state.items.map((item) => {
          if (item.interaction.requestId !== action.requestId) return item;
          const { sessionRule: _dropped, ...interaction } = item.interaction;
          return { ...item, interaction };
        }),
      };
  }
}

/** How an answer ended, for the card that sent it. */
export type AnswerResult =
  /** Sent and applied: the card shows its summary. */
  | 'done'
  /** The native dialog was cancelled: the card is pending again. */
  | 'cancelled'
  /** The input changed (`INPUT_HASH_MISMATCH`): the card was reloaded and its guard restarted. */
  | 'changed'
  /** The request is no longer open (answered, expired): the card shows the real state. */
  | 'closed'
  /** "Aprovar para esta sessão" refused because the host has no rule for it (`CONFLICT`): the card keeps the other two. */
  | 'no-session-rule'
  /** Anything else: a toast was shown and the card stays pending when it can be tried again. */
  | 'error';

export interface PermissionAnswer {
  readonly decision: 'allow_once' | 'deny' | 'allow_session';
  readonly message?: string;
  /** What the card reports afterwards (the plan card says "Plano aprovado" / "Mudanças pedidas"). */
  readonly report: Extract<
    Resolution['kind'],
    'allow-once' | 'allow-session' | 'deny' | 'plan-approved' | 'plan-changes'
  >;
  readonly rule: string | null;
}

export interface Interactions {
  readonly status: 'loading' | 'ready' | 'error';
  readonly problem: Problem | null;
  readonly items: readonly ThreadInteraction[];
  /** USO-13: one note per message the user sent in the past (the words are not kept anywhere). */
  readonly notes: readonly HistoryNote[];
  readonly refetch: () => void;
  readonly answerPermission: (
    item: ThreadInteraction,
    answer: PermissionAnswer,
  ) => Promise<AnswerResult>;
  readonly answerQuestion: (
    item: ThreadInteraction,
    answers: Record<string, string>,
    annotations: Record<string, { notes: string }>,
  ) => Promise<AnswerResult>;
}

const HISTORY_PAGE_SIZE = 200;
/** 20 pages of 200: 4,000 requests and actions, far above what one session holds. */
const HISTORY_MAX_PAGES = 20;

export function useInteractions(sessionId: string): Interactions {
  const api = useEscritorio();
  const toast = useToast();
  const query = useIpcQuery('listPendingInteractions', { sessionId });
  const [state, dispatch] = useReducer(threadReducer, { items: [] });
  // Requests this window is answering right now: their "answered" push arrives before the call returns and must not be
  // taken for an answer made elsewhere.
  const answering = useRef(new Set<string>());

  const fetched = query.status === 'ready' ? query.data.items : null;
  useEffect(() => {
    if (fetched !== null) dispatch({ type: 'add', interactions: fetched, nowMs: Date.now() });
  }, [fetched]);

  // USO-13: the past of the session, from the timeline, read once the pending ones are in (so a request still open is the real
  // card and not a copy). Paginated; the live requests go on through the subscriptions above.
  const [notes, setNotes] = useState<readonly HistoryNote[]>([]);
  const historyRead = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (fetched === null || historyRead.current) return;
    historyRead.current = true;
    void (async () => {
      const events: NormalizedEvent[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < HISTORY_MAX_PAGES; page += 1) {
        const result = await api.getSessionTimeline({
          sessionId,
          kinds: [...HISTORY_KINDS],
          limit: HISTORY_PAGE_SIZE,
          ...(cursor === undefined ? {} : { cursor }),
        });
        if (!mounted.current) return;
        // Without the past the console still works with what is pending and what comes live.
        if (!result.ok) break;
        events.push(...result.data.items);
        if (result.data.nextCursor === null) break;
        cursor = result.data.nextCursor;
      }
      const history = buildHistory(events);
      dispatch({ type: 'history', items: history.items });
      setNotes(history.notes);
    })();
  }, [api, sessionId, fetched]);

  useIpcSubscription('onInteractionRequest', (interaction) => {
    if (interaction.sessionId === sessionId) {
      dispatch({ type: 'add', interactions: [interaction], nowMs: Date.now() });
    }
  });
  useIpcSubscription('onInteractionResolved', (payload) => {
    if (payload.sessionId !== sessionId) return;
    const ours = payload.outcome === 'answered' || payload.outcome === 'denied';
    if (ours && answering.current.has(payload.requestId)) return;
    {
      dispatch({
        type: 'remote',
        requestId: payload.requestId,
        outcome: payload.outcome,
        nowMs: Date.now(),
      });
    }
  });

  const showProblem = useCallback(
    (problem: Parameters<typeof problemText>[0]) => {
      const text = problemText(problem);
      toast.show({
        kind: 'error',
        title: text.title,
        ...(text.nextStep === undefined ? {} : { description: text.nextStep }),
      });
    },
    [toast],
  );

  /**
   * Common handling of the refusals of an answer (SR-077). What each code does to the card:
   *   - `INPUT_HASH_MISMATCH`: the request is read again and the guard restarts (the card says it changed);
   *   - `REQUEST_ALREADY_ANSWERED`, `REQUEST_EXPIRED`, `REQUEST_NOT_FOUND`: the card ends as what it really is;
   *   - `CARD_TOO_RECENT`, `WINDOW_NOT_FOCUSED`: the main refused but did NOT consume the request: the card stays, the guard
   *     counts again and the button comes back;
   *   - `CONFLICT`: with "Aprovar para esta sessão" it means the host has no session rule for the request. The toast says
   *     so in words (never the catalog title "Conflito com o estado atual") and the card keeps only "Aprovar só desta vez"
   *     and "Negar";
   *   - anything else: a toast with the title and the next step, and the card stays when it can be tried again.
   */
  const settle = useCallback(
    async (
      item: ThreadInteraction,
      error: Parameters<typeof problemText>[0],
      decision?: PermissionAnswer['decision'],
    ): Promise<AnswerResult> => {
      const { requestId } = item.interaction;
      switch (error.code) {
        case 'INPUT_HASH_MISMATCH': {
          const fresh = await api.listPendingInteractions({ sessionId });
          const current = fresh.ok
            ? fresh.data.items.find((i) => i.requestId === requestId)
            : undefined;
          if (current === undefined) {
            dispatch({
              type: 'resolve',
              requestId,
              resolution: { kind: 'expired', atMs: Date.now() },
            });
            return 'closed';
          }
          dispatch({ type: 'replace', interaction: current });
          return 'changed';
        }
        case 'REQUEST_ALREADY_ANSWERED':
          dispatch({
            type: 'resolve',
            requestId,
            resolution: { kind: 'already-answered', atMs: Date.now() },
          });
          return 'closed';
        case 'REQUEST_EXPIRED':
        case 'REQUEST_NOT_FOUND':
          dispatch({
            type: 'resolve',
            requestId,
            resolution: { kind: 'expired', atMs: Date.now() },
          });
          return 'closed';
        case 'CARD_TOO_RECENT':
        case 'WINDOW_NOT_FOCUSED':
          // The main process counted again and refused: show why and make the user wait the guard once more.
          showProblem(error);
          dispatch({ type: 'restart-guard', requestId });
          return 'error';
        case 'CONFLICT':
          if (decision === 'allow_session') {
            toast.show({
              kind: 'error',
              title: t('console.permission.no-rule.title'),
              description: t('console.permission.no-rule'),
            });
            dispatch({ type: 'drop-session-rule', requestId });
            return 'no-session-rule';
          }
          showProblem(error);
          return 'error';
        default:
          showProblem(error);
          return 'error';
      }
    },
    [api, sessionId, showProblem, toast],
  );

  const sendPermission = useCallback(
    async (item: ThreadInteraction, answer: PermissionAnswer): Promise<AnswerResult> => {
      const { interaction } = item;
      const result = await api.answerPermission({
        sessionId,
        requestId: interaction.requestId,
        toolUseId: interaction.toolUseId,
        inputSha256: interaction.inputSha256,
        decision: answer.decision,
        ...(answer.message === undefined || answer.message === ''
          ? {}
          : { message: answer.message }),
      });
      if (!result.ok) return settle(item, result.error, answer.decision);
      if (result.data.outcome === 'cancelled') return 'cancelled';
      const atMs = Date.now();
      const resolution: Resolution =
        answer.report === 'allow-session'
          ? { kind: 'allow-session', atMs, rule: answer.rule }
          : { kind: answer.report, atMs };
      dispatch({ type: 'resolve', requestId: interaction.requestId, resolution });
      return 'done';
    },
    [api, sessionId, settle],
  );

  const sendQuestion = useCallback(
    async (
      item: ThreadInteraction,
      answers: Record<string, string>,
      annotations: Record<string, { notes: string }>,
    ): Promise<AnswerResult> => {
      const { interaction } = item;
      const result = await api.answerQuestion({
        sessionId,
        requestId: interaction.requestId,
        toolUseId: interaction.toolUseId,
        inputSha256: interaction.inputSha256,
        answers,
        ...(Object.keys(annotations).length === 0 ? {} : { annotations }),
      });
      if (!result.ok) return settle(item, result.error);
      dispatch({
        type: 'resolve',
        requestId: interaction.requestId,
        resolution: { kind: 'answered', atMs: Date.now(), summary: Object.values(answers) },
      });
      return 'done';
    },
    [api, sessionId, settle],
  );

  const answerPermission = useCallback(
    async (item: ThreadInteraction, answer: PermissionAnswer): Promise<AnswerResult> => {
      const { requestId } = item.interaction;
      answering.current.add(requestId);
      try {
        return await sendPermission(item, answer);
      } finally {
        answering.current.delete(requestId);
      }
    },
    [sendPermission],
  );

  const answerQuestion = useCallback(
    async (
      item: ThreadInteraction,
      answers: Record<string, string>,
      annotations: Record<string, { notes: string }>,
    ): Promise<AnswerResult> => {
      const { requestId } = item.interaction;
      answering.current.add(requestId);
      try {
        return await sendQuestion(item, answers, annotations);
      } finally {
        answering.current.delete(requestId);
      }
    },
    [sendQuestion],
  );

  return {
    status: query.status === 'ready' ? 'ready' : query.status === 'error' ? 'error' : 'loading',
    problem: query.status === 'error' ? query.problem : null,
    items: state.items,
    notes,
    refetch: query.status === 'ready' || query.status === 'error' ? query.refetch : () => undefined,
    answerPermission,
    answerQuestion,
  };
}
