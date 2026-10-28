import { describe, expect, it } from 'vitest';

import { ingestCodeSeverity, ingestCodeText } from './ingest-code';

describe('ingestCodeText', () => {
  it.each(['disk_low', 'disk_critical', 'db_integrity_failed', 'db_backup_failed'])(
    'has a PT-BR sentence for %s, with the app name filled in and no code leaking',
    (code) => {
      const text = ingestCodeText(code);
      expect(text).toBeDefined();
      expect(text).not.toMatch(/ingest-code|\{app\}|_/);
      expect(text).toMatch(/Abajur|[a-zçãé]/);
    },
  );

  it('says the right thing for each severity', () => {
    expect(ingestCodeText('disk_low')).toContain('menos de 2 GB');
    expect(ingestCodeText('disk_critical')).toContain('sem o conteúdo');
    expect(ingestCodeText('db_integrity_failed')).toContain('não volta sozinha');
    expect(ingestCodeText('db_backup_failed')).toContain('nada foi atualizado');
    expect(ingestCodeSeverity('disk_low')).toBe('warning');
    expect(ingestCodeSeverity('disk_critical')).toBe('strong-warning');
    expect(ingestCodeSeverity('db_integrity_failed')).toBe('danger');
  });

  it('answers undefined for null and for codes it does not know', () => {
    expect(ingestCodeText(null)).toBeUndefined();
    expect(ingestCodeText('worker_crashed')).toBeUndefined();
    expect(ingestCodeSeverity('worker_crashed')).toBeUndefined();
  });
});
