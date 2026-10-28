'use client';

import { KeyRound, LoaderCircle } from 'lucide-react';
import { useId, useRef, useState, type SyntheticEvent } from 'react';

import { useLinkReadOnlyReason } from '@/components/agent-panel/link-readonly';
import { markApiKeyChanged } from '@/components/console/api-key-change';
import { useToast } from '@/components/feedback/toast';
import { Banner } from '@/components/feedback/banner';
import { Button } from '@/components/ui/button';
import { PasswordInput } from '@/components/ui/password-input';
import { problemText } from '@/lib/format/problem';
import { t } from '@/lib/i18n';
import { useEscritorio } from '@/lib/ipc';

import { ReadOnlyNote } from './readonly-note';

// The API key of the hosted sessions (docs/design/ux/configuracoes.md section 5; SR-098 to SR-101): save, replace, remove.
// The key is typed into a password field, goes to the main process through `setApiKey` and nowhere else; after it is saved
// the field is emptied, so the renderer holds it only while the user types, and it is never shown again or written to a log.
// Native confirmations (C10 save, C11 replace, C12 remove) are asked by the main process.
export const API_KEY_MIN = 20;
export const API_KEY_MAX = 512;

export type KeyProblem = 'length' | 'spaces' | null;

/** The same rules as the contract (`min(20).max(512).regex(/^\S+$/)`), checked before anything is sent. */
export function keyProblem(value: string): KeyProblem {
  if (/\s/.test(value)) return 'spaces';
  return value.length < API_KEY_MIN || value.length > API_KEY_MAX ? 'length' : null;
}

export interface ApiKeyFormProps {
  /** Whether a key is saved (`getApiKeyStatus`). The key itself is never available. */
  readonly configured: boolean;
  /** Called after the key was saved, replaced or removed, so the caller reads the status again. */
  readonly onChanged: () => void;
}

type Busy = 'save' | 'remove' | null;

