# Variáveis de ambiente — Escritório

Dono: lead-infra · Atualizado nas tarefas O0-IN-01.1 e O0-IN-01.2 · Espelho 1:1: `.env.example` na raiz.

## Convenção

1. **Prefixo `ESCRITORIO_`** em toda variável do produto (ex.: `ESCRITORIO_LOG_LEVEL`). Variáveis de ferramentas de terceiros
   (Next.js, Turborepo) mantêm o nome oficial.
2. **Validada no boot com zod.** O processo que lê a variável (main do Electron, host de sessões, script de hook) valida tudo
   num schema único na inicialização e falha cedo com mensagem clara. Nenhum `process.env.X` espalhado pelo código.
3. **Documentada aqui e no `.env.example`**, na mesma ordem, com valor fictício. Cada área **acrescenta** as suas linhas e nunca
   remove as de outra área (PROTOCOLO §12).
4. **Sem segredos em arquivo versionado.** O app é local: a chave da API do Claude (quando o usuário usar) fica no `safeStorage`
   do Electron (ADR-004), não em variável de ambiente nem em `.env`.
5. **Turborepo em modo estrito**: só variáveis declaradas chegam às tarefas. `turbo.json` já declara `ESCRITORIO_*` em
   `globalEnv` (entram no hash do cache) e `NEXT_TELEMETRY_DISABLED` em `globalPassThroughEnv` (passam sem afetar o cache).
   Variável nova fora desses padrões precisa ser declarada no `turbo.json`, senão a tarefa não a enxerga.
6. **Variáveis `NEXT_PUBLIC_*` são proibidas para dados sensíveis**: são embutidas no JavaScript do export estático.

## Catálogo

| Nome | App | Obrigatória | Exemplo fictício | Origem | Descrição |
|---|---|---|---|---|---|
| `NEXT_TELEMETRY_DISABLED` | apps/web (ferramenta) | Não | `1` | Ambiente do shell/usuário | Desativa a telemetria anônima do Next.js nesta máquina sem gravar config global. |
| `TURBO_TELEMETRY_DISABLED` | raiz (ferramenta) | Não | `1` | Ambiente do shell/usuário | Desativa a telemetria anônima do Turborepo. Alternativa ao `turbo telemetry disable`, que grava config global (não use). |
| `ESCRITORIO_RENDERER_URL` | apps/desktop (main) | Não | `http://127.0.0.1:3417` | Posta pelo `apps/desktop/scripts/dev.ts` (tarefa `dev`); opcionalmente no shell | URL do renderer em desenvolvimento (`next dev`). **Ausente ou vazia = modo produção** (`app://escritorio/`, export estático). Validada no boot com zod (`apps/desktop/src/main/env.ts`): só `http://127.0.0.1:<porta>` ou `http://localhost:<porta>`, com porta explícita e sem caminho, query, fragmento ou credenciais. Valor inválido encerra o app com código 1. **Ignorada quando `app.isPackaged`** (aviso no log). O `start` e o smoke de produção removem a variável do ambiente do Electron. |

A primeira variável `ESCRITORIO_*` é a `ESCRITORIO_RENDERER_URL` (O0-IN-01.2). As próximas chegam com o runtime do `apps/desktop`
(lead-backend) e com o banco (lead-dados), no mesmo schema zod de `apps/desktop/src/main/env.ts`.

## Constantes de desenvolvimento (não são variáveis)

| Constante | Valor | Onde está | Quem depende |
|---|---|---|---|
| Porta do `next dev` | `3417` | `apps/web/package.json` → `next dev --hostname 127.0.0.1 --port 3417` | `apps/desktop` em dev carrega `http://127.0.0.1:3417` (padrão do `apps/desktop/scripts/dev.ts`; `localhost` pode resolver para `::1` no Windows) |
| Origem do renderer em produção | `app://escritorio` | `apps/desktop/src/main/app-protocol.ts` | Chave do armazenamento do renderer (localStorage, IndexedDB): não mude |
| userData do Electron | `%APPDATA%\Escritorio` (produção) e `%APPDATA%\Escritorio-dev` (dev) | `apps/desktop/src/main/paths.ts` | Perfil do Electron/Chromium (localStorage etc.). O banco não fica aqui: ADR-009 (REC-15) o põe em `%LOCALAPPDATA%\Escritorio\` (lead-dados). O dev nunca toca os dados reais nem disputa o lock de instância única com o app instalado |
| Interface do `next dev` | `127.0.0.1` | idem | Evita expor o servidor de dev na rede local (o padrão do Next é `0.0.0.0`) |

A porta é fixa de propósito: o Electron precisa saber onde o renderer está. Se ela estiver ocupada, veja o runbook (`docs/infra/runbook.md`).

## Como as variáveis chegam aos processos

- **Ferramentas (`NEXT_TELEMETRY_DISABLED`, `TURBO_TELEMETRY_DISABLED`)**: ambiente do shell ou variável de usuário do Windows.
  Nenhum arquivo `.env` é carregado automaticamente na raiz.
- **Produto (`ESCRITORIO_*`)**: lidas do ambiente do processo principal do Electron e validadas uma vez no boot
  (`resolveRendererTarget` em `apps/desktop/src/main/env.ts`). Nenhum arquivo `.env` é carregado. A `ESCRITORIO_RENDERER_URL`
  é posta pelo `scripts/dev.ts` no ambiente do Electron que ele abre; o turbo também repassa `ESCRITORIO_*` às tarefas
  (`globalEnv`). Se outra área precisar de carga por arquivo (ex.: `%LOCALAPPDATA%\Escritorio`), registra o mecanismo aqui.
