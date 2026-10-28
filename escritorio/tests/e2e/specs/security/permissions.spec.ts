// Gate O3 ("Permissões"): every permission request and check is denied by the session (camera, microphone,
// notifications, geolocation, clipboard-read, display capture). 5/5 denied is the gate criterion.
import { expect, test } from '../../helpers/fixtures.ts';

const PERMISSION_NAMES = [
  'notifications',
  'geolocation',
  'camera',
  'microphone',
  'clipboard-read',
] as const;

test.describe('permissions', () => {
  test('the five permissions of the gate report "denied"', async ({ desktop }) => {
    const states = await desktop.page.evaluate(async (names) => {
      const out: Record<string, string> = {};
      for (const name of names) {
        try {
          const status = await navigator.permissions.query({ name: name as PermissionName });
          out[name] = status.state;
        } catch (error) {
          out[name] = error instanceof Error ? `error ${error.name}` : 'error';
        }
      }
      return out;
    }, PERMISSION_NAMES);

    expect(states).toEqual({
      notifications: 'denied',
      geolocation: 'denied',
      camera: 'denied',
      microphone: 'denied',
      'clipboard-read': 'denied',
    });
  });

  test('Notification.requestPermission() resolves "denied"', async ({ desktop }) => {
    const result = await desktop.page.evaluate(() => Notification.requestPermission());
    expect(result).toBe('denied');
  });

  test('geolocation fails with PERMISSION_DENIED', async ({ desktop }) => {
    const code = await desktop.page.evaluate(
      () =>
        new Promise<number>((resolve) => {
          navigator.geolocation.getCurrentPosition(
            () => {
              resolve(0);
            },
            (error) => {
              resolve(error.code);
            },
          );
        }),
    );
    // GeolocationPositionError.PERMISSION_DENIED === 1
    expect(code).toBe(1);
  });

  test('camera and microphone capture are refused with NotAllowedError', async ({ desktop }) => {
    const outcome = await desktop.page.evaluate(async () => {
      const attempt = async (constraints: MediaStreamConstraints): Promise<string> => {
        try {
          const stream = await navigator.mediaDevices.getUserMedia(constraints);
          for (const track of stream.getTracks()) track.stop();
          return 'granted';
        } catch (error) {
          return error instanceof Error ? error.name : 'error';
        }
      };
      return { video: await attempt({ video: true }), audio: await attempt({ audio: true }) };
    });
    expect(outcome).toEqual({ video: 'NotAllowedError', audio: 'NotAllowedError' });
  });

  test('reading the clipboard is refused with NotAllowedError', async ({ desktop }) => {
    const name = await desktop.page.evaluate(async () => {
      try {
        await navigator.clipboard.readText();
        return 'granted';
      } catch (error) {
        return error instanceof Error ? error.name : 'error';
      }
    });
    expect(name).toBe('NotAllowedError');
  });

  test('screen capture (getDisplayMedia) is refused', async ({ desktop }) => {
    const name = await desktop.page.evaluate(async () => {
      try {
        const stream = await navigator.mediaDevices.getDisplayMedia({ video: true });
        for (const track of stream.getTracks()) track.stop();
        return 'granted';
      } catch (error) {
        return error instanceof Error ? error.name : 'error';
      }
    });
    // Without a user gesture Chromium may answer NotAllowedError or InvalidStateError; never a stream.
    expect(['NotAllowedError', 'InvalidStateError']).toContain(name);
  });
});
