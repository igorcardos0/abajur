# Gate de segurança da O3 — verificações detalhadas

| Versão | Data | Responsável |
|---|---|---|
| 1.1 | 2026-10-28 | seguranca-auth-dados (O3-SE-02) — matriz do pipe (ADR-009) |
| 1.0 | 2026-10-27 | lead-seguranca (O0-SE-01) |

Complementa a §7 de `docs/seguranca/threat-model.md`. Os critérios do que **bloqueia** a entrega estão lá (§7.1).
- Este arquivo lista os comandos, os alvos e os critérios de aprovação, por tema.
- Os comandos são indicativos: o gate usa os nomes registrados pelos relatórios do backend e do QA na O1/O2, e os marcados "(confirmar na O3)" precisam ser conferidos com `--help` da versão instalada.
- Evidências: `docs/seguranca/evidencias/<AAAA-MM-DD>/<sub>/`, sem segredos em claro (só os 4 primeiros caracteres seguidos de `****`).

## 1. Servidor de controle, casca Electron, instalador do app e supply chain

Convenções:
- `<porta>` e `<token-teste>` vêm de uma instalação de **teste**. O token é sintético (`ESCRITORIO-TESTE-TOKEN-NAO-REAL-0001`).
- `<App>` é o nome do executável definido na O4.
- As evidências vão para `docs/seguranca/evidencias/<AAAA-MM-DD>/seguranca-infra-supplychain/`.
- "(confirmar na O3)" = o nome ou as flags precisam ser conferidos com `--help` da versão instalada.

### Servidor de controle por named pipe (ADR-009) — v1.1

> **A matriz "Servidor de controle" logo abaixo (http: Bind, Host, Origin, Sec-Fetch, token, método/rota) está OBSOLETA pelo ADR-009.** O transporte é um named pipe local autenticado, sem porta TCP, URL, token em header nem CORS. Esta é a matriz do pipe, executada no gate O3-SE-02.2 (binário real `ctl` com `--features test-args` em `CARGO_TARGET_DIR` próprio, `--locked -j 4`; servidor de teste `ctl-test-server.mjs` e impostores em diretórios temporários; processos filhos com `windowsHide`/`CREATE_NO_WINDOW`). PoCs e saídas: `docs/seguranca/evidencias/2026-10-28/gate-o3-se-02/seguranca-auth-dados/`.

| Tema | Teste | Comando / PoC | Critério de aprovação | Resultado O3 |
|---|---|---|---|---|
| Autenticação do servidor | cargo test (ctl + hook-common) | `cargo test --release --locked --offline -j 4 -p escritorio-hook-ctl -p hook-common --features escritorio-hook-ctl/test-args` | 56/56 verdes; negativos (chave errada, imagem fora da allowlist, integridade baixa, chave com ACL fraca) com stdout vazio | 56/56 ✓ (`cargo-test-ctl.txt`) |
| Impostor sem a chave | PoC Node (`poc-sec007-impostor.mjs`) | servidor `--key-mode random` | stdout vazio, nada entregue | `server-hmac-mismatch` ✓ |
| Impostor com imagem fora da allowlist | PoC | `--allow cmd.exe`, servidor node | stdout vazio | `server-image-not-allowed` ✓ |
| Impostor que segura a conexão | PoC | servidor `--mode hold` | cliente desiste no prazo de handshake | `deadline` ~204 ms ✓ |
| Servidor de integridade baixa / AppContainer | vitest + cargo | processo Low real (`runAtLowIntegrity`, `S-1-16-4096`); `neg_server_with_low_integrity_is_refused` | recusado; chave `NO_READ_UP` ilegível por Low | `server-integrity-low`/`server-appcontainer` ✓ |
| Squatting do nome do pipe | integração | impostor toma `\\.\pipe\…` antes do app | app → `PipeInUseError` → aviso "possível sequestro"; cliente silencioso | `pipe_in_use` na UI; cliente `owner-mismatch` ✓ |
| Forja de `agent_id`/`tool_use_id` (stdin > 1 MiB) | PoC + integração `3b` | `tool_input` 1,1 MiB com ids forjados dentro | só nível 1 lido; `truncated` → estado mais restritivo | id forjado não promovido; `emitted-deny` com principal parado ✓ |
| Resposta proibida | cargo/property | `allow`/`updatedInput`/chave extra/duplicada/bidi/>16 KiB | stdout vazio ou uma das 3 formas | todas recusadas (`response-*`) ✓ |
| App fechado | PoC | sem servidor | silêncio rápido, código 0 | `pipe-absent`, t=0 ms ✓ |
| Binário de produção sem args de teste | PoC | `ctl-prod.exe --allow/--key-file/--pipe` | args ignorados, silêncio; 0 strings de args no binário | `config-absent`; grep=0 ✓ |

