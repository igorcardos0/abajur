import { cn } from 'cn';

// Skeleton (docs/design/ux/README.md section 4): shown only after 300 ms by the screens (see useDelayedFlag);
// the owning region carries aria-busy and the hidden "Carregando…" text. The pulse stops with reduced motion.
function Skeleton({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="skeleton"
      aria-hidden="true"
      className={cn('motion-safe-anim animate-pulse rounded-control bg-skeleton-base', className)}
      {...props}
    />
  );
}

export { Skeleton };
