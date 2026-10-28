# Tarefa O4-IN-02: Empacotamento e instalador do Windows (adiantada)
Para: lead-infra | De: techlead | Onda: 4 | Tipo: IMPLEMENTACAO | Modelo: Opus, esforço alto

## Contexto
O Abajur (nome de código Escritório) está nos gates O3, no ciclo 2 de correções do backend e do frontend.

Para ganhar tempo, o instalador começa agora, em paralelo. O build final de `out/` e `dist/` só acontece no fim, quando o techlead liberar. Até lá, trabalhe com builds próprios numa pasta separada (`release/`), sem sobrescrever o `out/` e o `dist/` que os outros estão testando.

Raiz: `C:\Users\igord\Desktop\AGENTES\escritorio`.

Leia antes:
- `docs/techlead/PLANO.md`, item O4-IN-02;
- os relatórios O0-IN-01, O2-IN-04, O2-IN-05 e O3-CORR-1/2 da infra;
- `docs/infra/runbook.md`, §12 (asar, asarUnpack e extraResources) e §13;
- os pedidos O2-IN-05, O2-BE-03a (asarUnpack do SDK e do claude.exe) e O1-BE-02d (manifesto no mesmo job do build);
- `docs/techlead/status.md`, decisões: **instalação por usuário, não em Program Files**;
- `docs/techlead/tarefas/_regras-paralelo.md` (`verify:build`, `electron:lock`, janela oculta, folga de CPU).

## Entregáveis
1. **electron-builder com alvo NSIS por usuário.** Ícone `packages/brand-assets/app-icon/app.ico`. Nome do produto "Abajur". AppUserModelID `app.escritorio.desktop`. Sem assinatura (premissa do usuário).
2. **Conteúdo do pacote:**
   - asar com integridade (ASAR integrity);
   - renderer dentro do asar (SEC-030);
   - asarUnpack de `**/*.node` (better-sqlite3), do SDK e do claude.exe que ele resolve;
   - migrations;
   - exes dos hooks e manifesto em `resources/hooks`, gerados no mesmo job do build (`build:native` → `make-manifest` → `stage:hooks`, que recusa versão de redact divergente).
3. **Electron fuses (SR-134):**
   - RunAsNode off;
   - EnableNodeOptionsEnvironmentVariable off;
   - EnableNodeCliInspectArguments off;
   - OnlyLoadAppFromAsar on;
   - EnableEmbeddedAsarIntegrityValidation on;
   - CookieEncryption on.
   - A prova é uma checagem que lê os fuses do binário gerado.
4. **Build de teste separado (GT-18):** o QA precisa rodar E2E com `--remote-debugging-port`. Isso não pode existir no build de produção.
5. **Desinstalação:**
   - remove os hooks do `settings.json` do usuário, pelo modo `--escritorio-uninstall-hooks`, com backup;
   - pergunta antes de apagar os dados (`%LOCALAPPDATA%\Escritorio`, incluindo `escritorio.db.bak-v*`);
   - nunca apaga dados sem confirmação.
6. **Smoke do instalado:** instalar numa pasta temporária por usuário, de forma silenciosa, abrir com a janela oculta e o userData isolado, verificar e desinstalar. Nunca toque o `~/.claude` real nem instale hooks reais. Use `CLAUDE_CONFIG_DIR` e `ESCRITORIO_CLAUDE_SETTINGS_PATH` isolados.
7. **Licença do SDK:** registre em `docs/infra/dependencias.md` e nos créditos do app.
8. **Docs:** runbook com "como gerar o instalador", tamanho do pacote e o checklist de release.

## Critérios de aceite
- [ ] O `.exe` do instalador é gerado, e o smoke do instalado passa: instalar, abrir, ver o controle up e o ingestor live, desinstalar.
- [ ] A checagem de fuses passa no binário.
- [ ] A integridade do asar está ligada, e um asar adulterado não abre (teste).
- [ ] O hook embutido tem o `REDACT_VERSION` igual ao do core.
- [ ] O `verify:supply-chain` está verde.

## Escopo de arquivos
- **Pode:** `apps/desktop/electron-builder*`, `apps/desktop/scripts/**`, `apps/desktop/build/**`, `apps/desktop/release/**` (ignorado no git), os arquivos de infra de `apps/desktop/src/main` (window, security, csp*, protocol*, navigation*, debug-switches, build-mode) se os fuses exigirem, a raiz e `docs/infra/**`.
- **Não pode:** `apps/web/**`, `packages/**` e as áreas do backend no main.

## Orientação
- Subagentes em primeiro plano.
- Não devolva com subagente rodando.

## Entrega
Escreva o relatório em `docs/techlead/relatorios/O4-IN-02-lead-infra.md`, com resumo de até 40 linhas.
