import { Button } from '@/components/ui/button';
import { t } from '@/lib/i18n';

import { formatBytes } from './sanitize';
import type { BoundedText } from './use-bounded-text';

// "Mostrando 64 KB de 1,2 MB" + "Mostrar mais" (SR-109). Rendered only when the field was cut.
export function BoundedFooter({ bounded }: { readonly bounded: BoundedText }) {
  if (!bounded.truncated) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 text-caption text-untrusted-meta-text">
      <span>
        {t('common.showing-of', {
          mostrado: formatBytes(bounded.shownBytes),
          total: formatBytes(bounded.totalBytes),
        })}
      </span>
      <Button type="button" variant="link" size="xs" onClick={bounded.showMore}>
        {t('common.show-more')}
      </Button>
    </div>
  );
}
