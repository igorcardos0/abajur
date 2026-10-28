// Links from untrusted text go through `openExternal({ url })` of the preload (SR-081, L-21): the main validates and asks in
// a native dialog. Opened and cancelled change nothing on screen; a host outside the allowlist offers "Copiar link".
import { problem, type EscritorioApi, type Problem } from '@escritorio/contracts';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ToastProvider } from '@/components/feedback/toast';
import { EscritorioProvider } from '@/lib/ipc';
import { seriousViolations } from '@/test/axe';

import { ExternalLinkProvider } from './external-link-provider';
import { MarkdownView } from './markdown-view';
import { isHostNotAllowed, openExternal, requestOpenExternal } from './open-external';

type Answer =
  | { ok: true; data: { outcome: 'opened' } | { outcome: 'cancelled' } }
  | { ok: false; error: Problem };

function makeApi(answer: Answer) {
  const openExternalMock = vi.fn((_input: { url: string }) => Promise.resolve(answer));
  // Only the method under test exists; the provider never touches the rest.
  const api = new Proxy<Record<string, unknown>>(
    {},
    { get: (target, prop: string) => (prop === 'openExternal' ? openExternalMock : target[prop]) },
  ) as unknown as EscritorioApi;
  return { api, openExternalMock };
}

const hostNotAllowed = (): Problem => ({
  ...problem('VALIDATION_FAILED'),
  errors: [{ path: 'url', code: 'HOST_NOT_ALLOWED', message: 'Esse site não está liberado.' }],
});

function Wrapper({ api, children }: { api: EscritorioApi; children: ReactNode }) {
  return (
    <EscritorioProvider api={api}>
      <ToastProvider>
        <ExternalLinkProvider>{children}</ExternalLinkProvider>
      </ToastProvider>
    </EscritorioProvider>
  );
}

const SOURCE = 'Veja [a doc](https://exemplo.com/guia?x=1).';

const writeText = vi.fn((_text: string) => Promise.resolve());
beforeEach(() => {
  writeText.mockClear();
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('requestOpenExternal', () => {
  it('sends the normalized URL and reports opened', async () => {
    const { api, openExternalMock } = makeApi({ ok: true, data: { outcome: 'opened' } });
    await expect(requestOpenExternal(api, 'https://Exemplo.com/guia')).resolves.toEqual({
      kind: 'opened',
    });
    expect(openExternalMock).toHaveBeenCalledWith({ url: 'https://exemplo.com/guia' });
  });

  it('reports cancelled (not an error)', async () => {
    const { api } = makeApi({ ok: true, data: { outcome: 'cancelled' } });
    await expect(requestOpenExternal(api, 'https://exemplo.com')).resolves.toEqual({
      kind: 'cancelled',
    });
  });

  it('never sends what is not an https link', async () => {
    const { api, openExternalMock } = makeApi({ ok: true, data: { outcome: 'opened' } });
    for (const raw of [
      'http://exemplo.com',
      'javascript:alert(1)',
      'https://u:p@exemplo.com',
      'x',
    ]) {
      await expect(requestOpenExternal(api, raw)).resolves.toEqual({ kind: 'invalid' });
    }
    expect(openExternalMock).not.toHaveBeenCalled();
  });

  it('tells HOST_NOT_ALLOWED apart from other validation failures', async () => {
    const { api } = makeApi({ ok: false, error: hostNotAllowed() });
    await expect(requestOpenExternal(api, 'https://exemplo.com/a')).resolves.toEqual({
      kind: 'host-not-allowed',
      url: 'https://exemplo.com/a',
    });
    expect(isHostNotAllowed(hostNotAllowed())).toBe(true);
    expect(isHostNotAllowed(problem('VALIDATION_FAILED'))).toBe(false);
    expect(isHostNotAllowed(problem('INTERNAL_ERROR'))).toBe(false);
  });
});

describe('links inside MarkdownView with the provider', () => {
  it('opened: calls openExternal with the URL and shows nothing', async () => {
    const { api, openExternalMock } = makeApi({ ok: true, data: { outcome: 'opened' } });
    const { container } = render(
      <Wrapper api={api}>
        <MarkdownView source={SOURCE} />
      </Wrapper>,
    );
    const link = screen.getByRole('link', { name: 'a doc (exemplo.com)' });
    expect(fireEvent.click(link)).toBe(false);
    await waitFor(() => {
      expect(openExternalMock).toHaveBeenCalledWith({ url: 'https://exemplo.com/guia?x=1' });
    });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
    expect(await seriousViolations(container)).toEqual([]);
  });

  it('cancelled: nothing happens, no toast of failure', async () => {
    const { api, openExternalMock } = makeApi({ ok: true, data: { outcome: 'cancelled' } });
    render(
      <Wrapper api={api}>
        <MarkdownView source={SOURCE} />
      </Wrapper>,
    );
    fireEvent.click(screen.getByRole('link', { name: 'a doc (exemplo.com)' }));
    await waitFor(() => {
      expect(openExternalMock).toHaveBeenCalled();
    });
    await Promise.resolve();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText(/não abre links/)).toBeNull();
  });

  it('host not allowed: offers "Copiar link", which copies the normalized URL', async () => {
    const { api } = makeApi({ ok: false, error: hostNotAllowed() });
    render(
      <Wrapper api={api}>
        <MarkdownView source={SOURCE} />
      </Wrapper>,
    );
    fireEvent.click(screen.getByRole('link', { name: 'a doc (exemplo.com)' }));
    expect(await screen.findByText('O Abajur não abre links desse site.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Copiar link' }));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith('https://exemplo.com/guia?x=1');
    });
    expect(await screen.findByText('Link copiado.')).toBeInTheDocument();
  });

  it('another failure is a toast with the catalog title and no copy button', async () => {
    const { api } = makeApi({ ok: false, error: problem('RATE_LIMITED') });
    render(
      <Wrapper api={api}>
        <MarkdownView source={SOURCE} />
      </Wrapper>,
    );
    fireEvent.click(screen.getByRole('link', { name: 'a doc (exemplo.com)' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(problem('RATE_LIMITED').title);
    expect(screen.queryByRole('button', { name: 'Copiar link' })).toBeNull();
  });

  it('the legacy openExternal(url) function reaches the same opener', async () => {
    const { api, openExternalMock } = makeApi({ ok: true, data: { outcome: 'opened' } });
    render(
      <Wrapper api={api}>
        <MarkdownView source={SOURCE} onOpenExternal={openExternal} />
      </Wrapper>,
    );
    fireEvent.click(screen.getByRole('link', { name: 'a doc (exemplo.com)' }));
    await waitFor(() => {
      expect(openExternalMock).toHaveBeenCalledTimes(1);
    });
    expect(openExternal('http://exemplo.com')).toBe(false);
  });

  it('opens no window of its own', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const { api } = makeApi({ ok: true, data: { outcome: 'opened' } });
    render(
      <Wrapper api={api}>
        <MarkdownView source={SOURCE} />
      </Wrapper>,
    );
    fireEvent.click(screen.getByRole('link', { name: 'a doc (exemplo.com)' }));
    expect(open).not.toHaveBeenCalled();
  });
});

describe('openExternal without a provider', () => {
  it('does nothing and says so', () => {
    expect(openExternal('https://exemplo.com')).toBe(false);
  });
});
