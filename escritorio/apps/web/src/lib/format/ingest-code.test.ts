import { describe, expect, it } from 'vitest';

import { INGEST_ERROR_CODES } from '@escritorio/contracts';

import { ingestCodeSeverity, ingestCodeText } from './ingest-code';

describe('ingestCodeText', () => {
  // Every code of the closed list of contract v1.3 has a sentence (INGEST_ERROR_CODES).
  it.each([...INGEST_ERROR_CODES])(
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
    expect(ingestCodeText('codigo_novo')).toBeUndefined();
    expect(ingestCodeSeverity('codigo_novo')).toBeUndefined();
    expect(ingestCodeText('toString')).toBeUndefined();
    expect(ingestCodeSeverity('disk_full')).toBe('danger');
    expect(ingestCodeSeverity('worker_crashed')).toBe('danger');
  });
});
