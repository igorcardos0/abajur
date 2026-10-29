'use client';

import { FolderOpen, LoaderCircle, TriangleAlert } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState, type SyntheticEvent } from 'react';
import {
  codePointLength,
  MAX_MESSAGE_CHARS,
  type HostedPermissionMode,
  type ProjectKind,
  type VideoFormat,
  type VideoSource,
} from '@escritorio/contracts';
import { cn } from 'cn';

import { useLinkReadOnlyReason } from '@/components/agent-panel/link-readonly';
import {
  MODE_ORDER,
  isPermissive,
  modeEffect,
  modeLabel,
  newProjectModeHelp,
  newProjectModeLabel,
} from '@/components/console/mode-meta';
import { rememberPickedFolder } from '@/components/confirm/folder-hint';
import { InlineError } from '@/components/feedback/inline-error';
import { useToast } from '@/components/feedback/toast';
import { LiveRegion, useAnnouncer } from '@/components/feedback/use-announcer';
import { useDelayedFlag } from '@/components/feedback/use-delayed-flag';
import { usePageMeta } from '@/components/shell/page-meta';
import { ROUTES, sessionHref } from '@/components/shell/routes';
import { ApiKeyForm } from '@/components/settings/api-key-form';
import { Button } from '@/components/ui/button';
import { RadioGroup } from '@/components/ui/radio-group';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { toSafeLabel } from '@/components/untrusted/sanitize';
import { problemText } from '@/lib/format/problem';
import { rememberHostedFolder } from '@/lib/hosted-folders';
import { t } from '@/lib/i18n';
import { useEscritorio, useIpcQuery } from '@/lib/ipc';

import { watchSessionArrival } from './session-arrival';
import {
  KIND_ORDER,
  VIDEO_FORMAT_ORDER,
  VIDEO_SOURCE_ORDER,
  needsPreflight,
  placeRefusal,
  validate,
  willAskWindows,
  type AccessMode,
  type FieldError,
  type FieldId,
  type FolderPick,
  type FormValues,
} from './model';
import { PreflightPanel, type InspectionState } from './preflight-panel';
import { RadioCard } from './radio-card';

// Novo projeto (`/novo-projeto/`, docs/design/ux/novo-projeto.md): the form that starts a hosted session. It carries the
// defences of SR-090 to SR-092: the folder comes from the native picker as a token (the renderer never sends a path), the
// project settings are not loaded unless the user chooses so, and the permissive modes ask for the Windows dialog. There is no
// mode that skips every permission: the five modes are those of the contract.
type Refusal = ReturnType<typeof placeRefusal>;

function FieldMessage({ id, children }: { readonly id: string; readonly children: string }) {
  return (
    <p id={id} className="flex items-start gap-1 text-small text-input-error-text">
      <TriangleAlert aria-hidden="true" className="mt-0.5 size-icon-sm shrink-0" />
      {children}
    </p>
  );
}