export function ApiKeyForm({ configured, onChanged }: ApiKeyFormProps) {
  const api = useEscritorio();
  const toast = useToast();
  const fieldId = useId();
  const errorId = useId();
  const hintId = useId();
  const reasonId = useId();
  const linkReason = useLinkReadOnlyReason();
  const readOnly = linkReason !== null;
  const [apiKey, setApiKey] = useState('');
  const [touched, setTouched] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [busy, setBusy] = useState<Busy>(null);
  const [encryptionDown, setEncryptionDown] = useState(false);
  const changeButton = useRef<HTMLButtonElement>(null);
  const saveButton = useRef<HTMLButtonElement>(null);

  const showField = !configured || replacing;
  const problem = keyProblem(apiKey);
  const showProblem = touched && problem !== null;

  const fail = (error: Parameters<typeof problemText>[0]): void => {
    if (error.code === 'ENCRYPTION_UNAVAILABLE') {
      setEncryptionDown(true);
      return;
    }
    const text = problemText(error);
    toast.show({
      kind: 'error',
      title: text.title,
      ...(text.nextStep === undefined ? {} : { description: text.nextStep }),
    });
  };

  const save = async (): Promise<void> => {
    setTouched(true);
    if (problem !== null || busy !== null || readOnly) return;
    setBusy('save');
    setEncryptionDown(false);
    try {
      const result = await api.setApiKey({ apiKey });
      if (!result.ok) {
        fail(result.error);
        return;
      }
      if (result.data.outcome === 'cancelled') {
        toast.show({ kind: 'info', title: t('config.access.cancelled'), id: 'config-key' });
        return;
      }
      // The key leaves the renderer's memory as soon as it is saved.
      setApiKey('');
      setTouched(false);
      setReplacing(false);
      toast.show({
        kind: 'success',
        title: configured ? t('config.access.changed') : t('config.access.saved'),
        id: 'config-key',
      });
      if (configured) markApiKeyChanged();
      onChanged();
      window.setTimeout(() => {
        changeButton.current?.focus();
      }, 0);
    } finally {
      setBusy(null);
    }
  };

  const remove = async (): Promise<void> => {
    if (busy !== null || readOnly) return;
    setBusy('remove');
    try {
      const result = await api.removeApiKey();
      if (!result.ok) {
        fail(result.error);
        return;
      }
      if (result.data.outcome === 'cancelled') {
        toast.show({ kind: 'info', title: t('config.access.cancelled'), id: 'config-key' });
        return;
      }
      markApiKeyChanged();
      const inUse = result.data.sessionsUsingPreviousKey;
      toast.show({
        kind: 'success',
        title:
          inUse > 0 ? t('config.access.removed.in-use', { n: inUse }) : t('config.access.removed'),
        id: 'config-key',
      });
      setReplacing(false);
      onChanged();
    } finally {
      setBusy(null);
    }
  };

  const onSubmit = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault();
    void save();
  };

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
      <div role="status" className="flex items-start gap-2">
        <KeyRound aria-hidden="true" className="mt-0.5 size-icon-md shrink-0 text-fg-secondary" />
        <div className="flex flex-col gap-0.5">
          <p className="text-body-strong text-fg-strong">
            {configured ? t('config.access.saved.title') : t('config.access.none')}
          </p>
          <p className="text-small text-fg-secondary">
            {configured ? t('config.access.saved.body') : t('config.access.none.body')}
          </p>
        </div>
      </div>

      <ReadOnlyNote id={reasonId} reason={linkReason} />

      {encryptionDown ? (
        <Banner tone="danger" className="rounded-card border">
          {t('config.access.encryption-unavailable')}
        </Banner>
      ) : null}

      {showField ? (
        <div className="flex flex-col gap-1">
          <label htmlFor={fieldId} className="text-small font-medium text-fg-strong">
            {replacing ? t('config.access.field.new') : t('config.access.field')}
          </label>
          <PasswordInput
            id={fieldId}
            value={apiKey}
            showLabel={t('config.access.field.show')}
            hideLabel={t('config.access.field.hide')}
            aria-invalid={showProblem ? true : undefined}
            aria-describedby={showProblem ? `${hintId} ${errorId}` : hintId}
            readOnly={busy === 'save'}
            maxLength={API_KEY_MAX * 2}
            onChange={(event) => {
              setApiKey(event.target.value);
            }}
            onBlur={() => {
              setTouched(true);
            }}
          />
          <p id={hintId} className="text-caption text-fg-secondary">
            {t('config.access.new-key.hint')}
          </p>
          {showProblem ? (
            <p id={errorId} className="text-small text-input-error-text">
              {problem === 'spaces'
                ? t('config.access.invalid.spaces')
                : t('config.access.invalid.length')}
            </p>
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        {showField ? (
          <Button
            ref={saveButton}
            type="submit"
            size="sm"
            aria-disabled={busy !== null || readOnly ? true : undefined}
            aria-describedby={readOnly ? reasonId : undefined}
          >
            {busy === 'save' ? (
              <LoaderCircle aria-hidden="true" className="motion-safe-anim animate-spin" />
            ) : null}
            {busy === 'save'
              ? t('confirm.confirming')
              : replacing
                ? t('config.access.change')
                : t('config.access.save')}
          </Button>
        ) : (
          <Button
            ref={changeButton}
            type="button"
            size="sm"
            variant="secondary"
            aria-disabled={busy !== null || readOnly ? true : undefined}
            aria-describedby={readOnly ? reasonId : undefined}
            onClick={() => {
              if (busy === null && !readOnly) setReplacing(true);
            }}
          >
            {t('config.access.change')}
          </Button>
        )}
        {replacing ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => {
              setReplacing(false);
              setApiKey('');
              setTouched(false);
            }}
          >
            {t('common.cancel')}
          </Button>
        ) : null}
        {configured ? (
          <Button
            type="button"
            size="sm"
            variant="destructive"
            aria-disabled={busy !== null || readOnly ? true : undefined}
            aria-describedby={readOnly ? reasonId : undefined}
            onClick={() => {
              void remove();
            }}
          >
            {busy === 'remove' ? (
              <LoaderCircle aria-hidden="true" className="motion-safe-anim animate-spin" />
            ) : null}
            {busy === 'remove' ? t('confirm.confirming') : t('config.access.remove')}
          </Button>
        ) : null}
      </div>
    </form>
  );
}
