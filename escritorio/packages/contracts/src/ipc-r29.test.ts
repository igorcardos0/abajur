// R29 (2026-10-29): contract additions of the day (docs/techlead/tarefas/R29-_comum.md, "Contratos combinados"):
// `createHostedSession.projectKind` / `videoFormat` / `videoSource`, the method `resumeSession` and
// `getControlState.sessionStoppedAt`.
import { describe, expect, it } from 'vitest';
import { uuidv7 } from './ids.ts';
import {
  IPC_CONTRACT,
  PROJECT_KINDS,
  PROJECT_KIND_LABELS,
  VIDEO_FORMATS,
  VIDEO_FORMAT_LABELS,
  VIDEO_SOURCES,
  VIDEO_SOURCE_LABELS,
} from './ipc.ts';

const SESSION = '2420a440-4efe-4f52-ba7b-770525fb8b92';
const TS = '2026-10-29T03:51:12.916Z';

const base = {
  folderToken: uuidv7(),
  access: 'claude-login',
  permissionMode: 'default',
  description: 'um site institucional para a galeteria',
  loadProjectSettings: false,
} as const;

const create = IPC_CONTRACT.createHostedSession.input;

describe('createHostedSession: project kind (R29)', () => {
  it('without projectKind the input is the one of before', () => {
    expect(create.safeParse(base).success).toBe(true);
  });

  it('accepts every kind but video alone, with the labels of the contract', () => {
    for (const kind of PROJECT_KINDS) {
      if (kind === 'video') continue;
      expect(create.safeParse({ ...base, projectKind: kind }).success).toBe(true);
    }
    expect(PROJECT_KIND_LABELS).toEqual({
      app: 'Aplicativo (iOS/Android)',
      site: 'Site ou landing page',
      'sistema-web': 'Sistema web',
      'sistema-windows': 'Sistema para Windows',
      design: 'Design ou marca',
      video: 'Vídeo',
      social: 'Mídia social (posts e cronograma)',
      outro: 'Outro',
    });
    expect(VIDEO_FORMAT_LABELS).toEqual({
      reels: 'Reels (Instagram, 9:16)',
      feed: 'Feed do Instagram (4:5)',
      stories: 'Stories (9:16)',
      shorts: 'Shorts (YouTube, 9:16)',
      youtube: 'YouTube (16:9)',
    });
    expect(VIDEO_SOURCE_LABELS).toEqual({
      bruto: 'vídeo bruto na pasta do projeto',
      prompt: 'do zero, por prompt',
    });
  });

  it('video requires videoFormat and videoSource', () => {
    for (const videoFormat of VIDEO_FORMATS) {
      for (const videoSource of VIDEO_SOURCES) {
        expect(
          create.safeParse({ ...base, projectKind: 'video', videoFormat, videoSource }).success,
        ).toBe(true);
      }
    }
    const noFormat = create.safeParse({ ...base, projectKind: 'video', videoSource: 'bruto' });
    expect(noFormat.success).toBe(false);
    expect(noFormat.error?.issues.map((i) => i.path.join('.'))).toEqual(['videoFormat']);
    const noSource = create.safeParse({ ...base, projectKind: 'video', videoFormat: 'reels' });
    expect(noSource.error?.issues.map((i) => i.path.join('.'))).toEqual(['videoSource']);
    expect(create.safeParse({ ...base, projectKind: 'video' }).error?.issues).toHaveLength(2);
  });

  it('videoFormat and videoSource are refused outside a video project (also without projectKind)', () => {
    const site = create.safeParse({ ...base, projectKind: 'site', videoFormat: 'reels' });
    expect(site.error?.issues.map((i) => i.path.join('.'))).toEqual(['videoFormat']);
    const none = create.safeParse({ ...base, videoSource: 'prompt' });
    expect(none.error?.issues.map((i) => i.path.join('.'))).toEqual(['videoSource']);
  });

  it('unknown values and extra fields are refused', () => {
    expect(create.safeParse({ ...base, projectKind: 'jogo' }).success).toBe(false);
    expect(
      create.safeParse({
        ...base,
        projectKind: 'video',
        videoFormat: 'tiktok',
        videoSource: 'bruto',
      }).success,
    ).toBe(false);
    expect(create.safeParse({ ...base, projectKind: 'site', extra: 1 }).success).toBe(false);
  });
});

describe('resumeSession (R29)', () => {
  const spec = IPC_CONTRACT.resumeSession;

  it('is the pair of stopSession: control limit, no native confirmation', () => {
    expect(spec.kind).toBe('invoke');
    expect(spec.nativeConfirmation).toBe('never');
    expect(spec.rateLimit).toEqual(IPC_CONTRACT.resumeAgent.rateLimit);
  });

  it('input { sessionId }, output resumed | not_stopped', () => {
    expect(spec.input.safeParse({ sessionId: SESSION }).success).toBe(true);
    expect(spec.input.safeParse({}).success).toBe(false);
    expect(spec.input.safeParse({ sessionId: SESSION, agentId: null }).success).toBe(false);
    expect(spec.output.safeParse({ outcome: 'resumed' }).success).toBe(true);
    expect(spec.output.safeParse({ outcome: 'not_stopped' }).success).toBe(true);
    expect(spec.output.safeParse({ outcome: 'stopped' }).success).toBe(false);
    expect(spec.output.safeParse({ outcome: 'resumed', at: TS }).success).toBe(false);
  });
});

describe('getControlState.sessionStoppedAt (R29)', () => {
  const output = IPC_CONTRACT.getControlState.output;

  it('is always present: a timestamp or null', () => {
    expect(
      output.safeParse({ maxPauseMs: 565_000, targets: [], sessionStoppedAt: TS }).success,
    ).toBe(true);
    expect(
      output.safeParse({ maxPauseMs: 565_000, targets: [], sessionStoppedAt: null }).success,
    ).toBe(true);
    expect(output.safeParse({ maxPauseMs: 565_000, targets: [] }).success).toBe(false);
    expect(
      output.safeParse({ maxPauseMs: 565_000, targets: [], sessionStoppedAt: 'ontem' }).success,
    ).toBe(false);
  });
});