export function NewProjectScreen() {
  const api = useEscritorio();
  const router = useRouter();
  const toast = useToast();
  usePageMeta({ crumbs: [{ label: t('novo.title') }], titleName: t('novo.title') });
  const announcer = useAnnouncer(0, (messages) => messages[messages.length - 1] ?? '');

  const keyStatus = useIpcQuery('getApiKeyStatus', {});
  const keyLoading = useDelayedFlag(keyStatus.status === 'loading');
  const apiKeyConfigured = keyStatus.status === 'ready' ? keyStatus.data.configured : null;

  const [projectKind, setProjectKind] = useState<ProjectKind | null>(null);
  const [videoFormat, setVideoFormat] = useState<VideoFormat | null>(null);
  const [videoSource, setVideoSource] = useState<VideoSource | null>(null);
  const [folder, setFolder] = useState<FolderPick | null>(null);
  const [picking, setPicking] = useState(false);
  const [access, setAccess] = useState<AccessMode>('claude-login');
  const [mode, setMode] = useState<HostedPermissionMode>('default');
  const [description, setDescription] = useState('');
  const [loadSettings, setLoadSettings] = useState(false);
  const [inspection, setInspection] = useState<InspectionState>({ status: 'unavailable' });
  const [submitted, setSubmitted] = useState(false);
  const [descriptionTouched, setDescriptionTouched] = useState(false);
  const [starting, setStarting] = useState(false);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [keySheet, setKeySheet] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const startLock = useRef(false);
  const linkReason = useLinkReadOnlyReason();
  const readOnly = linkReason !== null;

  const kindGroup = useRef<HTMLDivElement>(null);
  const folderButton = useRef<HTMLButtonElement>(null);
  const accessGroup = useRef<HTMLDivElement>(null);
  const descriptionField = useRef<HTMLTextAreaElement>(null);
  const ids = {
    kind: useId(),
    folder: useId(),
    access: useId(),
    description: useId(),
    descriptionError: useId(),
    startReason: useId(),
    linkReason: useId(),
  };

  const values: FormValues = {
    projectKind,
    videoFormat,
    videoSource,
    folder,
    access,
    apiKeyConfigured,
    mode,
    description,
    loadProjectSettings: loadSettings,
  };
  const errors = validate(values);
  const preflight = needsPreflight(folder);
  const asksWindows = willAskWindows(mode, preflight && loadSettings);
  const chars = codePointLength(description);

  const errorOf = (field: FieldId, always = false): FieldError | null => {
    const found = errors.find((e) => e.field === field);
    if (found === undefined) return null;
    if (always) return found.error;
    if (field === 'description') return submitted || descriptionTouched ? found.error : null;
    return submitted ? found.error : null;
  };

  // ---- the folder
  const pickFolder = async (): Promise<void> => {
    if (picking || starting || readOnly) return;
    setPicking(true);
    setRefusal(null);
    try {
      const result = await api.pickProjectFolder();
      if (!result.ok) {
        const placed = placeRefusal(result.error);
        if (placed.kind === 'folder-not-allowed') {
          setRefusal(placed);
          return;
        }
        const text = problemText(result.error);
        toast.show({
          kind: 'error',
          title: text.title,
          ...(text.nextStep === undefined ? {} : { description: text.nextStep }),
        });
        return;
      }
      if (result.data.outcome === 'cancelled') {
        announcer.announce(t('novo.folder.cancelled'));
        return;
      }
      const picked = result.data;
      rememberPickedFolder(picked.folderToken, {
        displayPath: picked.displayPath,
        warnings: picked.warnings,
      });
      setFolder(picked);
      // Changing the folder clears the pre-flight and its choice (novo-projeto.md section 4.1).
      setLoadSettings(false);
      setInspection(needsPreflight(picked) ? { status: 'loading' } : { status: 'unavailable' });
      announcer.announce(
        t('novo.folder.announce', {
          caminho: toSafeLabel(picked.displayPath, 120),
          avisos:
            picked.warnings.length > 0
              ? t('novo.folder.picked.warnings', { n: picked.warnings.length })
              : '',
        }).trim(),
      );
      if (needsPreflight(picked)) {
        const inspected = await api.inspectProjectFolder({ folderToken: picked.folderToken });
        if (inspected.ok) {
          setInspection({ status: 'ready', inspection: inspected.data });
        } else if (inspected.error.code === 'NOT_FOUND') {
          // The token ran out (it lives 10 minutes): the folder must be picked again.
          setFolder(null);
          setInspection({ status: 'unavailable' });
          setRefusal(placeRefusal(inspected.error));
        } else {
          setInspection({ status: 'unavailable' });
        }
      }
    } finally {
      setPicking(false);
    }
  };

  // ---- sending
  const focusFirstInvalid = (): void => {
    const first = errors[0];
    if (first === undefined) return;
    if (first.field === 'kind')
      kindGroup.current?.querySelector<HTMLElement>('[role="radio"]')?.focus();
    else if (first.field === 'folder') folderButton.current?.focus();
    else if (first.field === 'access')
      accessGroup.current?.querySelector<HTMLElement>('[role="radio"]')?.focus();
    else descriptionField.current?.focus();
  };

  const start = async (): Promise<void> => {
    setSubmitted(true);
    if (errors.length > 0 || folder === null || projectKind === null) {
      window.setTimeout(focusFirstInvalid, 0);
      return;
    }
    if (startLock.current || readOnly) return;
    startLock.current = true;
    setStarting(true);
    setRefusal(null);
    let navigated = false;
    // Listening starts before the call: the session may be announced before the answer of `createHostedSession` arrives.
    const arrival = watchSessionArrival(api);
    try {
      const load = preflight && loadSettings;
      const result = await api.createHostedSession({
        folderToken: folder.folderToken,
        access,
        permissionMode: mode,
        description,
        loadProjectSettings: load,
        // R29: the type goes to the TechLead (the main builds `/techlead [Tipo: …] <descrição>`).
        projectKind,
        ...(projectKind === 'video' && videoFormat !== null && videoSource !== null
          ? { videoFormat, videoSource }
          : {}),
      });
      if (!result.ok) {
        const placed = placeRefusal(result.error);
        if (placed.kind === 'folder-expired') setFolder(null);
        if (placed.field !== null && placed.kind !== 'other') {
          setRefusal(placed);
          if (placed.kind === 'key-missing') keyStatus.refetch();
          window.setTimeout(() => {
            if (placed.field === 'folder') folderButton.current?.focus();
            else if (placed.field === 'description') descriptionField.current?.focus();
          }, 0);
          return;
        }
        if (placed.kind === 'busy') {
          toast.show({ kind: 'info', title: t('novo.start.in-progress'), id: 'novo-start' });
          return;
        }
        const text = problemText(result.error);
        toast.show({
          kind: 'error',
          title: text.title,
          ...(text.nextStep === undefined ? {} : { description: text.nextStep }),
        });
        return;
      }
      if (result.data.outcome === 'cancelled') {
        toast.show({ kind: 'info', title: t('novo.start.cancelled'), id: 'novo-start' });
        return;
      }
      // The folder name goes to the notice of "precisa de você" when the main does not know the project yet (USO-02).
      rememberHostedFolder(result.data.hostedSessionId, folder.displayPath);
      // `sessionId: null`: the Claude session id is only known after `system/init`. The session shows up in the listing
      // (`onSessionsChanged`) a moment later; it is recognised by `hostedSessionId` and the console opens on it.
      let sessionId = result.data.sessionId;
      if (sessionId === null) {
        announcer.announce(t('novo.start.starting'));
        sessionId = await arrival.find(result.data.hostedSessionId);
      }
      navigated = true;
      if (sessionId === null) {
        // It is taking longer than expected: the project is not lost, the building will show it.
        toast.show({ kind: 'info', title: t('novo.start.pending'), id: 'novo-start' });
        router.push(ROUTES.building);
        return;
      }
      router.push(sessionHref(sessionId, 'console'));
    } finally {
      arrival.stop();
      // After a success the form stays locked until the console opens: a second click cannot start a second project.
      if (!navigated) {
        startLock.current = false;
        setStarting(false);
      }
    }
  };

  const onSubmit = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault();
    void start();
  };

  // Leaving with a description written asks first (confirmacoes.md section 4).
  const cancel = (): void => {
    if (description.trim() !== '' && !leaving) {
      setLeaving(true);
      return;
    }
    router.back();
  };

  const folderError =
    refusal?.kind === 'folder-not-allowed'
      ? t('novo.folder.not-allowed')
      : refusal?.kind === 'folder-expired'
        ? t('novo.folder.expired')
        : errorOf('folder') === 'folder-missing'
          ? t('novo.start.disabled')
          : null;
  const descriptionError = errorOf('description');
  const keyMissing = access === 'api-key' && apiKeyConfigured === false;
  const disabledReason =
    errors.length === 0
      ? null
      : keyMissing && errors.every((e) => e.field === 'access')
        ? t('errors.api-key-not-configured')
        : t('novo.start.disabled');
  const locked = starting;
  const startBlockedReason = linkReason ?? disabledReason;

  return (
    <div className="flex min-h-full flex-col">
      <form
        onSubmit={onSubmit}
        noValidate
        className="flex min-h-0 flex-1 flex-col"
        aria-label={t('novo.region')}
      >
        <div className="flex flex-1 flex-col gap-stack-lg p-inset-panel">
          <header className="flex max-w-3xl flex-col gap-1">
            <h1 tabIndex={-1} className="text-title-1 text-fg-strong">
              {t('novo.title')}
            </h1>
            <p className="text-small text-fg-secondary standard:hidden">{t('novo.intro')}</p>
            {linkReason === null ? null : (
              <p id={ids.linkReason} role="status" className="text-small text-fg-secondary">
                {linkReason}
              </p>
            )}
          </header>

          <div className="flex items-start gap-stack-lg">
            <div className="flex max-w-3xl min-w-0 flex-1 flex-col gap-stack-xl">
              {/* 1 · Tipo de projeto (R29) */}
              <fieldset disabled={locked} className="flex flex-col gap-2 border-0 p-0">
                <legend className="text-body-strong text-fg-strong">{`1 · ${t('novo.kind.legend')}`}</legend>
                <RadioGroup
                  ref={kindGroup}
                  value={projectKind ?? ''}
                  aria-label={t('novo.kind.legend')}
                  aria-describedby={errorOf('kind') === null ? undefined : `${ids.kind}-error`}
                  onValueChange={(value) => {
                    const next = KIND_ORDER.find((k) => k === value);
                    if (next !== undefined) setProjectKind(next);
                  }}
                  className="grid gap-2 sm:grid-cols-2"
                >
                  {KIND_ORDER.map((option) => (
                    <RadioCard
                      key={option}
                      value={option}
                      checked={projectKind === option}
                      title={t(`novo.kind.${option}`)}
                      help={t(`novo.kind.${option}.help`)}
                    />
                  ))}
                </RadioGroup>
                {projectKind === 'video' ? (
                  <div className="mt-2 flex flex-col gap-3 rounded-card border border-card-border p-3">
                    <div className="flex flex-col gap-2">
                      <p className="text-small font-medium text-fg-strong">
                        {t('novo.video.format.legend')}
                      </p>
                      <RadioGroup
                        value={videoFormat ?? ''}
                        aria-label={t('novo.video.format.legend')}
                        onValueChange={(value) => {
                          const next = VIDEO_FORMAT_ORDER.find((f) => f === value);
                          if (next !== undefined) setVideoFormat(next);
                        }}
                        className="grid gap-2 sm:grid-cols-2"
                      >
                        {VIDEO_FORMAT_ORDER.map((option) => (
                          <RadioCard
                            key={option}
                            value={option}
                            checked={videoFormat === option}
                            title={t(`novo.video.format.${option}`)}
                          />
                        ))}
                      </RadioGroup>
                    </div>
                    <div className="flex flex-col gap-2">
                      <p className="text-small font-medium text-fg-strong">
                        {t('novo.video.source.legend')}
                      </p>
                      <RadioGroup
                        value={videoSource ?? ''}
                        aria-label={t('novo.video.source.legend')}
                        onValueChange={(value) => {
                          const next = VIDEO_SOURCE_ORDER.find((f) => f === value);
                          if (next !== undefined) setVideoSource(next);
                        }}
                        className="gap-2"
                      >
                        {VIDEO_SOURCE_ORDER.map((option) => (
                          <RadioCard
                            key={option}
                            value={option}
                            checked={videoSource === option}
                            title={t(`novo.video.source.${option}`)}
                          />
                        ))}
                      </RadioGroup>
                    </div>
                  </div>
                ) : null}
                {errorOf('kind') === null ? null : (
                  <FieldMessage id={`${ids.kind}-error`}>
                    {errorOf('kind') === 'video-missing'
                      ? t('novo.video.required')
                      : t('novo.kind.required')}
                  </FieldMessage>
                )}
              </fieldset>

              {/* 2 · Pasta */}
              <fieldset disabled={locked} className="flex flex-col gap-2 border-0 p-0">
                <legend className="text-body-strong text-fg-strong">{`2 · ${t('novo.folder')}`}</legend>
                <div className="flex flex-wrap items-center gap-3">
                  <Button
                    ref={folderButton}
                    type="button"
                    variant="secondary"
                    aria-disabled={picking || readOnly ? true : undefined}
                    aria-describedby={readOnly ? `${ids.folder} ${ids.linkReason}` : ids.folder}
                    aria-invalid={folderError === null ? undefined : true}
                    onClick={() => {
                      void pickFolder();
                    }}
                  >
                    {picking ? (
                      <LoaderCircle aria-hidden="true" className="motion-safe-anim animate-spin" />
                    ) : (
                      <FolderOpen aria-hidden="true" />
                    )}
                    {picking
                      ? t('novo.folder.picking')
                      : folder === null
                        ? t('novo.folder.pick')
                        : t('novo.folder.change')}
                  </Button>
                  <p
                    id={ids.folder}
                    className="min-w-0 font-mono text-mono break-all text-fg-primary"
                  >
                    {folder === null ? t('novo.folder.none') : toSafeLabel(folder.displayPath, 300)}
                  </p>
                </div>
                {folder?.warnings.includes('desktop_or_documents_root') === true ? (
                  <p
                    role="status"
                    className="flex items-start gap-2 rounded-card border border-banner-warning-border bg-banner-warning-bg p-banner-padding text-small text-banner-warning-text"
                  >
                    <TriangleAlert aria-hidden="true" className="mt-0.5 size-icon-md shrink-0" />
                    {t('novo.folder.warn.root')}
                  </p>
                ) : null}
                {folderError === null ? null : refusal === null ? (
                  <FieldMessage id={`${ids.folder}-error`}>{folderError}</FieldMessage>
                ) : (
                  <InlineError message={folderError} />
                )}
              </fieldset>

              {/* 2 · Acesso */}
              <fieldset disabled={locked} className="flex flex-col gap-2 border-0 p-0">
                <legend className="text-body-strong text-fg-strong">{`3 · ${t('novo.access')}`}</legend>
                <div ref={accessGroup}>
                  <RadioGroup
                    value={access}
                    aria-label={t('novo.access')}
                    onValueChange={(value) => {
                      setAccess(value === 'api-key' ? 'api-key' : 'claude-login');
                      setRefusal((current) => (current?.field === 'access' ? null : current));
                    }}
                    className="gap-2"
                  >
                    <RadioCard
                      value="claude-login"
                      checked={access === 'claude-login'}
                      title={t('novo.access.login')}
                      help={t('novo.access.login.help')}
                    />
                    <RadioCard
                      value="api-key"
                      checked={access === 'api-key'}
                      title={t('novo.access.key')}
                      help={t('novo.access.key.help')}
                    >
                      {keyStatus.status === 'loading' ? (
                        keyLoading ? (
                          <Skeleton className="h-5 w-40" />
                        ) : null
                      ) : apiKeyConfigured === false ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-small text-feedback-warning-text">
                            {t('novo.access.key.missing')}
                          </span>
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              setKeySheet(true);
                            }}
                          >
                            {t('novo.access.key.configure')}
                          </Button>
                        </div>
                      ) : apiKeyConfigured === true ? (
                        <span className="text-small text-feedback-success-text">
                          {t('config.access.saved.title')}
                        </span>
                      ) : null}
                    </RadioCard>
                  </RadioGroup>
                </div>
                {(keyMissing && submitted) || refusal?.kind === 'key-missing' ? (
                  <FieldMessage id={ids.access}>{t('novo.access.key.missing')}</FieldMessage>
                ) : null}
              </fieldset>

              {/* 3 · Modo de permissão */}
              <fieldset disabled={locked} className="flex flex-col gap-2 border-0 p-0">
                <legend className="text-body-strong text-fg-strong">{`4 · ${t('novo.mode')}`}</legend>
                <RadioGroup
                  value={mode}
                  aria-label={t('novo.mode')}
                  onValueChange={(value) => {
                    const next = MODE_ORDER.find((m) => m === value);
                    if (next !== undefined) setMode(next);
                  }}
                  className="gap-2"
                >
                  {MODE_ORDER.map((option) => (
                    <RadioCard
                      key={option}
                      value={option}
                      checked={mode === option}
                      title={newProjectModeLabel(option)}
                      help={newProjectModeHelp(option)}
                      {...(isPermissive(option) ? { tag: t('novo.mode.native-note') } : {})}
                      {...(option === 'acceptEdits'
                        ? { warning: t('novo.mode.permissive.warn') }
                        : option === 'auto'
                          ? { warning: t('novo.mode.auto.warn') }
                          : {})}
                    />
                  ))}
                </RadioGroup>
              </fieldset>

              {/* 4 · Descrição */}
              <fieldset disabled={locked} className="flex flex-col gap-2 border-0 p-0">
                <legend className="text-body-strong text-fg-strong">{`5 · ${t('novo.description')}`}</legend>
                <label htmlFor={ids.description} className="sr-only">
                  {t('novo.description')}
                </label>
                <Textarea
                  id={ids.description}
                  ref={descriptionField}
                  rows={5}
                  value={description}
                  placeholder={t('novo.description.placeholder')}
                  aria-invalid={descriptionError === null ? undefined : true}
                  aria-describedby={descriptionError === null ? undefined : ids.descriptionError}
                  onChange={(event) => {
                    setDescription(event.target.value);
                    setRefusal((current) => (current?.field === 'description' ? null : current));
                  }}
                  onBlur={() => {
                    setDescriptionTouched(true);
                  }}
                />
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    {descriptionError === 'description-required' ? (
                      <FieldMessage id={ids.descriptionError}>
                        {t('novo.description.required')}
                      </FieldMessage>
                    ) : descriptionError === 'description-too-long' ? (
                      <FieldMessage id={ids.descriptionError}>
                        {t('novo.description.too-long')}
                      </FieldMessage>
                    ) : refusal?.field === 'description' ? (
                      <FieldMessage id={ids.descriptionError}>
                        {t('errors.validation-failed')}
                      </FieldMessage>
                    ) : null}
                  </div>
                  <p
                    data-over={chars > MAX_MESSAGE_CHARS ? '' : undefined}
                    className={cn(
                      'text-caption tabular-nums',
                      chars > MAX_MESSAGE_CHARS
                        ? 'text-input-error-text'
                        : 'text-input-counter-text',
                    )}
                  >
                    {t('painel.message.counter', { n: chars })}
                  </p>
                </div>
              </fieldset>

              {/* 5 · Pré-voo */}
              {preflight ? (
                <PreflightPanel
                  state={inspection}
                  load={loadSettings}
                  disabled={locked}
                  onLoadChange={setLoadSettings}
                />
              ) : null}
            </div>

            <aside
              aria-label={t('novo.help.title')}
              className="sticky top-0 hidden w-72 shrink-0 flex-col gap-3 rounded-card border border-card-border bg-card-bg p-card-padding standard:flex"
            >
              <h2 className="text-body-strong text-fg-strong">{t('novo.help.title')}</h2>
              <p className="text-small text-fg-secondary">{t('novo.intro')}</p>
              <table className="hidden w-full text-left text-caption wide:table">
                <caption className="pb-1 text-left text-small font-medium text-fg-strong">
                  {t('novo.mode.table.title')}
                </caption>
                <thead className="sr-only">
                  <tr>
                    <th scope="col">{t('novo.mode.table.mode')}</th>
                    <th scope="col">{t('novo.mode.table.effect')}</th>
                  </tr>
                </thead>
                <tbody>
                  {MODE_ORDER.map((option) => (
                    <tr key={option} className="align-top">
                      <th scope="row" className="py-1 pr-2 font-medium text-fg-strong">
                        {modeLabel(option)}
                      </th>
                      <td className="py-1 text-fg-secondary">{modeEffect(option)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </aside>
          </div>
        </div>

        <div
          role="group"
          aria-label={t('novo.footer.region')}
          className="sticky bottom-0 flex flex-wrap items-center justify-end gap-3 border-t border-line-subtle bg-surface-base px-gutter-page py-3"
        >
          {leaving ? (
            <div
              role="group"
              aria-label={t('confirm.in-app.leave-new')}
              className="flex flex-wrap items-center gap-2"
            >
              <span className="text-small text-fg-primary">{t('confirm.in-app.leave-new')}</span>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => {
                  router.back();
                }}
              >
                {t('confirm.in-app.leave')}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => {
                  setLeaving(false);
                }}
              >
                {t('confirm.in-app.stay')}
              </Button>
            </div>
          ) : (
            <>
              <Button type="button" variant="ghost" onClick={cancel}>
                {t('novo.cancel')}
              </Button>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="submit"
                    size="lg"
                    aria-disabled={
                      starting || readOnly || (disabledReason !== null && !submitted)
                        ? true
                        : undefined
                    }
                    aria-describedby={startBlockedReason === null ? undefined : ids.startReason}
                    onClick={(event) => {
                      if (starting) event.preventDefault();
                    }}
                  >
                    {starting ? (
                      <LoaderCircle aria-hidden="true" className="motion-safe-anim animate-spin" />
                    ) : null}
                    {starting
                      ? asksWindows
                        ? t('novo.start.confirming')
                        : t('novo.start.starting')
                      : t('novo.start')}
                  </Button>
                </TooltipTrigger>
                {startBlockedReason === null ? null : (
                  <TooltipContent>{startBlockedReason}</TooltipContent>
                )}
              </Tooltip>
              {startBlockedReason === null ? null : (
                <span id={ids.startReason} className="sr-only">
                  {startBlockedReason}
                </span>
              )}
            </>
          )}
        </div>
      </form>

      <Sheet open={keySheet} onOpenChange={setKeySheet}>
        <SheetContent side="right" className="w-panel-width-wide">
          <SheetHeader>
            <SheetTitle>{t('config.access.title')}</SheetTitle>
            <SheetDescription>{t('novo.access.key.sheet.body')}</SheetDescription>
          </SheetHeader>
          <div className="p-panel-padding">
            <ApiKeyForm
              configured={apiKeyConfigured === true}
              onChanged={() => {
                // The key was saved: the choice made before stays (novo-projeto.md section 4.2).
                keyStatus.refetch();
                setKeySheet(false);
              }}
            />
          </div>
        </SheetContent>
      </Sheet>
      <LiveRegion announcer={announcer} />
    </div>
  );
}
