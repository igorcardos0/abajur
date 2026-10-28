import type { KeyboardEvent } from 'react';

// Arrow-key movement inside a `role="toolbar"` (WAI-ARIA toolbar pattern): Left/Right move between the buttons and links,
// Home/End jump to the first/last. Sliders, inputs and open menus keep their own keys. Tab still walks every control.
export function moveWithinToolbar(
  event: KeyboardEvent<HTMLElement>,
  toolbar: HTMLElement | null,
): void {
  if (
    event.key !== 'ArrowRight' &&
    event.key !== 'ArrowLeft' &&
    event.key !== 'Home' &&
    event.key !== 'End'
  )
    return;
  const target = event.target as HTMLElement;
  if (target.closest('[role="slider"], input, textarea, [role="menu"], [role="listbox"]')) return;
  const items = Array.from(
    toolbar?.querySelectorAll<HTMLElement>('button:not([disabled]), a[href]') ?? [],
  );
  const current = target.closest<HTMLElement>('button, a');
  const index = current ? items.indexOf(current) : -1;
  if (index === -1) return;
  event.preventDefault();
  const next =
    event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? items.length - 1
        : (index + (event.key === 'ArrowRight' ? 1 : -1) + items.length) % items.length;
  items[next]?.focus();
}
