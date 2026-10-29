'use client';

// SEAM: owner sub B. Hosts the isometric engine (packages/office-engine) or, when the engine cannot run (not built yet, no
// WebGL, a test), a 2D placeholder with the same props. Screens only render <OfficeCanvas/>; they never import the engine.
//
// The canvas is decorative for assistive technology (`aria-hidden`): the accessible list of the screen is the text
// alternative (RF-22). The container is the keyboard target and tells the story (`role="group"` + `ariaLabel`), and its
// description (`aria-describedby`) says who is awake (R29).
//
// R29 (office-engine API 1.2.0): the scene ids are not the agent keys. Desk owners are `desk:<name>`; `sceneIds` of the
// controller translates both ways in everything that talks to the engine (selection, activation, Enter, hover).
import type {
  Insets,
  LightingMode,
  Office,
  OfficeOptions,
  ScreenBox,
} from '@escritorio/office-engine';
import { cn } from 'cn';
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react';

import { statusLabel } from '@/components/agent/status-meta';
import { toSafeLabel } from '@/components/untrusted/sanitize';
import { t } from '@/lib/i18n';
import { deskEntry, rosterFromAgents, sceneFromAgents } from '@/lib/scene/scene-state';
import { describeRoster, repeatsLabel, sceneText } from '@/lib/scene/texts.scene';
import type { SceneController, SceneIds } from '@/lib/scene/types';

import { loadOffice } from './engine-loader';
import { drawPlaceholder, readTheme, type PlaceholderTheme } from './placeholder-draw';
import { fitView, hitTest, layoutAgents, stepKey } from './placeholder-layout';

export interface OfficeCanvasProps {
  readonly controller: SceneController;
  /** Fired when the user clicks or activates an agent in the scene. */
  readonly onSelectAgent: (key: string) => void;
  /** Accessible name of the canvas region (the list is the text alternative, RF-22). */
  readonly ariaLabel: string;
  readonly className?: string;
  // ---- added by B, all optional
  /** Called with the engine instance once it runs (HUD: zoom, sound, follow) and with `null` when it goes away. */
  readonly onOfficeReady?: (office: Office | null) => void;
  /** Areas covered by the HUD or the panel, in CSS px. */
  readonly insets?: Insets;
  readonly lighting?: LightingMode;
  /** The app's reduced-motion setting (the engine also follows the system's). */
  readonly reducedMotion?: boolean;
  /** Replay speed for the choreography (0.5-16). */
  readonly timeScale?: number;
  /** Skips the engine and shows the placeholder (tests, visual checks). */
  readonly forcePlaceholder?: boolean;
  /** Name badges over the agents ("Esconder os nomes" turns them off). Default true. Added by FE-A R29. */
  readonly showNames?: boolean;
}

/** Scene id of an agent key (`desk:<name>` for a desk owner). Without `ids` (mocks) the ids are the keys. */
export function sceneIdOf(ids: SceneIds | undefined, key: string): string | null {
  return ids === undefined ? key : (ids.toScene.get(key) ?? null);
}

/** Agent key of a scene id; null for a synthetic sleeper (no execution behind it). Without `ids` the ids are the keys. */
export function agentKeyOf(ids: SceneIds | undefined, sceneId: string): string | null {
  return ids === undefined ? sceneId : (ids.toAgent.get(sceneId) ?? null);
}

/**
 * Text of the HTML tooltip of a scene agent (escritorio.md §4.3). Asleep: "{rótulo} · dormindo". Awake: "{rótulo} · {nome} ·
 * {estado} · {ação}", without the technical name when it repeats the label (FA-3: the TechLead) or is missing (Claude
 * Códigos). Untrusted text (visitor types, action lines) goes through `toSafeLabel`. Null = nothing to say.
 */
export function tooltipText(
  sceneId: string,
  asleep: boolean,
  controller: Pick<SceneController, 'agents' | 'sceneIds'>,
): string | null {
  const key = agentKeyOf(controller.sceneIds, sceneId);
  const agent = key === null ? undefined : controller.agents.find((a) => a.key === key);
  const desk = deskEntry(sceneId);
  if (asleep || agent === undefined) {
    const rotulo = desk?.label ?? (agent === undefined ? null : toSafeLabel(agent.label, 40));
    return rotulo === null ? null : sceneText('escritorio.scene.tooltip.asleep', { rotulo });
  }
  const rotulo = toSafeLabel(agent.label, 40);
  const nome = agent.agentType === null ? null : toSafeLabel(agent.agentType, 60);
  const estado = statusLabel(agent.status);
  const acao = agent.actionText === null ? estado : toSafeLabel(agent.actionText, 80);
  return nome === null || repeatsLabel(rotulo, nome, agent.area)
    ? sceneText('escritorio.scene.tooltip.short', { rotulo, estado, acao })
    : t('escritorio.scene.tooltip', { rotulo, nome, estado, acao });
}