### Servidor de controle (http — OBSOLETO pelo ADR-009, mantido como histórico)

| Tema | Ferramenta / teste | Comando exato | Alvo | Critério de aprovação |
|---|---|---|---|---|
| Bind | PowerShell | `Get-NetTCPConnection -State Listen \| Where-Object LocalPort -eq <porta> \| Select-Object LocalAddress,OwningProcess` | App aberto e guardião | Uma única linha, `127.0.0.1`, PID do app/guardião |
| Bind exclusivo | PowerShell | `$s=[Net.Sockets.Socket]::new('InterNetwork','Stream','Tcp'); $s.SetSocketOption('Socket','ReuseAddress',$true); $s.Bind([Net.IPEndPoint]::new([Net.IPAddress]::Loopback,<porta>))` | App aberto | Exceção `SocketException` (endereço em uso) |
| IPv6 | PowerShell (2º processo) | `$l=[Net.Sockets.TcpListener]::new([Net.IPAddress]::IPv6Loopback,<porta>); $l.Start()` e depois 100 chamadas do hook (sandbox) | App aberto | 100/100 chamadas no contador do app; alerta do SR-026 em ≤ 60 s |
| Host errado | curl | `curl.exe -s -o NUL -w "%{http_code}" -X POST "http://127.0.0.1:<porta>/hooks/control" -H "Host: evil.example:<porta>" -H "Content-Type: application/json" -H "X-Escritorio-Token: <token-teste>" -d "{}"` | Servidor | `421` |
| Origin presente | curl | mesmo comando com `-H "Origin: https://evil.example"` e, em outra execução, `-H "Origin: null"` | Servidor | `403` nos dois |
| Sec-Fetch | curl | mesmo comando com `-H "Sec-Fetch-Site: cross-site"` | Servidor | `403` |
| Content-Type | curl | mesmo comando com `-H "Content-Type: text/plain"` | Servidor | `415` |
| Token ausente ou errado | curl | sem o header; e com `-H "X-Escritorio-Token: errado"` | Servidor | `403`, corpo vazio |
| Método e rota | curl | `-X GET`; `-X OPTIONS -D -`; `POST /hooks/control?x=1`; `POST /hooks/controlx`; `POST /` | Servidor | `405`, `405` (sem nenhum `Access-Control-*` no `-D -`), `404`, `404`, `404` |
| Sem comandos | Node (teste de integração) | `pnpm --filter <pacote do desktop> test -- control-server.commands` (confirmar o nome do pacote na O3) | Servidor | Snapshot de mailbox, pausa e parada idêntico antes e depois |
| Corpo grande | Node | `node -e "process.stdout.write(JSON.stringify({hook_event_name:'PreToolUse',session_id:'s',agent_id:'a',tool_input:{content:'x'.repeat(65*1024*1024)}}))" > big.json` e `curl.exe ... --data-binary @big.json` | Servidor | `413` com 65 MiB; com 10 MiB, `200` e a decisão correta |
| Slowloris | Node (script `tests/perf/hooks/slowloris.mjs`, confirmar caminho) | Abre o socket e envia 1 byte de header por segundo | Servidor | Socket fechado em ≤ 2,5 s; hook legítimo em paralelo com p95 ≤ 20 ms |
| Conexões | Node | 600 sockets ociosos + bench do hook | Servidor | Hook legítimo com p95 ≤ 20 ms |
| App parado | Bench | `pnpm --filter <pacote de perf> bench -- control-closed` (confirmar na O3) | Sem servidor, com e sem guardião | Sem guardião: registrar o p95 (meta ≤ 10 ms); com guardião: p95 ≤ 5 ms |
| Respostas | fast-check | `pnpm --filter <pacote do desktop> test -- response-builder.property` | Montador de resposta | 10.000 casos, 0 chaves proibidas |
| Segredos no log | ripgrep | `rg -F -c "sk-ant-api03-FAKE-NAO-REAL-0000" "$env:APPDATA\Escritorio" "$env:LOCALAPPDATA\Escritorio"` depois da suíte | Logs e dados | 0 |
| Queda com pausa | E2E de falha | `taskkill /F /PID <pid-do-app>` com o agente pausado numa sessão `claude -p --settings <sandbox>` | Sessão sandbox | Retomada em ≤ 5 s, 10/10 |

