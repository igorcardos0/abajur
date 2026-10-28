// Deterministic window geometry for screenshots and layout assertions.
import type { ElectronApplication } from '@playwright/test';

/** Fixed content size used by every visual baseline (the window's minimum is 1024x640). */
export const VISUAL_VIEWPORT = { width: 1280, height: 800 } as const;

/**
 * Resizes the first window so its web contents are exactly `width` x `height` CSS pixels, and resolves once
 * the renderer reports that size (a state wait on `resize`, not a delay).
 */
export async function setContentSize(
  app: ElectronApplication,
  size: { readonly width: number; readonly height: number } = VISUAL_VIEWPORT,
): Promise<void> {
  await app.evaluate(({ BrowserWindow }, target) => {
    const [window] = BrowserWindow.getAllWindows();
    window?.setContentSize(target.width, target.height);
  }, size);
  const page = await app.firstWindow();
  await page.waitForFunction(
    (target) => window.innerWidth === target.width && window.innerHeight === target.height,
    size,
  );
}
