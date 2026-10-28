import { KeyRound } from 'lucide-react';
import { cn } from 'cn';

import { t } from '@/lib/i18n';

// SecretChip (docs/design/ux/componentes.md section 6; SR-115): `[REDACTED:<type>]` shown as "segredo mascarado · <type>".
// Props: `type` is the marker type of the main process (`[a-z0-9_]{1,40}`, validated by the segmenter; anything else is
// refused here too). There is no reveal action. Screen readers get "segredo mascarado, tipo aws"; copying the
// surrounding text copies the original marker (the visible label is not selectable, the marker is a hidden run).
export interface SecretChipProps {
  readonly type: string;
  readonly className?: string;
}

const TYPE_PATTERN = /^[a-z0-9_]{1,40}$/;

function SecretChip({ type, className }: SecretChipProps) {
  const safeType = TYPE_PATTERN.test(type) ? type : 'unknown';
  return (
    <span
      role="img"
      aria-label={t('common.secret.label', { tipo: safeType })}
      data-secret={safeType}
      className={cn(
        'relative inline-flex items-center gap-1 rounded-chip border border-secret-chip-border bg-secret-chip-bg px-1.5 align-baseline font-sans text-caption text-secret-chip-text',
        className,
      )}
    >
      <KeyRound aria-hidden="true" className="size-icon-xs text-secret-chip-icon" />
      <span aria-hidden="true" className="select-none">
        {t('common.secret', { tipo: safeType })}
      </span>
      <span aria-hidden="true" className="absolute size-px overflow-hidden opacity-0">
        {`[REDACTED:${safeType}]`}
      </span>
    </span>
  );
}

export { SecretChip };