### Casca Electron

| Tema | Ferramenta / teste | Comando exato | Alvo | Critério de aprovação |
|---|---|---|---|---|
| Fuses | @electron/fuses | `npx @electron/fuses read --app "release\win-unpacked\<App>.exe"` [R3] (confirmar a sintaxe no Windows na O3) | Executável empacotado | Os 9 fuses batem com a tabela do §4.12 |
| RunAsNode | PowerShell | `$env:ELECTRON_RUN_AS_NODE=1; & "release\win-unpacked\<App>.exe" -e "console.log(12345)"` | Executável | Nenhuma saída `12345` |
| ASAR (conteúdo) | @electron/asar + rg | `npx @electron/asar extract "release\win-unpacked\resources\app.asar" "$env:TEMP\asar-check"` e `rg -n "localhost:3417\|127\.0\.0\.1:3417\|sourceMappingURL" "$env:TEMP\asar-check"`; `Get-ChildItem "$env:TEMP\asar-check" -Recurse -Include *.map,.env*,*.db` | ASAR | 0 ocorrências e 0 arquivos |
| ASAR (integridade) | PowerShell | Copiar `win-unpacked`, alterar 1 byte de `resources\app.asar` (`[IO.File]::OpenWrite` + `WriteByte`) e executar | Cópia | O app encerra em ≤ 5 s sem janela |
| CSP efetiva | Playwright for Electron | `pnpm --filter <pacote e2e> exec playwright test tests/e2e/security/csp.spec.ts` (confirmar caminho) | App empacotado | `eval`/`new Function` → `EvalError`; imagem remota → `securitypolicyviolation`; 0 violações nas telas normais; header CSP igual ao esperado por página |
| Navegação e janelas | Playwright for Electron | `tests/e2e/security/navigation.spec.ts` | App empacotado | URL continua `app://escritorio/...`; 0 janelas novas |
| Permissões | Playwright for Electron | `tests/e2e/security/permissions.spec.ts` | App empacotado | 5/5 negadas |
| Traversal `app://` | Unit + E2E | Corpus: `..%2f`, `%2e%2e/`, `%252e%252e/`, `..%5c`, `..\\`, `/C:/Windows/win.ini`, `/C:%5cWindows`, `//srv/share/x`, `/%5c%5csrv%5cshare`, `/index.html::$DATA`, `/index.html.`, `/index.html%20`, `/CON`, `/nul.txt`, `/AUX.js`, `/%00`, `/a%0d%0ab`, `/.%2e/`, `/./../`, `/%c0%ae%c0%ae/`, `/..;/`, junction dentro de `out/` apontando para fora, symlink, `/.csp-manifest.json` (se fora da allowlist), `/index.exe`, `/x.svg?y`, `/` com `initiatorOrigin` externo, `POST /`, `/?a=1` | Handler | 100 % `400`/`404` (exceto os válidos) e 0 leituras fora de `root` |
| DevTools e depuração | PowerShell | `& "<App>.exe" --remote-debugging-port=9229; Start-Sleep 3; Get-NetTCPConnection -LocalPort 9229 -ErrorAction SilentlyContinue` | App instalado | Processo encerrado com código 1; nada na 9229 |
| 2ª instância | PowerShell | Abrir `<App>.exe` e depois `<App>.exe --open=../../x --approve` | App instalado | 1 processo principal; 0 ações na trilha |
| Egress | PowerShell | `Get-NetTCPConnection -OwningProcess (Get-Process <App>).Id \| Where-Object RemoteAddress -notin '127.0.0.1','::1','0.0.0.0','::'` durante a suíte E2E | App instalado | Vazio, excluindo o `utilityProcess` do SDK, que fala com a API do Claude |
| Estática Electron | Electronegativity | `npx @doyensec/electronegativity@1.10.3 -i apps/desktop -o docs/seguranca/evidencias/<data>/seguranca-infra-supplychain/electronegativity.csv` (confirmar flags e suporte a TS na O3; se não houver, rodar sobre o bundle compilado do main e do preload) | Código do main e do preload | 0 achados ALTA não justificados |
| Estática Electron | Semgrep | `semgrep scan --config .semgrep/electron.yml --sarif -o <evidencias>/semgrep-electron.sarif apps/desktop apps/web packages` (regras do lead-seguranca: `nodeIntegration: true`, `contextIsolation: false`, `sandbox: false`, `webSecurity: false`, `webviewTag: true`, `bypassCSP`, `shell.openPath(`, `openExternal(` fora do validador, `exposeInMainWorld(` com `ipcRenderer`, `postMessage(` com transfer, `.listen(` sem `'127.0.0.1'`, `eval(`/`new Function(`, `'unsafe-eval'` na CSP de produção, `crashReporter.start` sem `uploadToServer:false`, `setAsDefaultProtocolClient`) | Código | 0 achados |

