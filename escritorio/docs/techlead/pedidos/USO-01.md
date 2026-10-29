# Pedidos da USO-01 / USO-12 (pasta dos hooks fora do AppData)

Escrito pelo lead-backend em 2026-10-28. O techlead consolida; cada item diz o dono, o quê e por quê.
Acrescente, nunca sobrescreva.

Contexto: spool, chave do controle e diagnóstico dos hooks agora ficam em `%USERPROFILE%\.abajur\{spool,control,diag}`.
O banco e o resto dos dados continuam em `%LOCALAPPDATA%\Escritorio`. No arranque, o app regenera o
`resources\hooks\escritorio-hook.json` quando os hooks estão no `settings.json`. Detalhes em
`docs/techlead/relatorios/USO-01-lead-backend.md`.

## 1. lead-infra — instalador e runbook

- **Desinstalação com "apagar dados":** o `build/installer.nsh` apaga só `%LOCALAPPDATA%\Escritorio` e `%APPDATA%\Escritorio`.
  Tem de apagar também `%USERPROFILE%\.abajur`, onde ficam spool, `ctl.key`, `ctl.key.sealed` e `diag\`.
  - Ele não tem `*.db`.
  - Mesma confirmação de hoje; no `/S`, nunca apaga.
  - Mesma regra do sabor de teste: a raiz vem do `ESCRITORIO_TEST_UNINSTALL_DATA_ROOT`, dentro do `$TEMP`.
- **Smokes:** o `smoke.ts` e o `smoke-installed.ts` já passam um `USERPROFILE` temporário (`<raiz>\home`, feito nesta tarefa,
  mudança mínima nos seus scripts).
  - Falta pôr `%USERPROFILE%\.abajur` nos "lugares reais vigiados" (antes/depois sem mudança), como já é feito com `%LOCALAPPDATA%\Escritorio`.
  - Falta rodar os dois smokes para validar o isolamento: não rodei, porque estava proibido.
- **Atualização (USO-12):** o app já se repara sozinho.
  - No arranque, o `reconcile` reescreve o config e a entrada dele no manifesto.
  - Ele registra `{"event":"hooks_config_reconcile","outcome":"rewritten","previous":"missing"}` em `<dataDir>\logs\hooks.jsonl`.
  - O pedido O4-IN-02 §2 (config fora da pasta do app) deixa de ser necessário para o uso, e você decide se mantém como defesa.
  - Peço conferir no instalador real, como o QA sugeriu: instalar o Setup antigo, instalar os hooks, rodar o Setup novo por cima e abrir o app. Deve sair `hooks.jsonl` com `rewritten` e o hook voltar a gravar em `%USERPROFILE%\.abajur\spool`.
- **Runbook:**
  - §11.10 (onde ficam os dados): incluir `%USERPROFILE%\.abajur`.
  - §12.8 e §14.5: a ressalva de "Hooks sem configuração depois de atualizar" agora é resolvida pelo app no arranque.
  - Tabela de problemas: `[runtime] hooks:reconcile:<outcome>`.

## 2. lead-seguranca — revisão (SEC-016, SR-012, SR-167, SR-001)

Pontos para revisar, todos com evidência no relatório:

1. **DACL de `%USERPROFILE%\.abajur`:** é a mesma da pasta `Escritorio`.
   - DACL protegida, sem herança, (OI)(CI)F só para o usuário, SYSTEM e Administrators. Aplicada pelo guarda do SR-012 com o papel `hooks`, mais a do `spool`.
   - `control\` e `diag\` herdam da raiz protegida.
   - A `ctl.key` tem DACL só do usuário (`D:PAI(A;;FA;;;<SID>)`), o usuário como dono e o rótulo Medium NW+NR, lido de volta. É o mesmo caminho seguro de sempre (`writeKeyFile`).
2. **Reparse points:**
   - O app recusa junction ou symlink na raiz e nas 3 pastas (`ensureHooksDirs`, código `HOOKS_DIR_UNSAFE`). Isso vale no instalador, no `reconcile`, no controle (servidor `down`, `hooks_dir_unsafe`) e na ingestão (a raiz principal fica de fora).
   - Os ancestrais (o perfil) não são julgados.
   - A checagem SEC-016 do hook no spool não mudou: abaixo do `spool_dir`, nenhum link, e o caminho final é conferido.
   - O diagnóstico do hook aplica a mesma checagem à pasta `diag`.
3. **SR-001:** o binário de produção do hook passa a ler `USERPROFILE`, só para a pasta de reserva do diagnóstico, só sem config válido ou como primeira pasta do diagnóstico. Nenhum valor de variável vai para arquivo. O binário `test-args` nunca a lê.
4. **Diagnóstico** (`<hooksDir>\diag\<hook>.jsonl`):
   - Só `ts`, `hook`, `code` (um token fixo do código) e `version`.
   - Teto de 256 KiB com uma rotação.
   - O app lê com parse estrito e nunca mostra o código cru.
5. **Importação do LocalCache dos pacotes MSIX:**
   - O conteúdo é tão pouco confiável quanto o spool e passa pelo mesmo pipeline e pelas mesmas validações.
   - Só leitura: nunca renomeia, apaga nem remove pasta ali.
   - Uma junction em qualquer componente do caminho faz o pacote ser ignorado.
6. **Migração da chave:**
   - Os arquivos antigos (`%LOCALAPPDATA%\Escritorio\ctl.key` e `.sealed`) **ficam** onde estão, porque voltar de versão continua funcionando.
   - A cópia velha que o pacote do Claude Desktop guarda em `LocalCache\Local\Escritorio\ctl.key` deixa de ser lida, porque `key_file` agora aponta para o perfil.
   - A segurança decide se o app deve apagar a cópia antiga do AppData real depois da migração.
7. **Reconcile sem confirmação:**
   - O app reescreve, sem perguntar, só o `escritorio-hook.json` (o arquivo de configuração por máquina dele), e só quando os hooks já estão no `settings.json`.
   - Antes, os binários são conferidos contra o manifesto.
   - Não toca no `settings.json` e não cria backup.
   - A lista de imagens do servidor diferente continua sendo ação do usuário: a tela mostra "desatualizado".

## 3. lead-qa — reverificação (os 4 pontos do techlead e o resto)

- A `ctl.key` está em `%USERPROFILE%\.abajur\control\`, e o `key_file` do config aponta para lá. A cópia velha do LocalCache do Claude Desktop não é mais lida.
- O config regenerado (USO-12) aponta `spool_dir` e `key_file` para `.abajur`. O `getHooksStatus` diz `outdated` quando o config aponta para o AppData antigo, mesmo com o manifesto íntegro.
- A importação do LocalCache aceita arquivos de 0 byte e nunca altera nada lá (teste em `apps/desktop/src/main/ingest/roots.test.ts`).
- DACL: item 2.1 acima.
- Tela de Hooks: com falha gravada pelo hook, um aviso vermelho por hook. Mostra "Os hooks não estão gravando os eventos das sessões." ou "O controle das sessões externas…", o motivo, "Desde … · N falhas · última …".
- A sandbox do E2E já isola o `USERPROFILE`, então o `.abajur` fica no `<sandbox>\home`. Os specs que escrevem linhas em `<LOCALAPPDATA>\Escritorio\spool` continuam valendo, porque o spool antigo continua sendo lido.

## 4. lead-frontend e lead-design — textos

- `apps/web/src/lib/i18n/texts.hooks.ts` (novo, dono provisório lead-backend, USO-01) e o banner de falhas em
  `apps/web/src/components/settings/hooks-section.tsx` foram feitos pela frente backend.
- O frontend pode ajustar o visual. O design pode levar os textos para o `docs/design/ux/microcopy.md`; nesse caso, apague a chave do `texts.hooks.ts`, porque o teste de duplicata falha.
