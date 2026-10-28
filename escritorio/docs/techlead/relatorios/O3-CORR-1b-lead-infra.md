# O3-CORR-1b — lead-infra (correção pequena após o ciclo 1 do gate O3)

De: techlead | Executor: lead-infra (sem subagentes) | Data: 2026-10-28

## 1. Sondas de XSS em `apps/desktop/scripts/smoke.ts`

Com o Trusted Types imposto na CSP de produção (commit `f921b0f`, `csp.ts`), as duas sondas eram barradas antes do
que o smoke esperava. Ajustei as duas para aceitar o bloqueio do Trusted Types e continuar provando que ele existe.

- **`eval("1")`** (~linha 877–897): o filtro de violação agora aceita `blocked === 'eval'` (script-src) **ou**
  `directive` começando com `require-trusted-types-for`. O resultado continua exigindo `EvalError`. Nome da checagem
  atualizado. Medido: `EvalError` com a violação `require-trusted-types-for` / `trusted-types-sink`.
- **Injeção de `<script>` por `textContent`** (~linha 899–917): a atribuição e o `append` ficam num `try`. A checagem
  passa quando o script não roda **e** o erro é `TypeError` com "trusted" na mensagem. Antes, o `TypeError` derrubava a
  sonda inteira. Medido: `TypeError: Failed to set the 'textContent' property on 'HTMLScriptElement': This document
  requires 'TrustedScript' assignment ...`.
- A checagem de carga (`no CSP violation while loading`) e o `splitEvalProbes` não mudaram.

## 2. Documentação de `ESCRITORIO_DEV_RUNTIME` em `docs/infra/env.md`

Linha nova no catálogo, logo depois de `ESCRITORIO_RENDERER_URL`. Conteúdo conferido com
`apps/desktop/src/main/dev-runtime.ts` (`resolveDevRuntime`): `1`/`true` liga; ausente, vazia, `0` ou `false` desliga
com aviso; outro valor desliga com aviso; produção sempre sobe o runtime. Não há `ESCRITORIO_DEV_RUNTIME` em
`dev.ts` (confirmado por busca), então a linha diz que é do shell do desenvolvedor. Pedido de origem:
`docs/techlead/pedidos/O3-CORR-1-backend.md` §3.

## 3. Smoke com janela oculta

- **Antes de rodar:** `Get-Process electron` sem resultado (nenhum Electron do projeto ativo); nenhum pipe
  `escritorio-ctl*` listado. Nada foi morto.
- **Comando:** `pnpm --filter @escritorio/desktop smoke` (sem `--visible`, janela oculta, modo produção), exit code 0.
- **Resultado:** `PROD smoke: 53/53 checks passed.` Log em
  `C:\Users\igord\AppData\Local\Temp\claude\C--Users-igord-Desktop-AGENTES\5113c7d8-1c77-4ca6-85c3-79f482003985\scratchpad\smoke-run1.log`.
- O smoke rodou sobre o `dist` já existente. O cabeçalho CSP impresso mostra `require-trusted-types-for 'script'` e
  `trusted-types default`, então o build contém a imposição. Não rodei `pnpm build` antes.
- **Efeito colateral do smoke:** regravou a evidência `docs/infra/evidencias/O2-IN-05-desktop-prod.png` (binário
  alterado pelo próprio smoke). Mantive a versão nova, é o comportamento normal do script.

## 4. Pendências e observações

- Não fiz commit. A árvore tem alterações de outras áreas em andamento (web, qa, seguranca) que não são minhas; o
  commit fica com o techlead.
- `docs/infra/env.md` ainda diz, no parágrafo de "próximas variáveis", que as próximas chegam com o runtime; não mexi.
- Nada aplicado em ambiente real. Nenhum deploy, nenhum `terraform`.