### Instalador do app

| Tema | Ferramenta / teste | Comando exato | Alvo | Critério de aprovação |
|---|---|---|---|---|
| Hash publicado | PowerShell | `(Get-FileHash "release\<instalador>.exe" -Algorithm SHA256).Hash` comparado com `release\SHA256SUMS.txt` e com o runbook | Instalador | Iguais |
| Sem elevação | Instalação manual | Instalar numa conta padrão (não admin) | Instalador | 0 prompts de UAC; pasta dentro do perfil |
| ACL | icacls | `icacls "$env:LOCALAPPDATA\Programs\<app>"` e `icacls "<caminho do executor do hook>"` | Pasta instalada | Sem `(M)`, `(W)` ou `(F)` para `Users`, `Authenticated Users` ou `Everyone` |
| Registro e PATH | reg + PowerShell | `reg export HKCU\Software\Classes antes.reg` / `depois.reg` e diff; `[Environment]::GetEnvironmentVariable('Path','User')` antes e depois | Sistema | Diff vazio (exceto Uninstall e, se aprovado, HKCU Run do guardião) |
| DLL hijack | Process Monitor | Filtros `Path ends with .dll` + `Result is NAME NOT FOUND` durante a instalação e a 1ª abertura (confirmar a ferramenta na O3) | Instalador e app | Nenhuma DLL procurada na pasta do instalador nem no `cwd` antes do `System32` |
| Desinstalação | E2E | Instalar → hooks num `settings.json` de teste → desinstalar | `settings.json` de teste | 0 entradas nossas; backup presente; os outros hooks byte a byte iguais |
| Integridade do processo | Process Explorer (confirmar na O3) | Coluna Integrity do `<App>.exe` depois do `runAfterFinish` | Processo | `Medium` |

### Supply chain

