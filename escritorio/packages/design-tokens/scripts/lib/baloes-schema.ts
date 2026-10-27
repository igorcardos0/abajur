// ajv (JSON Schema 2020-12, strict) validation of docs/design/ux/baloes.json.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { REPO_DIR } from './build-outputs.ts';

export const BALOES_JSON = join(REPO_DIR, 'docs', 'design', 'ux', 'baloes.json');
export const BALOES_SCHEMA = join(REPO_DIR, 'docs', 'design', 'ux', 'baloes.schema.json');

export interface BaloesValidation {
  valid: boolean;
  errors: string[];
  rules: number;
  examples: number;
}

export function validateBaloes(data: unknown): BaloesValidation {
  const schema = JSON.parse(readFileSync(BALOES_SCHEMA, 'utf8')) as Record<string, unknown>;
  // strictRequired is off: the match schema uses oneOf + required over properties declared in the parent object.
  const ajv = new Ajv2020({ strict: true, strictRequired: false, allErrors: true });
  const validate = ajv.compile(schema);
  const valid = validate(data);
  const record = data as { rules?: unknown[]; examples?: unknown[] };
  return {
    valid,
    errors: (validate.errors ?? []).map((e) => `${e.instancePath || '/'} ${e.message ?? ''}`),
    rules: Array.isArray(record.rules) ? record.rules.length : 0,
    examples: Array.isArray(record.examples) ? record.examples.length : 0,
  };
}
