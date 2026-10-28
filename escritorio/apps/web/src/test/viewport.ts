// A stand-in for IntersectionObserver that measures like the real one, for component tests (jsdom has no layout). The test
// places the elements it cares about in a viewport `height` px tall (`place(element, top, height)`, in page coordinates) and
// scrolls the page (`scrollTo(y)`); each observer then reports the way the browser does: once right after `observe`, and
// again only when the visible share of an element crosses one of its thresholds (or stops/starts intersecting). An element
// that was never placed is off screen. Used for the approval guard of the console cards (SR-077) with cards taller than
// the viewport (hosted-perms, 2026-10-28).

interface Box {
  readonly top: number;
  readonly height: number;
}

interface Watch {
  readonly target: Element;
  /** -1 before the first report, so the first measurement is always delivered (as in the spec). */
  index: number;
  intersecting: boolean;
}

interface Measurer {
  measure(): void;
}

export class ViewportModel {
  readonly height: number;
  private readonly boxes = new Map<Element, Box>();
  private readonly observers = new Set<Measurer>();
  private scrollY = 0;

  constructor(height: number) {
    this.height = height;
  }

  /** Puts `element` at `top` (page coordinates) with `height` px. Call `flush()` (inside `act`) to deliver the change. */
  place(element: Element, top: number, height: number): void {
    this.boxes.set(element, { top, height });
  }

  /** Scrolls the page to `y` and delivers what changed. Call inside `act`. */
  scrollTo(y: number): void {
    this.scrollY = y;
    this.flush();
  }

  /** Share of `element` inside the viewport now (0 when it was never placed). */
  ratio(element: Element): number {
    const box = this.boxes.get(element);
    if (box === undefined || box.height <= 0) return 0;
    const top = box.top - this.scrollY;
    const visible = Math.max(0, Math.min(top + box.height, this.height) - Math.max(top, 0));
    return visible / box.height;
  }

  /** Measures every observed element again and delivers the crossings. Call inside `act`. */
  flush(): void {
    for (const observer of [...this.observers]) observer.measure();
  }

  /** How many observers are connected now. */
  get connected(): number {
    return this.observers.size;
  }

  /** The `IntersectionObserver` class bound to this viewport, for `vi.stubGlobal('IntersectionObserver', ...)`. */
  observerClass(): typeof IntersectionObserver {
    return boundObserverClass(this, this.observers);
  }
}

function boundObserverClass(
  model: ViewportModel,
  registry: Set<Measurer>,
): typeof IntersectionObserver {
  class ModelObserver implements Measurer {
    readonly root = null;
    readonly rootMargin = '0px';
    readonly thresholds: readonly number[];
    private readonly callback: IntersectionObserverCallback;
    private readonly watches: Watch[] = [];

    constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
      this.callback = callback;
      const threshold = options?.threshold ?? 0;
      this.thresholds = (Array.isArray(threshold) ? [...threshold] : [threshold]).sort(
        (a, b) => a - b,
      );
      registry.add(this);
    }

    observe(target: Element): void {
      if (this.watches.some((w) => w.target === target)) return;
      this.watches.push({ target, index: -1, intersecting: false });
      this.measure();
    }

    unobserve(target: Element): void {
      const at = this.watches.findIndex((w) => w.target === target);
      if (at >= 0) this.watches.splice(at, 1);
    }

    disconnect(): void {
      this.watches.length = 0;
      registry.delete(this);
    }

    takeRecords(): IntersectionObserverEntry[] {
      return [];
    }

    /** Delivers one entry per watched element whose threshold index or intersecting state changed. */
    measure(): void {
      const entries: IntersectionObserverEntry[] = [];
      for (const watch of this.watches) {
        const ratio = model.ratio(watch.target);
        const intersecting = ratio > 0;
        const above = this.thresholds.findIndex((value) => value > ratio);
        const index = !intersecting ? 0 : above === -1 ? this.thresholds.length : above;
        if (index === watch.index && intersecting === watch.intersecting) continue;
        watch.index = index;
        watch.intersecting = intersecting;
        entries.push({
          target: watch.target,
          intersectionRatio: ratio,
          isIntersecting: intersecting,
          time: 0,
        } as unknown as IntersectionObserverEntry);
      }
      if (entries.length > 0) this.callback(entries, this as unknown as IntersectionObserver);
    }
  }
  return ModelObserver as unknown as typeof IntersectionObserver;
}