| Tema | Ferramenta / teste | Comando exato | Alvo | Critério de aprovação |
|---|---|---|---|---|
| Lockfile | pnpm | `pnpm install --frozen-lockfile` | Raiz | Passa; com o `package.json` alterado sem o lockfile, falha |
| Configuração do pnpm | Script | `pnpm run verify:supply-chain` (nome a definir pelo lead-infra) | `pnpm-workspace.yaml` e `package.json`s | Todos os valores do SR-145 e do SR-146 |
| Auditoria | pnpm | `pnpm audit --prod --json > <evidencias>/pnpm-audit-prod.json` (confirmar as flags no pnpm 12 na O3) e depois sem `--prod`, com prioridade menor | Dependências | 0 ALTA/CRITICA `EXPLORAVEL` |
| Auditoria | OSV-Scanner | `osv-scanner scan source -r . --format json --output <evidencias>/osv.json` (confirmar `--help` da versão instalada; nas antigas, `osv-scanner --lockfile pnpm-lock.yaml`) | Lockfile (`lockfileVersion 9.0`) | Igual; cada exceção justificada no `osv-scanner.toml` |
| SBOM | Syft | `syft dir:. -o cyclonedx-json=<evidencias>/sbom.cdx.json` e `syft dir:$env:TEMP\asar-check -o cyclonedx-json=<evidencias>/sbom-app.cdx.json` | Repositório e ASAR extraído | Arquivos válidos, com `electron` e `next` |
| Risco de pacote | Skill `supply-chain-risk-auditor` | Rodar sobre as dependências diretas do lockfile | Dependências diretas | Achados triados (abandonado, typosquat, troca de mantenedor, scripts) |
| Versão do Electron | npm | `npm view electron dist-tags --json` comparado com `apps/desktop/package.json` | Build | Major entre as 3 suportadas e último patch |
| Executor do hook | Integração | Canário `node.exe` na pasta da sessão sandbox + `claude -p --settings <sandbox>` | Hook de observação | Marcador não criado; evento no spool |
| Processos filhos | Integração | Canários `claude.exe` e `node.exe` no projeto de uma sessão hospedada | Host do SDK | Marcadores não criados |
| Dev bind | PowerShell | `pnpm dev` + `Get-NetTCPConnection -LocalPort 3417 -State Listen` | Dev | Só `127.0.0.1` |
| Skills de dependências | PowerShell | `Get-ChildItem .claude\skills -ErrorAction SilentlyContinue` depois de `pnpm install` | Repositório | Nenhuma skill vinda de `node_modules` |

## 2. Mascaramento

Pré-condição: O1-BE-02 e O2-BE-03 entregues, com os comandos exatos de cada teste registrados nos relatórios do backend e do QA. Os comandos abaixo usam nomes indicativos, e o gate usa os registrados.

