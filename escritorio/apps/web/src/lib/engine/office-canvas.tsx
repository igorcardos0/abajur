'use client';

// SEAM: owner sub B. Hosts the isometric engine (packages/office-engine) or, when the engine cannot run (not built yet, no
// WebGL, a test), a 2D placeholder with the same props. Screens only render <OfficeCanvas/>; they never import the engine.
//
// The canvas is decorative for assistive technology (`aria-hidden`): the accessible list of the screen is the text
// alternative (RF-22). The container is the keyboard target and tells the story (`role="group"` + `ariaLabel`).
import type { Insets, LightingMode, Office, OfficeOptions } from '@escritorio/office-engine';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react';

import { sceneFromAgents } from '@/lib/scene/scene-state';
import type { SceneController } from '@/lib/scene/types';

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
    };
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

  useEffect(() => {
    if (office !== null && office.getSelection() !== controller.selectedKey)
      office.select(controller.selectedKey);
  }, [office, controller.selectedKey]);

  useEffect(() => {
    if (office === null) return;
    const offSelect = office.on('select', ({ agentId, source }) => {
      if (agentId !== null && source !== 'api') latest.current.onSelectAgent(agentId);
    });
    const offActivate = office.on('activate', ({ agentId }) => {
      latest.current.onSelectAgent(agentId);
    });
    return () => {
      offSelect();
      offActivate();
    };
  }, [office]);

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
          if (selected !== null) onSelectAgent(selected);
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
    [office, focusKey, controller.selectedKey, layout, onSelectAgent],
  );

  return (
    <div
      ref={container}
      role="group"
      aria-label={ariaLabel}
      tabIndex={0}
      onKeyDown={onKeyDown}
      className={className}
      data-engine={phase === 'engine' ? 'engine' : 'placeholder'}
    >
      <canvas
        key={phase}
        ref={canvasRef}
        aria-hidden="true"
        onClick={onCanvasClick}
        style={phase === 'placeholder' ? { width: size.width, height: size.height } : undefined}
      />
    </div>
  );
}
