'use client';

import { Copy } from 'lucide-react';

import { useToast } from '@/components/feedback/toast';
import { Button } from '@/components/ui/button';
import { toSafeLabel } from '@/components/untrusted/sanitize';
import { t } from '@/lib/i18n';

import type { FileRow, TouchedFiles } from './model';
import { SectionEmpty } from './section-parts';

// "Arquivos" (painel-agente.md section 4): what the agent edited and read, as paths relative to the project in mono. The
// paths come from tool calls, so they are shown as plain text through `toSafeLabel` (escapes and a bounded length) and
// never as markup or links.
export function FilesSection({ files }: { readonly files: TouchedFiles }) {
  if (files.edited.length === 0 && files.read.length === 0) {
    return <SectionEmpty text={t('painel.files.empty')} />;
  }
  return (
    <div className="flex flex-col gap-4">
      <FileGroup title={t('painel.files.edited')} rows={files.edited} />
      <FileGroup title={t('painel.files.read')} rows={files.read} />
    </div>
  );
}

function FileGroup({ title, rows }: { readonly title: string; readonly rows: readonly FileRow[] }) {
  const toast = useToast();
  if (rows.length === 0) return null;
  const copy = (path: string): void => {
    void navigator.clipboard
      .writeText(path)
      .then(() => {
        toast.show({ kind: 'success', title: t('painel.files.copied'), id: 'painel-files-copied' });
      })
      .catch(() => {
        // Clipboard blocked: the path stays selectable.
      });
  };
  return (
    <section className="flex flex-col gap-1">
      <h4 className="text-body-strong text-fg-strong">{`${title} (${String(rows.length)})`}</h4>
      <ul className="flex flex-col">
        {rows.map((row) => {
          const shown = toSafeLabel(row.path, 300);
          return (
            <li
              key={row.path}
              className="flex items-center gap-2 border-b border-line-subtle py-1 last:border-b-0"
            >
              <span className="min-w-0 flex-1 font-mono text-mono break-all text-fg-primary">
                {shown}
              </span>
              <span className="shrink-0 text-caption text-fg-secondary tabular-nums">
                {t('painel.files.count', { n: row.count })}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={`${t('painel.files.copy')}: ${shown}`}
                title={t('painel.files.copy')}
                onClick={() => {
                  copy(shown);
                }}
              >
                <Copy aria-hidden="true" />
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
