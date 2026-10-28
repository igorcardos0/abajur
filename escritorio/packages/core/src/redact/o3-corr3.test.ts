// O3-CORR ciclo 3 (catalog 1.1.7): SEC-061 (COD-R2-01 of the gate O3-SE-02 R2). The common forms that leaked in
// 1.1.6, in TS and Rust: `.pgpass` written by a script or indented, `NOMEPASS=` with the suffix glued, `SSHPASS:` in a
// compose/Actions/JSON map and the Kubernetes `name:`/`value:` pair, `net user` with a quoted account or an option
// first. Each one leaked with 1.1.6; the Rust twin is `o3corr3_*` in
// packages/hooks/native/crates/escritorio-redact/src/tests.rs. Synthetic values only.
import { describe, expect, it } from 'vitest';
import { redactText } from './index.ts';

const V = 'Wq4Tz8Np2Hc6';

describe('SEC-061: the common forms of the gate (COD-R2-01) are masked', () => {
  const forms: [string, string][] = [
    ['pgpass echo "..."', `echo "db:5432:app:app:${V}" > ~/.pgpass`],
    ["pgpass echo '...' >>", `echo 'db:5432:app:app:${V}' >> ~/.pgpass`],
    ['pgpass echo bare', `echo db:5432:app:app:${V} > ~/.pgpass`],
    [
      'pgpass Dockerfile RUN',
      `RUN echo "db:5432:*:app:${V}" > /root/.pgpass && chmod 600 /root/.pgpass`,
    ],
    ['pgpass printf', `printf '%s\\n' "db:5432:app:app:${V}" > ~/.pgpass`],
    [
      'pgpass Set-Content',
      `Set-Content $env:APPDATA\\postgresql\\pgpass.conf "db:5432:app:app:${V}"`,
    ],
    ['pgpass indented 4', `    db:5432:app:app:${V}`],
    ['pgpass YAML block', `pgpass: |\n  db:5432:app:app:${V}`],
    ['DBPASS=', `DBPASS=${V}`],
    ['export DBPASS="..."', `export DBPASS="${V}"`],
    ['SMTPPASS=', `SMTPPASS=${V}`],
    ['ROOTPASS=', `ROOTPASS=${V}`],
    ['ADMINPASS=', `ADMINPASS=${V}`],
    ['FTPPASS=', `FTPPASS=${V}`],
    ['MYSQLPASS=', `MYSQLPASS=${V}`],
    ['dbpass: (YAML)', `dbpass: ${V}`],
    ['DBPWD=', `DBPWD=${V}`],
    ['compose environment', `environment:\n  SSHPASS: ${V}`],
    ['compose map with quotes', `  SSHPASS: "${V}"`],
    ['JSON SSHPASS', `{"SSHPASS":"${V}"}`],
    ['GitHub Actions env', `env:\n  SSHPASS: ${V}`],
    ['Kubernetes name/value', `- name: SSHPASS\n  value: ${V}`],
    ['Kubernetes DB_PASSWORD', `env:\n  - name: DB_PASSWORD\n    value: "${V}"`],
    ['net user quoted account', `net user "svc app" ${V} /add`],
    ['net user /add first', `net user /add app ${V}`],
    ['net user /domain first', `net user /domain app ${V}`],
    ['net  use (two spaces)', `net  use \\\\srv\\share ${V}`],
  ];
  it.each(forms)('%s', (_name, input) => {
    const out = redactText(input);
    expect(out).not.toContain(V);
    expect(out).toContain('[REDACTED:senha]');
  });

  it('keeps the context around the password', () => {
    expect(redactText(`echo "db:5432:app:app:${V}" > ~/.pgpass`)).toBe(
      'echo "db:5432:app:app:[REDACTED:senha]" > ~/.pgpass',
    );
    expect(redactText(`- name: SSHPASS\n  value: ${V}`)).toBe(
      '- name: SSHPASS\n  value: [REDACTED:senha]',
    );
    expect(redactText(`net user "svc app" ${V} /add`)).toBe(
      'net user "svc app" [REDACTED:senha] /add',
    );
  });

  it('does not touch what is not a password next to the new forms', () => {
    for (const s of [
      'chmod 600 ~/.pgpass && ls -la ~/.pgpass 12:30:45',
      'echo "db:5432:app:app:" > ~/.pgpass',
      '    12:30:45',
      'CACHE_BYPASS_DIR=/tmp/x',
      'DBPASS=$DB_SENHA ./migrate',
      'dbpass: ${DB_PASS}',
      'bypass: true',
      'compass: norte',
      'SSHPASS: ${{ secrets.SSHPASS }}',
      'Use SSHPASS: defina a variável antes do sshpass -e',
      '- name: SSHPASS\n  valueFrom:\n    secretKeyRef: {name: s, key: k}',
      '- name: LOG_LEVEL\n  value: debug',
      'net user /domain app',
      'net user "svc app" * /add',
    ]) {
      expect(redactText(s), s).toBe(s);
    }
  });
});
