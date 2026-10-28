import { cn } from 'cn';

import { portraitPaths } from './portrait-paths';

// AgentPortrait (docs/design/ux/componentes.md section 3): 16 x 16 pixel-art head and shoulders, shown at 2x
// (`sm`, size.portrait.sm = 32 px) or 3x (`md`, 48 px); whole-pixel scale only. Props:
//  - agentName: the catalog name (`frontend-ui`) or the technical type of a visitor; it only picks the look.
//  - label: the accessible name (catalog label, or "Visitante"); never agent-authored content.
//  - decorative: hide from assistive tech when the name is written next to it (lists).
export interface AgentPortraitProps {
  readonly agentName: string;
  readonly label: string;
  readonly size?: 'sm' | 'md';
  readonly decorative?: boolean;
  readonly className?: string;
}

function AgentPortrait({
  agentName,
  label,
  size = 'sm',
  decorative = false,
  className,
}: AgentPortraitProps) {
  const paths = portraitPaths(agentName);
  return (
    <svg
      viewBox="0 0 16 16"
      shapeRendering="crispEdges"
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : label}
      aria-hidden={decorative ? true : undefined}
      focusable="false"
      className={cn(
        'shrink-0 rounded-chip border border-portrait-border bg-portrait-bg',
        size === 'md' ? 'size-portrait-md' : 'size-portrait-sm',
        className,
      )}
    >
      {paths.map((path) => (
        <path key={path.fill} fill={path.fill} d={path.d} />
      ))}
    </svg>
  );
}

export { AgentPortrait };