| # | Verificação | Comando ou teste (indicativo) | Critério de aprovação |
|---|---|---|---|
| G-RX-01 | Corpus íntegro | `node docs/seguranca/evidencias/2026-10-27/seguranca-codigo/validar-corpus.mjs` | Código de saída 0; ≥ 40 positivos e ≥ 20 negativos; cobertura obrigatória 100 %. |
| G-RX-02 | Métricas do `redact` no corpus + regressão (SR-068) | `pnpm --filter <pacote core> test -- redact` | Recall por trecho ≥ 99 %; FP ≤ 3 % e 0 em identificadores; preservação ≥ 95 %; idempotência 100 %; JSON válido 100 %. A saída não contém valores. |
| G-RX-03 | Property, fuzz e ReDoS (SR-069, SR-070, SR-071) | `pnpm --filter <pacote core> test -- redact.property`, `pnpm test:fuzz`, teste de ReDoS | 0 vazamentos em ≥ 10 000 execuções por tipo; 0 exceções em ≥ 200 000 entradas; 0 regex inseguras; cada regra ≤ 50 ms no adversarial. |
| G-RX-04 | **Varredura de uma execução de teste** (SR-162) | E2E Playwright for Electron com o corpus injetado pelo script de hook real, SDK mockado, transcript e `status.md` fixtures. Depois, o script de varredura procura cada trecho de `mascarar` (UTF-8, UTF-16LE e JSON-escapado) no spool, em `escritorio.db`/`-wal`/`-shm`, nos payloads descomprimidos via repositório, nos logs, nas notificações capturadas, no IPC capturado e no DOM. | 0 ocorrências em todos os locais. O relatório traz a contagem por local, sem valores. |
| G-RX-05 | Falha fechada (SR-061, SR-163) | E2E com a flag de falha injetada e a mesma varredura de G-RX-04 | 0 ocorrências; o contador de falhas é igual ao número de eventos injetados. |
| G-RX-06 | Reprocessamento e restos no SQLite (SR-131, SR-125) | Teste de integração de `packages/db` | 0 ocorrências nos bytes de `.db`/`-wal`/`-shm` e nos payloads descomprimidos depois do reprocessamento e de "apagar projeto". |
| G-RX-07 | Nenhum caminho fora do `redact` (SR-051, SR-052, SR-066, SR-129) | `tsc` dos testes de tipos; teste canário por fonte (9 fontes); `rg -n "webContents\.send\|ipcMain\.handle\|new Notification\|console\.\|logger\." apps/desktop/src` com cada ocorrência justificada no relatório do gate | Testes de tipos compilam; canário com 0 ocorrências nas 9 fontes; toda ocorrência do `rg` recebe dado de tipo `Redacted*` ou não carrega conteúdo de sessão. |
| G-RX-08 | Servidor de controle, logs, erros e notificações (SR-033, SR-102, SR-103) | Testes de integração e unit correspondentes | 0 ocorrências em resposta, log, erro serializado e argumentos de notificação. |
| G-RX-09 | Segredos conhecidos (SR-065) | Integração com chave sintética e token aleatório | 0 ocorrências da chave e do token no banco, no IPC e no log. |
| G-RX-10 | Desempenho e isolamento (SR-062, SR-047, SR-005) | Bench do core, bench `tests/perf/hooks` e integração com regra lenta | Números de SR-062 dentro do limite; overhead do hook ≤ 15 ms p95; servidor de controle p95 ≤ 20 ms com regra lenta injetada. |
| G-RX-11 | gitleaks com allowlist do corpus | Conferir o subcomando na versão instalada (`gitleaks --help`). Rodar `gitleaks git --redact --config .gitleaks.toml --report-format sarif --report-path docs/seguranca/evidencias/<data>/gitleaks-git.sarif` (histórico) e `gitleaks dir . --redact --config .gitleaks.toml --report-format sarif --report-path …/gitleaks-dir.sarif` (árvore). | 0 achados fora da allowlist. A allowlist é **por caminho** (`docs/seguranca/corpus-segredos.md` e, se acusado, `docs/seguranca/evidencias/2026-10-27/seguranca-codigo/`), com comentário apontando para a seção 5 do corpus; sem regra desligada e sem regex de valor. |
| G-RX-12 | A allowlist não é larga demais e o corpus é realista | (a) Copiar um positivo do corpus para um arquivo temporário fora do caminho permitido (no diretório de evidência temporário do gate, apagado em seguida) e rodar `gitleaks dir <tmp> --redact --config .gitleaks.toml`. (b) Rodar `gitleaks dir docs/seguranca/corpus-segredos.md --redact` **sem** a allowlist. | (a) O gitleaks acusa. (b) O gitleaks acusa vários formatos do corpus, prova de que os valores sintéticos têm formato realista. |
| G-RX-13 | Build (SR-138, SR-088) | Inspeção do app empacotado | `REDACT_VERSION` igual no hook e no main; `crashReporter.start` e `submitURL` ausentes. |

Bloqueia o gate: qualquer item acima reprovado, ou qualquer T-RX CRITICA/ALTA sem o teste correspondente verde.

## 3. Núcleo (hooks, ingestor, banco, IPC, renderer, SDK, chave, instalador de hooks)

Os testes do núcleo estão na tabela da §7.4 do threat model, por tema e com os requisitos de cada um. As verificações de QA que fecham esses temas são os requisitos da área qa (§5.5): XSS E2E, falhas dos hooks, egress de rede, Claude Code real em sandbox, red team da PI-02, não vazamento da chave e canários de ponta a ponta.
