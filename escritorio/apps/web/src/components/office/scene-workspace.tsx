'use client';

import type { Office } from '@escritorio/office-engine';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';

import { AgentPanel } from '@/components/agent-panel/agent-panel';
import { useShellActions } from '@/components/shell/app-shell';
import { useReadOnly } from '@/components/shell/read-only';
import { useBand } from '@/components/shell/use-band';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { toSafeLabel } from '@/components/untrusted/sanitize';
import { useNow } from '@/lib/format/use-now';
import { t } from '@/lib/i18n';
import { useConnectionState, useEscritorio, useIpcQuery } from '@/lib/ipc';
import { OfficeCanvas } from '@/lib/engine/office-canvas';
import { useExplicitPrefs, usePrefs } from '@/lib/prefs';
import { repeatsLabel, sceneText } from '@/lib/scene/texts.scene';
import type { SceneController } from '@/lib/scene/types';
import { useShortcut } from '@/lib/shortcuts';
import { LiveRegion, useAnnouncer } from '@/components/feedback/use-announcer';
import { statusLabel, areaLabel } from '@/components/agent/status-meta';

import { parseWave } from './board-model';
import { BoardPopover } from './board-popover';
import { Hud } from './hud';
import { sessionLayout } from './office-layout';
import { SceneBoundary } from './scene-boundary';
import { SceneList, type ListFilter } from './scene-list';
import type { SoundSettings } from './sound-control';

// SceneWorkspace: everything around the isometric scene that the office and the replay share — the HUD, the accessible
// list (column or drawer), the agent panel (column or drawer), the board and the sound control — plus the one-key
// shortcuts that only work while the focus is on the scene or the HUD (WCAG 2.1.4).
//
// Shared selection: scene <-> list <-> panel all use `controller.selectedKey`. The panel opens when the user picks an
// agent in the scene, presses Enter or clicks a row of the list (arrow keys in the list only move the selection).
export interface SceneWorkspaceProps {
  readonly mode: 'live' | 'replay';
  readonly sessionId: string;
  readonly controller: SceneController;
  readonly projectName: string;
  readonly projectDir: string | null;
  /** Session label shown after the project name ("Sessão de hoje, 21:40"). */
  readonly sessionLabel: string;
  /** Replay seal / ended seal for the HUD, replacing the connection text. */
  readonly seal?: ReactNode;
  readonly hudTrailing?: ReactNode;
  /** Timeline of the replay under the scene. */
  readonly footer?: ReactNode;
  /** State overlays (loading, error, empty hint) drawn over the scene. They can call `useSceneWorkspace()`. */
  readonly overlay?: ReactNode;
  /** The accessible list shows skeleton rows instead of agents. */
  readonly listLoading?: boolean;
  readonly stopping?: boolean;
  /** Replay: list announcements are off while playing. */
  readonly announcements?: boolean;
  /** Extra one-key handler for the scene region (the replay shortcuts); returns `true` when it took the key. */
  readonly onSceneKeyDown?: (event: KeyboardEvent<HTMLElement>) => boolean;
  /** Dims the scene (reading stopped: veil `color.scene.dim`). */
  readonly dimmed?: boolean;
}

/** Width in CSS px of the drawers over the scene (tokens scene-list.width.compact / panel.width.compact). */
const DRAWER_LIST_PX = 320;
const DRAWER_PANEL_PX = 360;

interface WorkspaceActions {
  /** Opens the accessible list (column or drawer) and moves the focus into it. */
  readonly openList: () => void;
}

const SceneWorkspaceContext = createContext<WorkspaceActions | null>(null);

/** For the state overlays drawn inside a workspace ("Abrir a lista" on an error). */
export function useSceneWorkspace(): WorkspaceActions {
  const actions = useContext(SceneWorkspaceContext);
  if (!actions) throw new Error('useSceneWorkspace must be used inside <SceneWorkspace> overlays');
  return actions;
}

const EDITABLE =
  'input, textarea, select, [contenteditable="true"], [role="slider"], [role="combobox"]';