/** Gap in CSS px between the sprite box and the tooltip (the `sideOffset` of components/ui/tooltip). */
const TOOLTIP_GAP = 6;

/**
 * Where the tooltip goes, in CSS px relative to the container: centered above the sprite box, below it when there is no
 * room above, always inside the container.
 */
export function placeTooltip(
  anchor: ScreenBox,
  tip: { readonly width: number; readonly height: number },
  host: { readonly width: number; readonly height: number },
  gap = TOOLTIP_GAP,
): { readonly left: number; readonly top: number } {
  const center = anchor.x + anchor.width / 2;
  const left = Math.min(Math.max(0, center - tip.width / 2), Math.max(0, host.width - tip.width));
  const above = anchor.y - gap - tip.height;
  const below = anchor.y + anchor.height + gap;
  const top = above >= 0 ? above : Math.min(below, Math.max(0, host.height - tip.height));
  return { left: Math.round(left), top: Math.round(top) };
}

interface Hovered {
  readonly agentId: string;
  readonly box: ScreenBox;
  readonly asleep: boolean;
}

type Phase = 'engine' | 'placeholder';

interface Size {
  readonly width: number;
  readonly height: number;
  readonly dpr: number;
}

const NO_SIZE: Size = { width: 0, height: 0, dpr: 1 };
/// A jump of the replay head larger than this (ms) is a seek, not playback.
const SEEK_JUMP_MS = 2_000;

