# Trusted Types e CSP do renderer (SR-120, EL-12, SEC-027)

Dono: lead-frontend | Tarefa: O3-CORR-1 | Data: 2026-10-28 | Evidências: `docs/frontend/evidencias/O3-CORR-1/`

## 1. Decisão

1. O app registra uma política Trusted Types chamada **`default`** (allowlist) antes de qualquer chunk. Com ela, o carregamento dos chunks do Next e a regra de estilo do Radix Select deixam de ser relatados.
2. **Medido no app real (janela oculta), todas as telas:** de 6 a 31 relatórios por tela (120 nas 8 telas) para **0**, com a CSP de produção atual e também com Trusted Types **imposto** e a CSP **estreitada** (§3).
3. **Recomendação ao techlead e ao dono do `csp.ts`: impor.** O SR-120 manda impor com 0 violações. Falta só o cabeçalho (`apps/desktop/src/main/csp.ts`, fora do escopo do frontend): pedido P-1 em `docs/techlead/pedidos/O3-CORR-1-lead-frontend.md`. Enquanto o cabeçalho não muda, o app segue em report-only, **mas a política `default` já age**: uma string com marcação em `innerHTML` ou uma URL de script de fora de `/_next/static/` lança `TypeError` mesmo em report-only (é assim que o navegador trata a política `default`). Nenhuma tela medida faz isso.
4. O nome da diretiva é **`trusted-types default`**, não `escritorio-default` (que o §4.12 do threat model citava): o navegador só aplica sozinho uma política às strings que os chamadores não conhecem (chunk loader do Next, Radix) se ela se chamar `default`. Uma política `escritorio-default` exigiria que cada chamador a invocasse, e o Next não o faz.

## 2. O que foi feito

| Peça | Arquivo |
|---|---|
| Texto da política (ES5, constante) | `apps/web/src/lib/trusted-types/default-policy-source.ts` |
| `<script>` inline, primeiro filho do `<head>` | `apps/web/src/lib/trusted-types/default-policy-script.tsx`, usado em `apps/web/src/app/layout.tsx` |
| Teste que roda o MESMO texto contra um `trustedTypes` falso | `apps/web/src/lib/trusted-types/default-policy.test.tsx` (7 casos) |

A política:

- `createScriptURL`: só aceita URL do próprio app (mesmo protocolo e host, sem usuário/senha) com caminho em `/_next/static/`. `https://…`, `blob:`, `data:`, `javascript:`, `//host` e `..` que saia do prefixo lançam `TypeError`. Vale também para `new Worker(url)`.
  - **A URL aceita volta exatamente como veio (QA-221, O3-CORR-2).** A primeira versão devolvia `url.href` (absoluta, `app://escritorio/_next/...`). O runtime do Turbopack registra cada chunk por `document.currentScript.getAttribute('src')` sem o prefixo `/_next/`; com a URL absoluta a chave não batia, o carregador do chunk esperava para sempre e **toda navegação por clique parava sem erro e sem violação de CSP**. A medição por tela (abaixo) não pegou porque abria cada tela com `page.goto` (a primeira carga usa os `<script>` do HTML). O relativo é resolvido contra `document.baseURI`, como o navegador faz para `script.src`. Regressão: `tests/e2e/specs/flows/nav-links.spec.ts` (clica todos os links da navegação e confere que nenhum `<script>` tem `src` absoluto) e o teste da chave em `default-policy.test.tsx`.
- `createHTML`: só aceita texto **sem `<`**. Texto sem marcação só vira nós de texto, ou o texto CSS de um `<style>`; nunca um elemento. É o caso do Radix Select, que grava a regra de rolagem do Viewport com `innerHTML`.
- Sem `createScript`: `eval`, `new Function` e `setTimeout("código")` continuam recusados (a CSP também os recusa).

É um script inline, por isso o hash dele entra no manifesto de CSP do build como o de todo script inline do export (`dist/renderer-csp.json`; o `desktop build` recalcula). Sem hash o navegador o bloquearia (violação de `script-src` logo no carregamento, que o smoke e o `csp.spec.ts` acusam); o build medido gerou 40 hashes de script em 10 documentos, com a política em todos.

## 3. Medição

Como: `launchApp` do E2E (janela oculta, perfil isolado, spool com `landing-pequena`), `securitypolicyviolation` gravado desde o primeiro byte, cada tela carregada por inteiro e usada (abrir os Selects, linha do agente, seções do painel, tocar o replay, trocar para tabela, radios do novo projeto, abas de configurações). Script: `evidencias/O3-CORR-1/tt-por-tela.spec.ts.txt` (o QA pode adotá-lo como spec do SR-120: `TT_MODE=report|enforce`).

### 3.1 Relatórios de Trusted Types por tela (cabeçalho atual, report-only)

| Tela | Antes | Depois |
|---|---|---|
| Prédio (`/`) | 16 (12 `script.src` + 4 `innerHTML`) | **0** |
| Histórico | 13 (10 + 3) | **0** |
| Sessão | 29 (27 + 2) | **0** |
| Replay | 31 (29 + 2) | **0** |
| Métricas | 8 (6 + 2) | **0** |
| Novo projeto | 8 (8 + 0) | **0** |
| Configurações | 6 (6 + 0) | **0** |
| 404 | 9 (9 + 0) | **0** |
| **Total** | **120** | **0** |

`script.src`: o carregador de chunks do Next/Turbopack atribui string a `script.src`. `innerHTML`: o CSS do Viewport do Radix Select. "Antes" não interagiu com as telas; "depois" sim (a interação só pode acrescentar relatórios).

### 3.2 Trusted Types IMPOSTO + CSP estreitada (simulação)

Para provar que impor não quebra o app, o spec acrescentou ao documento, por `<meta http-equiv="Content-Security-Policy">`, a política abaixo (as políticas se somam, vale a mais restritiva):

