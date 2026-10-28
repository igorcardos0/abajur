# O2-BE-03b — regras comuns às três frentes (lead-backend #4)

Vale para O2-BE-03b.1 (backend-api), .2 (backend-dados-cache) e .3 (backend-async-integracoes). Leia junto com o seu briefing.

## Produto e arquitetura em 6 linhas
- Abajur (código "Escritório"): app Electron 45 (Node 24) que observa e controla agentes do Claude Code. Raiz: `C:\Users\igord\Desktop\AGENTES\escritorio`.
- Cada chamada de ferramenta de um agente roda o hook síncrono `escritorio-hook-ctl.exe ctl` (Rust, pronto, **só leitura**: `packages/hooks/native/crates/escritorio-hook-ctl/`). Ele abre o named pipe `\\.\pipe\escritorio-ctl-<SID>`, autentica o servidor (dono do pipe, imagem do processo na allowlist, SID do token, HMAC mútuo) e manda um JSON pequeno.
- Nós construímos o **servidor** do lado do app, num `utilityProcess` dedicado: responde `none`, `message` (entregue ao agente como `additionalContext`) ou `deny` (parada). Pausa = segurar a resposta.
- Protocolo binário e prazos: `docs/contratos/controle-pipe.md` (leia §3 a §8 inteiros). Ajustes: `docs/techlead/pedidos/O1-BE-02b.md` §1 (`max_wait` 570 000 ms, tetos em unidades UTF-16).
- Referência de comportamento (não é produção, não copie a estrutura): `packages/hooks/test-server/ctl-test-server.mjs`. Testes do cliente: `packages/hooks/native/crates/escritorio-hook-ctl/tests/ctl.rs` (mostra os argumentos de teste do exe).
- Requisitos de segurança: `docs/seguranca/threat-model.md` SR-031 a SR-040 (escritos para http; onde falam de http/token, leia "pipe/HMAC"). ADR-009 em `docs/techlead/adr/` prevalece.

## Interfaces entre as frentes
`apps/desktop/src/main/control/shared/ports.ts` (do lead, **não edite**): constantes, `ControlRequest`, `ControlResponse`, `PendingCall`, `AgentTarget`, `targetKey`, `ControlLogRecord`, `ControlLogSink`. As assinaturas que cada frente exporta estão no briefing de cada uma e são **contrato**: mantenha-as exatamente (pode acrescentar opções opcionais). As três frentes rodam ao mesmo tempo; se precisar de algo de outra frente que ainda não existe, programe contra a assinatura do briefing.

Mapa de pastas em `apps/desktop/src/main/control/`:
| Pasta | Dono |
|---|---|
| `shared/` | lead (só leitura) |
| `protocol/`, `server/`, `testing/` | .1 backend-api |
| `domain/`, `store/`, `key/` | .2 backend-dados-cache |
| `service/`, `host/`, `api/`, `integration/`, `index.ts` | .3 backend-async-integracoes |

## Regras de execução (obrigatórias)
- **O usuário está jogando neste PC** (`docs/techlead/tarefas/_regras-paralelo.md` §4.1):
  - todo processo filho (`spawn`, `execFile`, `fork`) com `windowsHide: true`; nada de janela visível;
  - **não abra o Electron** nem janelas; nada de `start <url>`;
  - `cargo build -j 4`; Vitest com `--maxWorkers=4`.
- **Não rode** `pnpm install`/`add`/`remove`: as dependências já estão instaladas (`zod` 4, `fast-check` 4, `@escritorio/contracts`, `vitest` 5, `@types/node` 24). Se faltar alguma, pare e diga no relatório.
- Escopo: só a(s) sua(s) pasta(s). Nada em `packages/**`, `apps/web/**`, `apps/desktop/src/session-host/**`, `window.ts`, `security.ts`, `csp*`, `protocol*`, `navigation*`, `~/.claude/**`. Sem commit, sem push.
- Rode o seu trabalho filtrado: `pnpm --filter @escritorio/desktop exec vitest run src/main/control/<sua pasta> --maxWorkers=4`, `pnpm --filter @escritorio/desktop exec tsc --noEmit`, `pnpm --filter @escritorio/desktop exec eslint src/main/control/<sua pasta> --max-warnings 0`. Erro de tipo/lint em arquivo de outra frente não é seu: registre e siga.
- TypeScript: só sintaxe apagável (`erasableSyntaxOnly`: sem `enum`, sem `namespace`, sem parameter properties), imports relativos **com extensão `.ts`**, ESM. ESLint `strictTypeChecked` + `stylisticTypeChecked`; `no-console` só permite `warn`/`error`. Nomes de código em inglês, comentários curtos (podem ser em português ou inglês, como o resto do repo).
- Segurança: a chave (32 bytes), os HMACs, os nonces e o texto das mensagens **nunca** em log, em `Error.message` ou em resposta. Logs só pelo `ControlLogSink` com a allowlist de `ControlLogRecord`. Validação zod estrita em toda fronteira (pipe, `MessagePort`, arquivo de estado). Nada de deep-merge/`Object.assign` de objeto não confiável (SR-042).
- Executáveis do sistema sempre por caminho absoluto a partir de `process.env.SystemRoot` (`System32\icacls.exe`, `System32\whoami.exe`, `System32\WindowsPowerShell\v1.0\powershell.exe`), nunca pelo `PATH`.
- Testes com `windowsHide: true`, diretórios temporários próprios (`fs.mkdtemp` em `os.tmpdir()`), nomes de pipe únicos por teste (`\\.\pipe\escritorio-ctl-test-<aleatório>`), e limpeza no `afterEach`/`afterAll`. Nunca use `%LOCALAPPDATA%\Escritorio` real nos testes.
- Entrega: relatório completo em `docs/techlead/relatorios/O2-BE-03b.<n>-<sub>.md` e resumo no formato do PROTOCOLO §6 (subagente → lead) como resposta final.