export function OfficeCanvas(props: OfficeCanvasProps): ReactNode {
  const { controller, onSelectAgent, ariaLabel, className } = props;
  const showNames = props.showNames ?? true;
  const [phase, setPhase] = useState<Phase>(
    props.forcePlaceholder === true ? 'placeholder' : 'engine',
  );
  // The canvas element lives in a ref (it is mutated: size, context). It is a new element exactly when `phase` changes (the
  // `key` below), so the effects that use it depend on `phase`.
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [office, setOffice] = useState<Office | null>(null);
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const [size, setSize] = useState<Size>(NO_SIZE);
  const [halo, setHalo] = useState(true);
  const container = useRef<HTMLDivElement | null>(null);
  const tipRef = useRef<HTMLDivElement | null>(null);
  const [hovered, setHovered] = useState<Hovered | null>(null);
  /** The `showNames` the running engine has (creation option or the last `setShowNames`). */
  const appliedShowNames = useRef<boolean | null>(null);
  const rosterId = useId();
  const theme = useRef<PlaceholderTheme | null>(null);
  const latest = useRef(props);
  useEffect(() => {
    latest.current = props;
  });

  const scene = useMemo(
    () => controller.engineState ?? sceneFromAgents(controller.agents),
    [controller.engineState, controller.agents],
  );
  const layout = useMemo(() => layoutAgents(controller.agents), [controller.agents]);
  const needsYou = layout.agents.some((a) => a.needsYou);

  // ---------------------------------------------------------------------------------------- the engine

  useEffect(() => {
    const canvas = canvasRef.current;
    if (phase !== 'engine' || canvas === null) return;
    let cancelled = false;
    let running: Office | null = null;
    let releaseHook: (() => void) | null = null;
    const options: OfficeOptions = {
      ...(latest.current.insets === undefined ? {} : { insets: latest.current.insets }),
      ...(latest.current.lighting === undefined ? {} : { lighting: latest.current.lighting }),
      ...(latest.current.reducedMotion === undefined
        ? {}
        : { reducedMotion: latest.current.reducedMotion }),
      showNames: latest.current.showNames ?? true,
    };
    appliedShowNames.current = options.showNames ?? true;
    loadOffice(canvas, options).then(
      ({ office: created, release }) => {
        if (cancelled) {
          release();
          created.destroy();
          return;
        }
        running = created;
        releaseHook = release;
        setOffice(created);
        latest.current.onOfficeReady?.(created);
      },
      () => {
        // WebGL missing or the engine not built: the placeholder stands in (it is also what tests see).
        if (!cancelled) setPhase('placeholder');
      },
    );
    return () => {
      cancelled = true;
      releaseHook?.();
      releaseHook = null;
      running?.destroy();
      running = null;
      setOffice(null);
      latest.current.onOfficeReady?.(null);
    };
  }, [phase]);

  const previousPosition = useRef<number | null>(null);
  useEffect(() => {
    if (office === null) return;
    const clock = latest.current.controller.clock;
    const first = previousPosition.current === null;
    const jumped =
      clock.mode === 'replay' &&
      previousPosition.current !== null &&
      (Math.abs(clock.positionMs - previousPosition.current) > SEEK_JUMP_MS ||
        (!clock.playing && clock.positionMs !== previousPosition.current));
    previousPosition.current = clock.positionMs;
    office.update(scene, first || jumped ? { instant: true } : undefined);
  }, [office, scene]);

  const sceneIds = controller.sceneIds;
  useEffect(() => {
    if (office === null) return;
    const selectedKey = controller.selectedKey;
    const target = selectedKey === null ? null : sceneIdOf(sceneIds, selectedKey);
    if (office.getSelection() !== target) office.select(target);
  }, [office, controller.selectedKey, sceneIds]);

  useEffect(() => {
    if (office === null) return;
    // The engine speaks scene ids; the screen speaks agent keys. An id without an agent (a synthetic sleeper) is ignored.
    const pick = (agentId: string): void => {
      const key = agentKeyOf(latest.current.controller.sceneIds, agentId);
      if (key !== null) latest.current.onSelectAgent(key);
    };
    const offSelect = office.on('select', ({ agentId, source }) => {
      if (agentId !== null && source !== 'api') pick(agentId);
    });
    const offActivate = office.on('activate', ({ agentId }) => {
      pick(agentId);
    });
    // HTML tooltip (escritorio.md §4.3): follows the pointer hover; a pan or zoom moves the sprite, so it goes away.
    const offHover = office.on('hover', ({ agentId, box, asleep }) => {
      setHovered(agentId === null || box === null ? null : { agentId, box, asleep });
    });
    const offCamera = office.on('camera', () => {
      setHovered(null);
    });
    return () => {
      offSelect();
      offActivate();
      offHover();
      offCamera();
      setHovered(null);
    };
  }, [office]);

  useEffect(() => {
    if (office === null || appliedShowNames.current === showNames) return;
    office.setShowNames(showNames);
    appliedShowNames.current = showNames;
  }, [office, showNames]);

  useEffect(() => {
    if (office === null) return;
    if (props.insets !== undefined) office.setInsets(props.insets);
    if (props.lighting !== undefined) office.setLighting(props.lighting);
    if (props.reducedMotion !== undefined) office.setReducedMotion(props.reducedMotion);
    if (props.timeScale !== undefined) office.setTimeScale(props.timeScale);
  }, [office, props.insets, props.lighting, props.reducedMotion, props.timeScale]);

  // ---------------------------------------------------------------------------------------- the placeholder

  useEffect(() => {
    if (phase !== 'placeholder') return;
    const host = container.current;
    if (host === null) return;
    const measure = (): void => {
      const rect = host.getBoundingClientRect();
      setSize({ width: rect.width, height: rect.height, dpr: globalThis.devicePixelRatio || 1 });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    return () => {
      observer.disconnect();
    };
  }, [phase]);

  const reduceMotion = props.reducedMotion ?? false;
  useEffect(() => {
    if (phase !== 'placeholder' || !needsYou || reduceMotion) return;
    const id = setInterval(() => {
      setHalo((h) => !h);
    }, 700);
    return () => {
      clearInterval(id);
    };
  }, [phase, needsYou, reduceMotion]);

  const view = useMemo(
    () => fitView(layout, Math.round(size.width * size.dpr), Math.round(size.height * size.dpr)),
    [layout, size],
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (phase !== 'placeholder' || canvas === null) return;
    const physicalWidth = Math.max(1, Math.round(size.width * size.dpr));
    const physicalHeight = Math.max(1, Math.round(size.height * size.dpr));
    canvas.width = physicalWidth;
    canvas.height = physicalHeight;
    const ctx = canvas.getContext('2d');
    if (ctx === null) return;
    theme.current ??= readTheme(canvas);
    drawPlaceholder(ctx, {
      layout,
      view,
      theme: theme.current,
      width: physicalWidth,
      height: physicalHeight,
      selectedKey: controller.selectedKey,
      focusKey,
      dpr: size.dpr,
      halo: reduceMotion || halo,
    });
  }, [phase, layout, view, size, controller.selectedKey, focusKey, halo, reduceMotion]);

  const onCanvasClick = useCallback(
    (event: MouseEvent<HTMLCanvasElement>) => {
      if (phase !== 'placeholder') return;
      const rect = event.currentTarget.getBoundingClientRect();
      const scaleX = rect.width > 0 ? event.currentTarget.width / rect.width : size.dpr;
      const scaleY = rect.height > 0 ? event.currentTarget.height / rect.height : size.dpr;
      const key = hitTest(
        layout,
        view,
        (event.clientX - rect.left) * scaleX,
        (event.clientY - rect.top) * scaleY,
      );
      if (key === null) return;
      setFocusKey(key);
      onSelectAgent(key);
    },
    [phase, layout, view, size.dpr, onSelectAgent],
  );

  // ---------------------------------------------------------------------------------------- keyboard

  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (event.target !== event.currentTarget) return;
      const { key, shiftKey } = event;
      if (office !== null) {
        // API.md §5: the container receives the keys and calls the engine.
        const pan = 64 * office.camera.get().zoom;
        const arrows: Record<string, 'up' | 'down' | 'left' | 'right'> = {
          ArrowUp: 'up',
          ArrowDown: 'down',
          ArrowLeft: 'left',
          ArrowRight: 'right',
        };
        const direction = arrows[key];
        if (direction !== undefined && shiftKey) {
          office.camera.panBy(
            direction === 'left' ? -pan : direction === 'right' ? pan : 0,
            direction === 'up' ? -pan : direction === 'down' ? pan : 0,
          );
        } else if (direction !== undefined) {
          office.focusToward(direction);
        } else if (key === 'Tab') {
          if (office.focusNext(shiftKey ? -1 : 1) === null) return;
        } else if (key === '+' || key === '=') office.camera.zoomBy(1);
        else if (key === '-') office.camera.zoomBy(-1);
        else if (key === '0') office.camera.resetZoom();
        else if (key === 'Home') office.camera.fitAll();
        else if (key === 'f' || key === 'F') office.camera.follow(office.getSelection());
        else if (key === 'Escape') office.select(null);
        else if (key === 'Enter') {
          const selected = office.getSelection();
          const agentKey = selected === null ? null : agentKeyOf(controller.sceneIds, selected);
          if (agentKey !== null) onSelectAgent(agentKey);
        } else return;
        event.preventDefault();
        return;
      }
      const current = focusKey ?? controller.selectedKey;
      if (key === 'ArrowRight' || key === 'ArrowDown') setFocusKey(stepKey(layout, current, 1));
      else if (key === 'ArrowLeft' || key === 'ArrowUp') setFocusKey(stepKey(layout, current, -1));
      else if (key === 'Home') setFocusKey(layout.agents[0]?.key ?? null);
      else if (key === 'End') setFocusKey(layout.agents[layout.agents.length - 1]?.key ?? null);
      else if (key === 'Enter' || key === ' ') {
        const target = current ?? stepKey(layout, null, 1);
        if (target !== null) {
          setFocusKey(target);
          onSelectAgent(target);
        }
      } else return;
      event.preventDefault();
    },
    [office, focusKey, controller.selectedKey, controller.sceneIds, layout, onSelectAgent],
  );

  // ---------------------------------------------------------------------------------------- tooltip and description

  const tipText =
    hovered === null ? null : tooltipText(hovered.agentId, hovered.asleep, controller);
  useLayoutEffect(() => {
    const tip = tipRef.current;
    const host = container.current;
    if (hovered === null || tip === null || host === null) return;
    // Measured and placed before the paint; React never sets `left`/`top` itself, so this does not fight a render.
    const place = placeTooltip(
      hovered.box,
      { width: tip.offsetWidth, height: tip.offsetHeight },
      { width: host.clientWidth, height: host.clientHeight },
    );
    tip.style.left = `${String(place.left)}px`;
    tip.style.top = `${String(place.top)}px`;
  }, [hovered, tipText]);

  const roster = controller.sceneRoster;
  const agents = controller.agents;
  const description = useMemo(
    () =>
      describeRoster(roster ?? rosterFromAgents(agents), (entry) => toSafeLabel(entry.label, 40)),
    [roster, agents],
  );

  return (
    <div
      ref={container}
      role="group"
      aria-label={ariaLabel}
      aria-describedby={rosterId}
      tabIndex={0}
      onKeyDown={onKeyDown}
      className={cn('relative', className)}
      data-engine={phase === 'engine' ? 'engine' : 'placeholder'}
    >
      <canvas
        key={phase}
        ref={canvasRef}
        aria-hidden="true"
        onClick={onCanvasClick}
        style={phase === 'placeholder' ? { width: size.width, height: size.height } : undefined}
      />
      <p id={rosterId} className="sr-only" data-scene-roster>
        {description}
      </p>
      {tipText === null ? null : (
        <div
          ref={tipRef}
          aria-hidden="true"
          data-scene-tooltip
          className="pointer-events-none absolute top-0 left-0 z-(--esc-z-tooltip) w-fit max-w-tooltip-max-width rounded-control bg-tooltip-bg p-tooltip-padding text-caption text-balance text-tooltip-text"
        >
          {tipText}
        </div>
      )}
    </div>
  );
}
