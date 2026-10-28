// Valida todas as linhas de todos os *.jsonl de uma pasta de spool com o schema zod do contrato
// (`AnySpoolLineSchema`, packages/contracts/src/events.ts, importado direto do TypeScript pelo type stripping do Node 24).
//
// node validate-spool.mjs <pasta-do-spool>
// Saída (stdout): {"files":n,"lines":n,"valid":n,"invalid":n,"full":n,"error":n,"issues":[...]} — `issues` só com o
// arquivo, o número da linha e os caminhos/códigos do zod (nunca o conteúdo da linha).
// Código de saída: 0 = todas válidas; 1 = alguma inválida; 3 = schema indisponível (dependências não instaladas).
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const dir = process.argv[2];
if (!dir) {
  process.stderr.write('usage: node validate-spool.mjs <spool-dir>\n');
  process.exit(2);
}

let AnySpoolLineSchema;
try {
  ({ AnySpoolLineSchema } = await import('../../contracts/src/events.ts'));
} catch (e) {
  process.stderr.write(`schema unavailable: ${e instanceof Error ? e.message : String(e)}\n`);
  process.exit(3);
}

function* walk(d) {
  for (const name of readdirSync(d)) {
    const p = join(d, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (name.endsWith('.jsonl')) yield p;
  }
}

const summary = { files: 0, lines: 0, valid: 0, invalid: 0, full: 0, error: 0, issues: [] };
for (const file of walk(dir)) {
  summary.files++;
  const text = readFileSync(file, 'utf8');
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  lines.forEach((line, i) => {
    summary.lines++;
    let value;
    try {
      value = JSON.parse(line);
    } catch {
      summary.invalid++;
      summary.issues.push({ file: relative(dir, file), line: i + 1, code: 'not_json' });
      return;
    }
    const r = AnySpoolLineSchema.safeParse(value);
    if (r.success) {
      summary.valid++;
      if (value.payload === null) summary.error++;
      else summary.full++;
    } else {
      summary.invalid++;
      if (summary.issues.length < 20) {
        summary.issues.push({
          file: relative(dir, file),
          line: i + 1,
          zod: r.error.issues.map((x) => ({ path: x.path.join('.'), code: x.code })),
        });
      }
    }
  });
}
process.stdout.write(JSON.stringify(summary) + '\n');
process.exit(summary.invalid === 0 ? 0 : 1);
