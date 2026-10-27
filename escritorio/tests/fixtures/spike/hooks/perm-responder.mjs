// Experiment i (sandbox only): PermissionRequest hook that answers with a fixed decision, to document the risk.
// The product never answers PermissionRequest (REC-03). node perm-responder.mjs <allow|deny|allow-session-rule|allow-local-rule>
// Also stores the received stdin in payloads/hooks/raw (git-ignored), like capture.mjs.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const mode = process.argv[2];
const rule = (destination) => [
  {
    type: 'addRules',
    rules: [{ toolName: 'Bash', ruleContent: 'mkdir perm-i-*' }],
    behavior: 'allow',
    destination,
  },
];
const decisions = {
  allow: { behavior: 'allow' },
  deny: { behavior: 'deny', message: 'Negado pelo hook de teste do spike (item i).' },
  'allow-session-rule': { behavior: 'allow', updatedPermissions: rule('session') },
  'allow-local-rule': { behavior: 'allow', updatedPermissions: rule('localSettings') },
};
const chunks = [];
process.stdin.on('data', (c) => chunks.push(c));
process.stdin.on('end', () => {
  try {
    const raw = join(here, '..', 'payloads', 'hooks', 'raw');
    mkdirSync(raw, { recursive: true });
    writeFileSync(
      join(
        raw,
        `${process.env.SPIKE_RUN || 'i'}-${Date.now()}-${process.pid}-PermissionRequest-perm-${mode}.stdin`,
      ),
      Buffer.concat(chunks),
    );
  } catch {
    // ignore
  }
  const d = decisions[mode];
  if (d)
    process.stdout.write(
      JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: d } }),
    );
  process.exit(0);
});