```
require-trusted-types-for 'script'; trusted-types default;
default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self';
img-src 'self' data: blob:; font-src 'self'; media-src 'none'; worker-src 'none'; manifest-src 'none';
object-src 'none'; frame-src 'none'; child-src 'none'
```

Resultado nas 8 telas: **0 relatórios, 0 violações de Trusted Types, 0 de `font-src`, `media-src`, `worker-src`, `manifest-src` ou `default-src`**; a cena do PixiJS (sessão e replay) rodou com `worker-src 'none'`. Sondas na última página (`evidencias/O3-CORR-1/tt-depois-imposto.json`, campo `probes`): a meta estava ativa, `innerHTML = '<img …>'` e `script.src = 'https://evil.example/x.js'` e `new Worker(…)` lançam `TypeError` da política, `script.src = '/_next/static/chunks/x.js'` passa, e `setTimeout("1")` exige `TrustedScript`.

### 3.3 O que não foi medido

- O Playwright avalia o código das sondas pelo DevTools, que é isento do bloqueio de `eval` da CSP: `eval`/`new Function` aparecem como "allowed" nas sondas e não provam nada. Quem prova é o `csp.spec.ts` do QA (já existente).
- Telas e interações que a fixture `landing-pequena` não alcança (sessão hospedada com cartões de permissão, diálogos nativos simulados, toasts de erro). O código do app não usa `innerHTML` nem `dangerouslySetInnerHTML` (regra de fonte `source-rules.test.ts`), e as bibliotecas só tocaram os dois sinks acima nas telas medidas, mas a garantia final é uma passada do E2E inteiro com o app já imposto (pedido P-1, item 3).

## 4. Registro da decisão (para o threat model)

- SR-120, EL-12: com a política `default` do §2, **0 violações em 8 telas** (§3). A diretiva passa a ser imposta em produção assim que o `csp.ts` trocar o cabeçalho (P-1). Se o techlead preferir mais uma rodada em report-only, o app continua seguro como está (a política já bloqueia os dois sinks), e o prazo para impor é o fim da O3-QA-01.
- Sinks conhecidos e dono: `script.src` do Next (chunks do próprio app, filtrado pela política; dono lead-frontend) e `innerHTML` do Radix Select (texto CSS, filtrado pela política; dono lead-frontend). Nenhum outro foi observado.
- Dev: o `next dev` não tem Trusted Types impostos (CSP de dev); a política só filtra, e `/_next/static/` vale também no servidor de dev.

## 5. SEC-027: as diretivas largas não são necessárias

O `csp.ts` de produção tem 5 diretivas mais largas que o §4.12. O frontend provou que o app não precisa de nenhuma (a medição de §3.2 as aplicou todas):

| Diretiva | Hoje | §4.12 | Prova |
|---|---|---|---|
| `default-src` | `'self'` | `'none'` | cada tipo de busca que o app usa tem diretiva própria |
| `font-src` | `'self' data:` | `'self'` | fontes são `.woff2` do `next/font`; `grep "url(data:"` no CSS do export: 0 |
| `media-src` | `'self' blob:` | `'none'` | sem `<audio>`/`<video>`; som é WebAudio (ADR-006) |
| `worker-src` | `'self' blob:` | `'none'` | nenhum `new Worker` no app nem no motor; o Pixi 8.22 só cria worker em `Assets.load` (`preferWorkers`), e o app não usa `Assets.load`; 0 violações com `worker-src 'none'` |
| `manifest-src` | `'self'` | `'none'` | o export não tem `<link rel="manifest">` |

Mudança de código: `lockedDirectives()` e o `default-src` de `buildProductionCsp` em `apps/desktop/src/main/csp.ts` (P-1, item 2). Não é ADR: é voltar ao texto do §4.12.

## 6. Achado colateral: abrir um Select viola `style-src` (não é do Trusted Types)

A interação do §3 revelou que **abrir qualquer Select** (Histórico, Métricas, Configurações) gera 2 violações impostas de `style-src-elem`, com ou sem Trusted Types:

1. o `<style>` do Viewport do Radix (`sha256-441zG27rExd4/il+NvIqyL8zFx5XmyNQtE381kSkUJk=`, o texto de §2), que só existe no cliente e por isso não está no manifesto (`dist/renderer-csp.json` tem 0 estilos);
2. o `<style>` do `react-remove-scroll` (trava de rolagem do modal), de texto que depende da largura da barra de rolagem.

Efeito para o usuário: os dois estilos são bloqueados (a barra de rolagem nativa aparece dentro da lista e a página atrás não trava); o app funciona. Para o E2E é ruído: um teste que abra um Select e chame `expectNoCspViolations` falha. Já existia antes desta tarefa. Opções (decisão do techlead com o lead-design, porque mexe no componente): (a) trocar o `Select` por `<select>` nativo estilizado (some o problema); (b) o gerador do manifesto (`csp-manifest.ts`) aceitar uma lista de hashes de estilos de biblioteca conhecidos, o que cobre o 1 mas não o 2; (c) não fazer nada e anotar a exceção no E2E. Recomendo (a).

## 7. Como repetir

```
pnpm --filter @escritorio/web build && pnpm --filter @escritorio/desktop build
cp docs/frontend/evidencias/O3-CORR-1/tt-por-tela.spec.ts.txt tests/e2e/specs/zz-tt.spec.ts
TT_MODE=report  TT_OUT=/tmp/tt-report.json  pnpm --filter @escritorio/e2e exec playwright test specs/zz-tt.spec.ts
TT_MODE=enforce TT_OUT=/tmp/tt-enforce.json pnpm --filter @escritorio/e2e exec playwright test specs/zz-tt.spec.ts
```
