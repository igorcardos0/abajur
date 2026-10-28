# O2-BE-03c — parte comum a todas as frentes
De: lead-backend #6 | Tarefa-mãe: `docs/techlead/tarefas/O2-BE-03c-lead-backend.md` (leia inteira)

## 1. Produto e onde a tarefa se encaixa
O Abajur (nome de código Escritório) é um app Electron para Windows que mostra ao vivo o time de agentes do Claude Code
e permite controlá-lo. Raiz do repositório: `C:\Users\igord\Desktop\AGENTES\escritorio`. Plano: `docs/techlead/PLANO.md`
(O2-BE-03, RNF-02, RNF-03, RNF-11). A O2-BE-03c liga ao app real as peças prontas:

| Peça | Onde | Estado |
|---|---|---|
| Contratos (zod) | `packages/contracts` | pronto (v1.1); a frente .1 sobe para v1.2 |
| Normalizadores, `redact` TS, reducer, métricas puras | `packages/core` (`@escritorio/core`, `@escritorio/core/redact`) | pronto; o redact está sendo fechado pelo lead #2 (API estável: `REDACT_VERSION`, `redactText`, `redactEvent`, `redactNormalizedEvent`, `registerKnownSecret`) |
| Banco SQLite (better-sqlite3 + Drizzle, síncrono) | `packages/db` (`@escritorio/db`) | pronto: `openDatabase`, `migrate`, `ingestBatch`, repos, métricas, `reprocessRedaction`, `deleteProject`. Docs: `docs/dados/{modelo,ingestao,metricas,qualidade}.md` |
| Hooks nativos (Rust) e instalador TS | `packages/hooks` (`@escritorio/hooks`); exes em `packages/hooks/native/target/release/` | pronto |
| Servidor de controle (named pipe, utilityProcess) | `apps/desktop/src/main/control` | pronto; API pública em `control/index.ts` (`registerControl`, `getControlApi`, `resolveControlDataDir`) e `control/api/control-api.ts` |
| Host do Agent SDK | `apps/desktop/src/session-host` + `src/main/session-host-bridge.ts` | em andamento (lead #5); API pública em `session-host-bridge.ts` e `session-host/api.ts` |

As dependências `@escritorio/db`, `@escritorio/hooks` e `better-sqlite3` já foram adicionadas ao `apps/desktop/package.json`
pelo lead (com a trava do pnpm). **Não rode `pnpm install`/`add`.** Se precisar de outra dependência, pare e reporte.

## 2. Regras (valem para todos)
- Leia `docs/techlead/tarefas/_regras-paralelo.md` e siga à risca. Em resumo:
  - só os arquivos do seu escopo (§4 abaixo); erros de tipo/teste de outros pacotes não são seus;
  - **nunca** leia, escreva ou apague nada em `~/.claude/**` (nem `%USERPROFILE%\.claude`) nem no `%LOCALAPPDATA%\Escritorio` real. **Todo teste usa
    pastas temporárias** (`fs.mkdtemp(os.tmpdir())`) e as apaga no fim. Nenhum hook real é instalado;
  - todo processo filho com `windowsHide: true`; nada de janela visível; Electron só oculto (e de preferência nem abra);
  - Vitest com `--maxWorkers=4`; sem `pnpm verify` da raiz; sem commit, push ou branch.
- Segurança (threat model `docs/seguranca/threat-model.md` §5.1, SR-001 a SR-103): validação zod estrita em toda fronteira
  (IPC, MessagePort, arquivo, linha de spool, transcript); objetos novos sem `__proto__`/`constructor`/`prototype`
  (`packages/contracts/src/json.ts` já tem a cópia segura); logs e erros **só com códigos estáveis**, nunca conteúdo, caminho
  absoluto, `env`, chave ou token (SR-033, SR-102); erros para o renderer em RFC 9457 (`problem()` de `@escritorio/contracts`),
  sem stack.
- Código em TypeScript estrito, ESM, imports relativos com extensão `.ts` (padrão do repo); comentários em inglês, como no
  resto de `apps/desktop`; sem `any`, sem `catch` que engole erro sem contar/registrar o código.
- Testes junto do código (`*.test.ts`), com Vitest em ambiente `node`. O Electron é sempre injetado por interface (fakes nos
  testes); o único lugar que importa `electron` de verdade é o adaptador de produção de cada módulo.

## 3. Portas de integração (já escritas pelo lead; **não mude assinaturas**, só acrescente membros opcionais e avise)
| Arquivo | Implementa | Consome |
|---|---|---|
| `apps/desktop/src/main/ingest/ports.ts` | `IngestService`, `DataQueries` — frente .2 | IPC (.1), composição (.3) |
| `apps/desktop/src/main/transcripts/ports.ts` | `TranscriptReader`, `SessionDocuments` — frente .2 | IPC (.1), composição (.3) |
| `apps/desktop/src/main/secrets/ports.ts` | `ApiKeyStore` — frente .3 (rodada 2) | IPC (.1), host do SDK |
| `apps/desktop/src/main/hooks-config/ports.ts` | `HooksConfig` — frente .3 (rodada 2) | IPC (.1) |
| `apps/desktop/src/main/notifications/ports.ts` | `Notifier` — frente .3 (rodada 2) | IPC (.1), composição (.3) |

Se uma porta não servir, **não contorne**: escreva no relatório o que falta e por quê, e use o mais próximo possível.

## 4. Mapa de arquivos por frente (escopos disjuntos)
| Frente | Rodada | Sub | Pode criar/alterar |
|---|---|---|---|
| .1 Contratos v1.2, handlers IPC e preload | 1 | backend-api | `packages/contracts/**`, `docs/contratos/**`, `apps/desktop/src/main/ipc/**` (menos `ipc/runtime*.ts` e `ipc/e2e/**`), `apps/desktop/src/preload/**` |
| .2 Ingestor, consultas, transcripts e documentos da sessão | 1 | backend-dados-cache | `apps/desktop/src/main/ingest/**` (menos `ports.ts`), `apps/desktop/src/main/transcripts/**` (menos `ports.ts`) |
| .3 Chave da API, hooks, notificações, composição, E2E e medições | 2 | backend-async-integracoes | `apps/desktop/src/main/{secrets,hooks-config,notifications}/**`, `apps/desktop/src/main/ipc/runtime*.ts`, `apps/desktop/src/main/ipc/e2e/**`, registro em `apps/desktop/src/main/index.ts` |

Ninguém altera: `apps/desktop/src/main/control/**`, `apps/desktop/src/session-host/**`, `src/main/session-host-bridge.ts`,
`window.ts`, `security.ts`, `csp*`, `protocol*`, `navigation*`, `env.ts`, `paths.ts`, `tsdown.config.ts`, `package.json`,
`packages/{core,db,hooks}/**`, `apps/web/**`, `docs/techlead/**` (exceto o seu relatório). O que faltar fora do escopo vai
como pedido no relatório (o quê, por quê, proposta), e o lead consolida em `docs/techlead/pedidos/O2-BE-03c.md`.

## 5. Verificação (rode e cole a evidência no relatório)
```
pnpm --filter @escritorio/desktop typecheck
pnpm --filter @escritorio/desktop lint
pnpm --filter @escritorio/desktop exec vitest run <suas pastas> --maxWorkers=4
pnpm --filter @escritorio/contracts test        # frente .1
```
O host do SDK (lead #5) está em andamento: falhas em `src/session-host/**` não são suas; registre se aparecerem.

## 6. Relatório
Formato do PROTOCOLO §6 (subagente → lead), em `docs/techlead/relatorios/O2-BE-03c.<n>-<sub>.md`, com: o que foi feito,
arquivos, evidências (comandos e números), desvios, pedidos a outras áreas e pendências. Devolva ao lead um resumo curto.
