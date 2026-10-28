# Cenários de `settings.json` do instalador de hooks

Os 15 cenários de SR-015 / HI-03 usados em `src/scenarios.test.ts`. Os arquivos `.json` desta pasta guardam o
**conteúdo** dos cenários em JSON formatado pelo Prettier. Os traços de **bytes** que o Git (`* text=auto eol=lf`) ou o
Prettier normalizariam (CRLF, BOM, tabulação, ausência de quebra final, UTF-8 inválido, JSON inválido) são aplicados em
`src/test-utils/scenarios.ts` na hora de montar os bytes, num diretório temporário (`os.tmpdir()`). Nenhum teste toca
`~/.claude`, `CLAUDE_CONFIG_DIR` real nem `%LOCALAPPDATA%\Escritorio`.

## Aceitos (instalar, conferir, desinstalar)

| #   | Cenário                                                                                                                                                 | Origem                                                            | Depois de desinstalar             |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- | --------------------------------- |
| 1   | Arquivo inexistente (a pasta existe, o arquivo não)                                                                                                     | gerado no teste (`bytes: null`)                                   | `{}`                              |
| 2   | Vazio (0 bytes) e só espaços/quebras                                                                                                                    | gerado no teste                                                   | `{}`                              |
| 3   | `{}`                                                                                                                                                    | `03-objeto-vazio.json`                                            | bytes idênticos ao original       |
| 4   | Sem `hooks`; com `permissions`, `env` (`ANTHROPIC_API_KEY` sintética), `model`, chaves futuras, número grande e escapes                                 | `04-sem-hooks.json`                                               | bytes idênticos                   |
| 5   | Hooks de terceiros (shell form, exec form, `http`, com `if`, `matcher` variados), **CRLF + 4 espaços**                                                  | `05-hooks-de-terceiros.json` + layout CRLF/4 espaços no teste     | bytes idênticos                   |
| 6   | Hooks do usuário parecidos com os nossos (mesmo exe sem marcador; marcador com outro exe; `http` na URL de controle sem nosso header)                   | `06-hook-parecido.json`                                           | bytes idênticos (nada é removido) |
| 7   | Versão antiga do Escritório: `http` com `X-Escritorio-Hook`, `command` com `--escritorio-hook=v0` (exec e shell form), `allowedHttpHookUrls` do usuário | `07-versao-antiga.json`                                           | original sem as nossas entradas   |
| 8   | Já instalado (idempotência), para a pasta fictícia `C:\Escritorio Fixture\resources\hooks`                                                              | `08-ja-instalado.json` (gerado a partir do 05 pelo próprio merge) | original sem as nossas entradas   |
| 9   | **BOM + tabulação + sem quebra final**                                                                                                                  | `05-hooks-de-terceiros.json` + layout BOM/tab no teste            | bytes idênticos                   |
| 10  | `disableAllHooks: true`, `allowManagedHooksOnly`, `allowedHttpHookUrls`, `httpHookAllowedEnvVars`                                                       | `10-hooks-desativados.json`                                       | bytes idênticos                   |

Para cada cenário aceito o teste confere: as nossas entradas são exatamente o plano; o resto é _deep-equal_ ao original;
o formato (fim de linha, indentação, BOM, quebra final) é o do arquivo; os hooks do usuário mantêm ordem e conteúdo;
instalar 2× não muda nada nem cria backup; desinstalar volta ao esperado da última coluna.

## Recusados (nada é escrito)

| #   | Cenário                                                 | Código do erro                  |
| --- | ------------------------------------------------------- | ------------------------------- |
| 11  | JSONC com comentário de linha e com comentário de bloco | `SETTINGS_COMMENTS_NOT_ALLOWED` |
| 12  | Vírgula sobrando                                        | `SETTINGS_TRAILING_COMMA`       |
| 13  | Raiz é array                                            | `SETTINGS_ROOT_NOT_OBJECT`      |
| 14  | Chave duplicada                                         | `SETTINGS_DUPLICATE_KEY`        |
| 15  | UTF-8 inválido (bytes `FF FE` dentro de uma string)     | `SETTINGS_NOT_UTF8`             |

Para cada um, `install` e `uninstall` rejeitam com `HooksInstallError` cujo `path` e cuja mensagem citam o caminho do
arquivo (sem o conteúdo), o arquivo fica com os mesmos bytes, não há backup e não sobra arquivo temporário.

## Snapshots do bloco de hooks

`../snapshots/hooks-block.observe-only.json` e `../snapshots/hooks-block.with-control.json`: o bloco gerado para
`C:\Users\João & Maria\AppData\Local\Programs\Escritório\resources\hooks` (espaços, acento e `&`), sem e com o hook de
controle. Foram conferidos à mão contra SR-007/SR-009 e contra o formato do briefing.
