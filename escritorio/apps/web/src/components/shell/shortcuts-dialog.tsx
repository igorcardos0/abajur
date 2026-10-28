'use client';

import { Keyboard } from 'lucide-react';

import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Kbd } from '@/components/ui/kbd';
import { tp } from '@/lib/format/pending-texts';
import { t, type MessageKey } from '@/lib/i18n';
import { SHORTCUTS, spokenKeys, type ShortcutContext } from '@/lib/shortcuts';

// ShortcutsDialog (`Ctrl+/`, docs/design/ux/README.md section 6): a table per context. Radix traps the focus, `Esc`
// closes and the focus returns to whatever opened it. Key caps are read in full ("Control mais Shift mais L").
const CONTEXT_LABEL: Record<ShortcutContext, MessageKey> = {
  global: 'shortcuts.context.global',
  session: 'shortcuts.context.session',
  scene: 'shortcuts.context.scene',
  panel: 'shortcuts.context.panel',
  replay: 'shortcuts.context.replay',
  console: 'shortcuts.context.console',
};

const ORDER: readonly ShortcutContext[] = [
  'global',
  'session',
  'scene',
  'panel',
  'replay',
  'console',
];

export function ShortcutsDialog({
  open,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent aria-describedby={undefined} className="sm:max-w-dialog-width-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Keyboard aria-hidden="true" className="size-icon-md" />
            {t('shortcuts.title')}
          </DialogTitle>
        </DialogHeader>
        <div className="flex max-h-[60vh] flex-col gap-stack-md overflow-y-auto pr-1">
          {ORDER.map((context) => {
            const rows = SHORTCUTS.filter((s) => s.context === context);
            if (rows.length === 0) return null;
            return (
              <section key={context} aria-labelledby={`shortcuts-${context}`}>
                <h3 id={`shortcuts-${context}`} className="mb-1 text-body-strong text-fg-strong">
                  {t(CONTEXT_LABEL[context])}
                </h3>
                <table className="w-full text-small">
                  <tbody>
                    {rows.map((row) => (
                      <tr key={row.id} className="border-b border-line-subtle last:border-0">
                        <th
                          scope="row"
                          className="py-1.5 pr-3 text-left font-normal text-fg-primary"
                        >
                          {tp(row.action)}
                        </th>
                        <td className="py-1.5 text-right">
                          <Kbd keys={row.keys} spoken={spokenKeys(row.keys)} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            );
          })}
        </div>
      </DialogContent>
    </Dialog>
  );
}
