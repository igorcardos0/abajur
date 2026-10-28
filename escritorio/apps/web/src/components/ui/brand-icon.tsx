import { ICONS, STROKE_WIDTH_AT_16, type IconName } from '@escritorio/brand-assets';
import { cn } from 'cn';

// Status (8) and area (9) icons of the brand (docs/design/icones.md section 4), drawn from the package data so no
// SVG is copied and nothing is fetched at runtime. 16 px uses the thinner stroke. Decorative unless `title` is set:
// state and area are always accompanied by their text label.
export type BrandIconSize = 16 | 20 | 24;

export interface BrandIconProps {
  readonly name: IconName;
  readonly size?: BrandIconSize;
  /** Accessible name; omit when a text label sits next to the icon. */
  readonly title?: string;
  readonly className?: string;
}

const SIZE_CLASS: Record<BrandIconSize, string> = {
  16: 'size-icon-sm',
  20: 'size-icon-md',
  24: 'size-icon-lg',
};

function BrandIcon({ name, size = 20, title, className }: BrandIconProps) {
  const icon = ICONS[name];
  return (
    <svg
      viewBox={icon.viewBox}
      fill="none"
      stroke="currentColor"
      strokeWidth={size === 16 ? STROKE_WIDTH_AT_16 : 2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cn('shrink-0', SIZE_CLASS[size], className)}
      aria-hidden={title ? undefined : true}
      role={title ? 'img' : undefined}
      aria-label={title}
      focusable="false"
      data-icon={name}
    >
      {icon.elements.map((element, index) => {
        switch (element[0]) {
          case 'path':
            return <path key={index} {...element[1]} />;
          case 'circle':
            return <circle key={index} {...element[1]} />;
          case 'ellipse':
            return <ellipse key={index} {...element[1]} />;
          case 'rect':
            return <rect key={index} {...element[1]} />;
          case 'line':
            return <line key={index} {...element[1]} />;
        }
      })}
    </svg>
  );
}

export { BrandIcon };
