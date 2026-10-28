// Text for a `lastErrorCode` of the ingestion (SR-126/SR-127). Only codes the app has a sentence for answer; any other
// code (or null) gives `undefined`, and the caller keeps its generic text. The code itself is never shown.
import { t, type MessageKey } from '@/lib/i18n';

export type IngestCodeSeverity = 'warning' | 'strong-warning' | 'danger';

interface IngestCodeEntry {
  readonly key: MessageKey;
  readonly severity: IngestCodeSeverity;
}

const CODES: Readonly<Record<string, IngestCodeEntry>> = {
  disk_low: { key: 'ingest-code.disk-low', severity: 'warning' },
  disk_critical: { key: 'ingest-code.disk-critical', severity: 'strong-warning' },
  db_integrity_failed: { key: 'ingest-code.db-integrity-failed', severity: 'danger' },
  db_backup_failed: { key: 'ingest-code.db-backup-failed', severity: 'warning' },
};

function entryOf(code: string | null | undefined): IngestCodeEntry | undefined {
  return code && Object.hasOwn(CODES, code) ? CODES[code] : undefined;
}

export function ingestCodeText(code: string | null | undefined): string | undefined {
  const entry = entryOf(code);
  return entry ? t(entry.key) : undefined;
}

export function ingestCodeSeverity(
  code: string | null | undefined,
): IngestCodeSeverity | undefined {
  return entryOf(code)?.severity;
}
