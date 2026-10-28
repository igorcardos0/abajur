// SR-074: an IPC call is accepted only from the main frame of the app window, at an allowed origin. Anything else
// (null frame, iframe, other document or origin, a webContents that is not the main window's) is rejected before
// the handler runs.
import type { BrowserWindowLike, IpcInvokeEventLike, WebFrameLike } from './types.ts';

export type SenderVerdict =
  'ok' | 'no_frame' | 'no_window' | 'other_webcontents' | 'not_main_frame' | 'origin_not_allowed';

/**
 * Origin of a frame URL as `<scheme>://<host>` (with port). WHATWG gives `"null"` as the origin of custom schemes such
 * as `app://`, so it is rebuilt from the parts, like src/main/env.ts does for the dev origin. URLs with credentials
 * have no origin here.
 */
export function frameOrigin(rawUrl: string): string | null {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  if (url.username !== '' || url.password !== '' || url.host === '') return null;
  return `${url.protocol}//${url.host}`;
}

function sameFrame(a: WebFrameLike, b: WebFrameLike): boolean {
  return a === b || (a.processId === b.processId && a.routingId === b.routingId);
}

export function checkSender(
  event: IpcInvokeEventLike,
  window: BrowserWindowLike | null,
  allowedOrigins: readonly string[],
): SenderVerdict {
  let frame: WebFrameLike | null;
  try {
    frame = event.senderFrame;
  } catch {
    // Electron throws when reading senderFrame of a frame that is already gone.
    return 'no_frame';
  }
  if (frame === null || frame.detached === true) return 'no_frame';
  if (window === null || window.isDestroyed()) return 'no_window';
  const contents = window.webContents;
  if (contents.isDestroyed() || event.sender !== contents) return 'other_webcontents';
  if (!sameFrame(frame, contents.mainFrame)) return 'not_main_frame';
  const origin = frameOrigin(frame.url);
  if (origin === null || !allowedOrigins.includes(origin)) return 'origin_not_allowed';
  return 'ok';
}