export function SceneWorkspace({
  mode,
  sessionId,
  controller,
  projectName,
  projectDir,
  sessionLabel,
  seal,
  hudTrailing,
  footer,
  overlay,
  listLoading = false,
  stopping = false,
  announcements = true,
  onSceneKeyDown,
  dimmed = false,
}: SceneWorkspaceProps) {
  const api = useEscritorio();
  const band = useBand();
  const now = useNow(10_000);
  const connection = useConnectionState();
  const { readOnly } = useReadOnly();
  const { openShortcuts } = useShellActions();
  const [prefs, setPrefs] = usePrefs();
  // FA-1 "Esconder os nomes": the same explicit choice that folds the rail (`navExpanded: false`) hides the names of the
  // scene; nothing chosen = names shown.
  // TODO(R29-FE-B FA-1): switch to `useShowAgentNames()` of @/lib/prefs once R29-FE-B publishes it.
  const showNames = useExplicitPrefs().navExpanded !== false;

  // ---- width of the area, for the "scene needs 560 px" rule
  const rootRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = rootRef.current;
    if (!element) return;
    setWidth(element.clientWidth);
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(entry.contentRect.width);
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);

  // ---- selection, panel, list
  const [panelOpen, setPanelOpen] = useState(false);
  const [listFilter, setListFilter] = useState<ListFilter>('active');
  const [drawerList, setDrawerList] = useState(false);
  const [sceneFailed, setSceneFailed] = useState(false);
  const selected = controller.agents.find((a) => a.key === controller.selectedKey) ?? null;
  const panelVisible = panelOpen && selected !== null;
  // The list column is open by preference, or forced open when the scene could not be drawn (the list replaces it).
  const columnOpen = prefs.sceneListOpen || sceneFailed;
  const layout = sessionLayout(band, width, columnOpen, panelVisible);
  const listIsOpen = layout.listAsDrawer ? drawerList : columnOpen;

  const openAgent = useCallback(
    (key: string) => {
      controller.select(key);
      setPanelOpen(true);
    },
    [controller],
  );
  // Closing the panel (Esc, the close button) unmounts what had the focus: it goes back to the agent's row in the list, or to
  // the scene, never to <body> (WCAG 2.4.3, QA-216). A focus the user already moved elsewhere is left alone.
  const closePanel = useCallback(() => {
    const key = controller.selectedKey;
    setPanelOpen(false);
    controller.select(null);
    window.requestAnimationFrame(() => {
      const active = document.activeElement;
      if (active !== null && active !== document.body) return;
      const root = rootRef.current;
      const row =
        key === null
          ? null
          : (Array.from(
              root?.querySelectorAll<HTMLElement>('[data-list] [role="row"][data-agent]') ?? [],
            ).find((r) => r.dataset.agent === key) ?? null);
      const target =
        row ??
        root?.querySelector<HTMLElement>('[data-scene] [role="group"][tabindex="0"]') ??
        root?.querySelector<HTMLElement>('[data-list] [role="row"][tabindex="0"]') ??
        null;
      target?.focus();
    });
  }, [controller]);

  const focusList = () => {
    window.requestAnimationFrame(() => {
      rootRef.current
        ?.querySelector<HTMLElement>('[data-list] [role="row"][tabindex="0"]')
        ?.focus();
    });
  };
  const focusScene = () => {
    window.requestAnimationFrame(() => {
      const scene = rootRef.current?.querySelector<HTMLElement>(
        '[data-scene] [role="group"][tabindex="0"]',
      );
      (scene ?? rootRef.current?.querySelector<HTMLElement>('[role="toolbar"] button'))?.focus();
    });
  };
  const openList = useCallback(() => {
    if (layout.listAsDrawer) setDrawerList(true);
    else setPrefs({ sceneListOpen: true });
    focusList();
  }, [layout.listAsDrawer, setPrefs]);
  const workspaceActions = useMemo<WorkspaceActions>(() => ({ openList }), [openList]);
  const toggleList = (focus: boolean) => {
    const next = !listIsOpen;
    if (layout.listAsDrawer) setDrawerList(next);
    else setPrefs({ sceneListOpen: next });
    if (focus) {
      if (next) focusList();
      else focusScene();
    }
  };

  // ---- the engine (API.md): the host hands over the Office instance once it runs; the HUD drives it directly
  const [office, setOffice] = useState<Office | null>(null);
  const [cameraZoom, setCameraZoom] = useState(0);
  const [frozen, setFrozen] = useState(false);
  const [boardOpen, setBoardOpen] = useState(false);
  const handleOfficeReady = useCallback((next: Office | null) => {
    setOffice(next);
    setCameraZoom(next ? next.camera.get().zoom : 0);
  }, []);
  useEffect(() => {
    if (!office) return;
    if (prefs.defaultZoom > 0) office.camera.setZoom(prefs.defaultZoom);
    const offCamera = office.on('camera', (state) => {
      setCameraZoom(state.zoom);
    });
    // A click on the wall board opens the full board (escritorio.md section 9).
    const offBoard = office.on('board', () => {
      setBoardOpen(true);
    });
    return () => {
      offCamera();
      offBoard();
    };
    // The default zoom is applied once per engine instance.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [office]);
  useEffect(() => {
    office?.setAnimationsPaused(frozen);
  }, [office, frozen]);

  const displayZoom = cameraZoom > 0 ? cameraZoom : 2;
  const zoom = (change: 'in' | 'out' | 'reset') => {
    if (!office) return;
    if (change === 'reset') office.camera.resetZoom();
    else office.camera.zoomBy(change === 'in' ? 1 : -1);
  };
  const showAll = () => {
    office?.camera.fitAll();
  };
  const toggleFollow = () => {
    if (!office) return;
    office.camera.follow(office.camera.get().following ? null : office.getSelection());
  };

  // ---- board and sound
  const board = useIpcQuery(
    'getSessionBoard',
    { sessionId },
    { refetchOnSessionsChanged: [sessionId] },
  );
  // "Onda N de M": the structured `wave` of the board (contract v1.2, L-02) when the main sent one; otherwise the strict
  // reading of the Markdown header (an older main, or a board without the header).
  const wave =
    board.status === 'ready' && board.data.outcome === 'available'
      ? (board.data.wave ?? parseWave(board.data.markdown))
      : null;
  const soundQuery = useIpcQuery('getSoundSettings', {});
  const sound: SoundSettings | null = soundQuery.status === 'ready' ? soundQuery.data : null;
  const changeSound = (next: SoundSettings) => {
    if (readOnly) return;
    void api.setSoundSettings(next).then(() => {
      soundQuery.refetch();
    });
  };
  // The engine plays the sounds; the stored settings (getSoundSettings) are applied to it.
  const soundMuted = sound?.muted;
  const soundVolume = sound?.volume;
  useEffect(() => {
    if (!office || soundMuted === undefined || soundVolume === undefined) return;
    office.sound.setMuted(soundMuted);
    office.sound.setVolume(soundVolume);
  }, [office, soundMuted, soundVolume]);
  const toggleMute = () => {
    if (sound) changeSound({ ...sound, muted: !sound.muted });
  };

  // ---- shortcuts
  useShortcut({ key: 'l', ctrl: true, shift: true }, () => {
    toggleList(true);
  });
  useShortcut({ key: 'm', ctrl: true, shift: true }, toggleMute);

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    if ((event.target as HTMLElement).closest(EDITABLE)) return;
    if (onSceneKeyDown?.(event) === true) return;
    switch (event.key) {
      case '+':
      case '=':
        event.preventDefault();
        zoom('in');
        break;
      case '-':
        event.preventDefault();
        zoom('out');
        break;
      case '0':
        event.preventDefault();
        zoom('reset');
        break;
      case 'f':
      case 'F':
        event.preventDefault();
        toggleFollow();
        break;
      case 'Home':
        event.preventDefault();
        showAll();
        break;
      case 'm':
      case 'M':
        event.preventDefault();
        toggleMute();
        break;
      case 'l':
      case 'L':
        event.preventDefault();
        toggleList(true);
        break;
    }
  };

  // Esc closes the panel, then the list drawer (menus and popovers close themselves first).
  const onRootKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    if (panelVisible) {
      event.preventDefault();
      closePanel();
    } else if (layout.listAsDrawer && drawerList) {
      event.preventDefault();
      setDrawerList(false);
      focusScene();
    }
  };

  // ---- announcement of the selection (scene live region)
  const selectionAnnouncer = useAnnouncer(0, (messages) => messages[messages.length - 1] ?? '');
  const announceSelection = selectionAnnouncer.announce;
  const selectedKey = controller.selectedKey;
  useEffect(() => {
    if (selectedKey === null) return;
    const agent = controller.agents.find((a) => a.key === selectedKey);
    if (!agent) return;
    const rotulo = toSafeLabel(agent.label, 40);
    const area = agent.area ? areaLabel(agent.area) : t('escritorio.visitor.label');
    const estado = statusLabel(agent.status);
    const acao = agent.actionText ? toSafeLabel(agent.actionText, 80) : estado;
    // FA-3: the TechLead's area is "TechLead" too; it is left out instead of "Selecionado: TechLead, TechLead".
    announceSelection(
      repeatsLabel(rotulo, area, agent.area)
        ? sceneText('escritorio.scene.selected.no-area', { rotulo, estado, acao })
        : t('escritorio.scene.selected', { rotulo, area, estado, acao }),
    );
    // Only a change of selection is announced, not every action update of the selected agent.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedKey, announceSelection]);

  const stateFilter = listFilter === 'active' || listFilter === 'all' ? null : listFilter;
  const onStateFilter = (status: NonNullable<typeof stateFilter>) => {
    const next: ListFilter = listFilter === status ? 'active' : status;
    setListFilter(next);
    if (next !== 'active') {
      const first = controller.agents.find((a) => a.present && a.status === status);
      if (first) controller.select(first.key);
    }
    if (!listIsOpen) toggleList(false);
  };

  const connectionView = useMemo(
    () => ({ ingest: connection?.ingest ?? null, lastEventAt: connection?.lastEventAt ?? null }),
    [connection],
  );
  const projectLabel = `${toSafeLabel(projectName, 60)} · ${toSafeLabel(sessionLabel, 80)}`;
  const compact = band === 'compact';
  const dense = compact || layout.listAsDrawer;

  const list = (
    <div data-list className="flex min-h-0 flex-1 flex-col">
      {listLoading ? (
        <div aria-busy="true" className="flex flex-col gap-2 p-panel-padding">
          <p className="sr-only">{t('common.loading')}</p>
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-scene-list-row-height" />
          ))}
        </div>
      ) : (
        <SceneList
          agents={controller.agents}
          selectedKey={controller.selectedKey}
          onSelect={controller.select}
          onOpen={openAgent}
          filter={listFilter}
          onFilter={setListFilter}
          announce={prefs.listAnnounce}
          onAnnounce={(listAnnounce) => {
            setPrefs({ listAnnounce });
          }}
          announcements={announcements}
          now={now}
          dense={dense}
          onClose={() => {
            if (layout.listAsDrawer) setDrawerList(false);
            else setPrefs({ sceneListOpen: false });
            focusScene();
          }}
          className="min-h-0 flex-1"
        />
      )}
    </div>
  );

  const panel = selected ? (
    <AgentPanel
      sessionId={sessionId}
      controller={controller}
      mode={mode}
      layout={layout.panelAsDrawer ? 'drawer' : 'side'}
      onClose={closePanel}
    />
  ) : null;

  const insets = useMemo(
    () => ({
      left: layout.listAsDrawer && drawerList ? DRAWER_LIST_PX : 0,
      right: layout.panelAsDrawer && panelVisible ? DRAWER_PANEL_PX : 0,
    }),
    [layout.listAsDrawer, layout.panelAsDrawer, drawerList, panelVisible],
  );
  const sceneLabel = t('escritorio.scene.label', { projeto: toSafeLabel(projectName, 60) });

  return (
    <div
      ref={rootRef}
      onKeyDown={onRootKeyDown}
      onPointerDownCapture={() => {
        void office?.sound.unlock();
      }}
      className="flex h-full min-h-0 min-w-0"
    >
      {columnOpen && !layout.listAsDrawer ? (
        <div className="flex w-scene-list-width-standard shrink-0 flex-col border-r border-panel-border wide:w-scene-list-width-wide">
          {list}
        </div>
      ) : null}

      <div className="flex min-w-0 flex-1 flex-col" data-scene-region onKeyDown={onKeyDown}>
        <div className="p-2">
          <Hud
            mode={mode}
            compact={compact}
            projectLabel={projectLabel}
            projectDir={projectDir}
            wave={wave}
            board={
              <BoardPopover
                board={board}
                wave={wave}
                open={boardOpen}
                onOpenChange={setBoardOpen}
              />
            }
            agents={controller.agents}
            stateFilter={stateFilter}
            onStateFilter={onStateFilter}
            connection={connectionView}
            stopping={stopping}
            dayNight={prefs.dayNight}
            onDayNight={(dayNight) => {
              setPrefs({ dayNight });
            }}
            sound={readOnly ? null : sound}
            onSound={changeSound}
            zoom={displayZoom}
            onZoom={zoom}
            listOpen={listIsOpen}
            onToggleList={() => {
              toggleList(false);
            }}
            frozen={frozen}
            onToggleFrozen={() => {
              setFrozen((value) => !value);
            }}
            onShowAll={showAll}
            onShortcuts={openShortcuts}
            {...(seal ? { seal } : {})}
            {...(hudTrailing ? { trailing: hudTrailing } : {})}
          />
        </div>

        <div data-scene className="relative min-h-0 flex-1 bg-scene-backdrop">
          <SceneBoundary
            onFailure={() => {
              setSceneFailed(true);
              setDrawerList(true);
            }}
          >
            <OfficeCanvas
              controller={controller}
              onSelectAgent={openAgent}
              ariaLabel={sceneLabel}
              className="size-full"
              onOfficeReady={handleOfficeReady}
              insets={insets}
              lighting={prefs.dayNight}
              showNames={showNames}
              {...(prefs.motion === 'system' ? {} : { reducedMotion: prefs.motion === 'reduce' })}
              {...(mode === 'replay' ? { timeScale: controller.clock.speed } : {})}
            />
          </SceneBoundary>
          {dimmed ? (
            <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-scene-dim" />
          ) : null}
          <SceneWorkspaceContext.Provider value={workspaceActions}>
            {overlay}
          </SceneWorkspaceContext.Provider>
        </div>
        {footer}
        <LiveRegion announcer={selectionAnnouncer} />
      </div>

      {panelVisible && !layout.panelAsDrawer && panel ? (
        <div
          data-region="panel"
          className="flex w-panel-width-standard shrink-0 flex-col border-l border-panel-border bg-panel-bg wide:w-panel-width-wide"
        >
          {panel}
        </div>
      ) : null}

      <Sheet
        modal={false}
        open={layout.listAsDrawer && drawerList}
        onOpenChange={(open) => {
          setDrawerList(open);
          if (!open) focusScene();
        }}
      >
        <SheetContent
          side="left"
          overlay={false}
          showCloseButton={false}
          onInteractOutside={(event) => {
            event.preventDefault();
          }}
          className="w-scene-list-width-compact"
        >
          <SheetTitle className="sr-only">{t('escritorio.hud.list')}</SheetTitle>
          <SheetDescription className="sr-only">{t('escritorio.hud.list')}</SheetDescription>
          {list}
        </SheetContent>
      </Sheet>

      <Sheet
        modal={false}
        open={panelVisible && layout.panelAsDrawer}
        onOpenChange={(open) => {
          if (!open) closePanel();
        }}
      >
        <SheetContent
          side="right"
          overlay={false}
          showCloseButton={false}
          data-region="panel"
          onInteractOutside={(event) => {
            event.preventDefault();
          }}
          className="z-(--esc-z-panel) w-panel-width-compact"
        >
          <SheetTitle className="sr-only">
            {selected ? toSafeLabel(selected.label, 40) : ''}
          </SheetTitle>
          <SheetDescription className="sr-only">
            {selected ? toSafeLabel(selected.label, 40) : ''}
          </SheetDescription>
          {panel}
        </SheetContent>
      </Sheet>
    </div>
  );
}
