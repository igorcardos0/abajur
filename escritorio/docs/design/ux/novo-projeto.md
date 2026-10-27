# Novo projeto (RF-17)

| Versão | Data | Autor |
|---|---|---|
| 1.0 | 2026-10-27 | design-ux-ui (O0-DS-01.3) |

## 1. Propósito e jornadas

Começar um projeto conduzido 100 % pelo app: escolher a pasta, o acesso, o modo de permissão e descrever o que o
TechLead vai construir. Jornada 3, passo 1. É a porta de entrada das sessões hospedadas, e por isso concentra as
defesas do SR-090 a SR-092 (pasta perigosa, modo permissivo, settings do projeto).

**Entradas:** **Novo projeto** (navegação, prédio, `Ctrl+N`, vazio do prédio). **Saídas:** Console da sessão criada;
**Cancelar** (volta à tela anterior; nada é criado).

## 2. Wireframes

### 2.1 Padrão (1440 × 900)

```text
┌nav┬─────────────────────────────────────────────────────────────────────────────────────────────┐
│   │ Novo projeto                                                                                │
│   │ ┌ formulário (max 720) ──────────────────────────────────┐ ┌ O que vai acontecer ─────────┐ │
│   │ │ 1 Pasta do projeto                                     │ │ O {app} abre uma sessão do   │ │
│   │ │   [Escolher pasta…]  C:\Users\voce\projetos\loja       │ │ Claude Code nesta pasta e    │ │
│   │ │   ⚠ Esta pasta está no primeiro nível da Área de…      │ │ chama o /techlead com a sua  │ │
│   │ │ 2 Acesso                                               │ │ descrição. As perguntas, o   │ │
│   │ │   ◉ Login do Claude Code                               │ │ plano e as permissões chegam │ │
│   │ │   ○ Chave da API  · Chave não configurada [Configurar] │ │ no console.                  │ │
│   │ │ 3 Modo de permissão                                    │ └──────────────────────────────┘ │
│   │ │   ◉ Padrão (recomendado) — pede permissão para…        │                                  │
│   │ │   ○ Planejar — só planeja…                             │                                  │
│   │ │   ○ Não perguntar — nega o que não estiver liberado…   │                                  │
│   │ │   ○ Aceitar edições ⚠ — edita arquivos sem perguntar…  │                                  │
│   │ │   ○ Automático ⚠ — o Claude decide o que roda…         │                                  │
│   │ │ 4 O que o TechLead vai construir                       │                                  │
│   │ │   [                                              ]     │                                  │
│   │ │   0 / 8.000                                            │                                  │
│   │ │ 5 Configurações do projeto (pré-voo)  ← só se houver   │                                  │
│   │ │   Encontramos nesta pasta: hooks (2), MCP (1)…         │                                  │
│   │ │   ◉ Não carregar (recomendado)  ○ Carregar             │                                  │
│   │ └────────────────────────────────────────────────────────┘                                  │
│   │ ─────────────────────────────────────────────────────── [Cancelar] [Começar com o TechLead] │ rodapé fixo
└───┴─────────────────────────────────────────────────────────────────────────────────────────────┘
```

### 2.2 Compacta

Uma coluna; o bloco "O que vai acontecer" vira um texto curto abaixo do título; o rodapé fixo continua.

### 2.3 Ampla

Igual à padrão, centralizada; a coluna de ajuda mostra também "O que cada modo faz" em tabela.

## 3. Componentes

`FolderPicker` (botão + caminho em mono + avisos), `RadioCardGroup` (acesso e modo), `Textarea` + `CharCounter`,
`PreflightPanel` (lista do que foi encontrado + escolha), `Banner` local de aviso, `Sheet` (configurar a chave sem sair),
`Button` (primária, secundária), `InlineError`, `Toast`, `Tooltip`.

## 4. Campos e regras

### 4.1 Pasta

- **Escolher pasta…** → `pickProjectFolder` (o seletor **nativo** do Windows, no main). O renderer nunca recebe um
  caminho para enviar: só o `folderToken` e o `displayPath` para mostrar.
- `cancelled` → nada muda.
- `picked` → mostra o `displayPath` em mono e os `warnings`:

| `warnings[]` | Aviso na tela |
|---|---|
| `desktop_or_documents_root` | `novo.folder.warn.root` (aviso; o diálogo nativo de início também avisa, SR-091) |
| `has_project_settings` | abre a seção 5 (pré-voo) |
| `has_project_mcp` | abre a seção 5 (pré-voo) |

- `FOLDER_NOT_ALLOWED` → `novo.folder.not-allowed` (motivos possíveis listados; o `detail` técnico não é mostrado).
- Trocar de pasta zera a seção 5.

### 4.2 Acesso

| Opção | Valor (`access`) | Texto | Estado |
|---|---|---|---|
| Login do Claude Code (padrão) | `claude-login` | `novo.access.login.help` | — |
| Chave da API | `api-key` | `novo.access.key.help` | `getApiKeyStatus` → `configured: false` mostra "Chave não configurada" + **Configurar chave** (abre um `Sheet` com a seção Acesso de Configurações; ao salvar, a escolha continua) |

Escolher "Chave da API" sem chave configurada bloqueia **Começar** com `novo.access.key.missing`.

### 4.3 Modo de permissão (REC-10, SR-092)

Os 5 modos do contrato (`HOSTED_PERMISSION_MODES`). **`bypassPermissions` não é oferecido.**

| Modo | Rótulo | Efeito | Marca |
|---|---|---|---|
| `default` (padrão, pré-selecionado) | Padrão (recomendado) | Pede permissão para comandos e edições. | — |
| `plan` | Planejar | Só planeja: não edita arquivos nem roda comandos até você aprovar o plano. | — |
| `dontAsk` | Não perguntar | Nega na hora o que não estiver liberado, sem perguntar. | — |
| `acceptEdits` | Aceitar edições | Edita arquivos sem perguntar. Comandos ainda pedem permissão. | aviso `novo.mode.permissive.warn` + "confirmação no Windows" |
| `auto` | Automático | O Claude decide sozinho o que roda, inclusive comandos. | aviso forte `novo.mode.auto.warn` + "confirmação no Windows" |

Escolher um modo permissivo mostra um aviso logo abaixo da opção (`banner.warning-*`): o efeito concreto e que a
confirmação vai ser pedida **no Windows** ao começar (C2). Dá para mudar o modo depois, no console (C3 para elevar).

### 4.4 Descrição

- Campo obrigatório "O que o TechLead vai construir", 1–8.000 caracteres (`description`), contador como no painel.
- O texto é seu; vira o pedido inicial do `/techlead` (montado pelo main).

### 4.5 Pré-voo das configurações do projeto (SR-090, REC-08)

Aparece só quando a pasta tem `.claude/settings.json`, `.claude/settings.local.json`, `.mcp.json` ou
`.claude/{agents,commands,skills}`.

- **O que foi encontrado:** o contrato hoje só diz que existe (`has_project_settings`, `has_project_mcp`). A lista
  detalhada é a lacuna **L-19** (proposta: `inspectProjectFolder(folderToken)` → hooks (comandos), servidores MCP,
  regras `allow`, **nomes** das variáveis de `env`, `permissions.defaultMode`, agentes, comandos e skills, tudo
  mascarado). Com a lista, cada grupo aparece com a contagem e os itens em mono (`CommandBlock` para os comandos dos
  hooks). Sem a lista: `novo.preflight.generic`.
- **Escolha** (rádio): **Não carregar (recomendado)** — padrão, sempre — ou **Carregar as configurações do projeto**.
- O texto explica o risco: `novo.preflight.why`.
- Escolher "Carregar" avisa que a confirmação vem no Windows (C4) e que **ela é pedida de novo se esses arquivos
  mudarem** (o main guarda a decisão por pasta com o hash dos arquivos).
- Com uma decisão anterior para a mesma pasta e arquivos iguais: linha `novo.preflight.previous` (a escolha continua
  "Não carregar" por padrão).

## 5. Começar

- **Começar com o TechLead** (primária) habilita com pasta escolhida, descrição válida e, se for chave, chave
  configurada. Chama `createHostedSession({ folderToken, access, permissionMode, description, loadProjectSettings })`.
- Se o modo for permissivo e/ou "Carregar" estiver marcado, o main abre o **diálogo nativo C2/C4** (um só diálogo com
  os dois efeitos, quando os dois valem). O botão vira "Confirmando no Windows…".
- `cancelled` → toast `novo.start.cancelled`; o formulário fica como estava.
- `created` → abre o Console (`/sessao/?id=…&aba=console`, com `hostedSessionId` até o `sessionId` chegar) mostrando
  "Iniciando o TechLead…".

## 6. Estados

| Estado | Quando | O que aparece |
|---|---|---|
| Carregando | `getApiKeyStatus` ≥ 300 ms ao abrir | `Skeleton` só na opção "Chave da API"; o resto do formulário já funciona |
| Inicial (vazio) | abriu | Pasta vazia; Padrão marcado; login marcado; **Começar** desabilitado com `novo.start.disabled` no tooltip |
| Escolhendo pasta | seletor nativo aberto | Botão "Escolhendo…" desabilitado |
| Pasta recusada | `FOLDER_NOT_ALLOWED` | `InlineError` na seção 1 |
| Token expirado | `NOT_FOUND` do `folderToken` | `novo.folder.expired` + escolher de novo |
| Chave não configurada | acesso por chave sem chave | Aviso na seção 2 + **Configurar chave** |
| Modo permissivo | `acceptEdits`/`auto` | Aviso abaixo da opção |
| Pré-voo | pasta com settings/MCP | Seção 5 |
| Validando | descrição vazia ou > 8.000 | Mensagem no campo (ao sair dele ou ao tentar começar) |
| Começando | chamada em curso | Botão com spinner; campos travados |
| Confirmando | diálogo nativo aberto | "Confirmando no Windows…" |
| Cancelado no nativo | `cancelled` | Toast; volta ao formulário |
| Erro | `Problem` | Toast com título + próximo passo; códigos em §7 |
| Já começando | `OPERATION_IN_PROGRESS`/`RATE_LIMITED` (1 por vez) | `novo.start.in-progress` |

## 7. Microcopy

| Chave | Texto |
|---|---|
| `novo.title` | Novo projeto |
| `novo.intro` | O {app} abre uma sessão do Claude Code na pasta escolhida e chama o /techlead com a sua descrição. As perguntas, o plano e as permissões chegam no console. |
| `novo.folder` | Pasta do projeto |
| `novo.folder.pick` | Escolher pasta… |
| `novo.folder.picking` | Escolhendo… |
| `novo.folder.change` | Trocar pasta |
| `novo.folder.none` | Nenhuma pasta escolhida |
| `novo.folder.warn.root` | Esta pasta está no primeiro nível da Área de Trabalho ou de Documentos. O TechLead vai poder ler e mudar tudo o que estiver nela. Prefira uma pasta só do projeto. |
| `novo.folder.not-allowed` | Esta pasta não pode ser usada. O {app} não abre sessões na raiz de um disco, na sua pasta de usuário, nas pastas do Windows ou de programas, na configuração do Claude Code, nos dados do {app} nem em pastas de rede. Escolha a pasta do projeto. |
| `novo.folder.expired` | A escolha da pasta expirou. Escolha a pasta de novo. |
| `novo.access` | Acesso |
| `novo.access.login` | Login do Claude Code |
| `novo.access.login.help` | Usa a conta em que você entrou no Claude Code neste computador. |
| `novo.access.key` | Chave da API |
| `novo.access.key.help` | Usa a chave guardada no {app}. O uso é cobrado na sua conta da API. |
| `novo.access.key.missing` | Chave não configurada |
| `novo.access.key.configure` | Configurar chave |
| `novo.mode` | Modo de permissão |
| `novo.mode.default` | Padrão (recomendado) |
| `novo.mode.default.help` | Pede permissão para comandos e edições. |
| `novo.mode.plan` | Planejar |
| `novo.mode.plan.help` | Só planeja: não edita arquivos nem roda comandos até você aprovar o plano. |
| `novo.mode.dontAsk` | Não perguntar |
| `novo.mode.dontAsk.help` | Nega na hora o que não estiver liberado, sem perguntar. |
| `novo.mode.acceptEdits` | Aceitar edições |
| `novo.mode.acceptEdits.help` | Edita arquivos sem perguntar. Comandos ainda pedem permissão. |
| `novo.mode.auto` | Automático |
| `novo.mode.auto.help` | O Claude decide sozinho o que roda, inclusive comandos. |
| `novo.mode.permissive.warn` | Os arquivos da pasta vão ser editados sem você aprovar cada mudança. Você confirma isso no Windows ao começar. |
| `novo.mode.auto.warn` | Comandos e edições podem rodar sem você aprovar. Use só numa pasta que você consiga recuperar. Você confirma isso no Windows ao começar. |
| `novo.mode.native-note` | confirmação no Windows |
| `novo.description` | O que o TechLead vai construir |
| `novo.description.placeholder` | Ex.: uma landing page para a loja, com catálogo e formulário de contato |
| `novo.description.required` | Descreva o projeto para começar. |
| `novo.description.too-long` | Passou de 8.000 caracteres. Encurte para começar. |
| `novo.preflight` | Configurações do projeto |
| `novo.preflight.found` | Encontramos nesta pasta: |
| `novo.preflight.hooks` | Hooks ({n}) |
| `novo.preflight.mcp` | Servidores MCP ({n}) |
| `novo.preflight.allow` | Regras que liberam ferramentas ({n}) |
| `novo.preflight.env` | Variáveis de ambiente (só os nomes) ({n}) |
| `novo.preflight.default-mode` | Modo padrão do projeto: {modo} |
| `novo.preflight.agents` | Agentes ({n}) |
| `novo.preflight.commands` | Comandos ({n}) |
| `novo.preflight.skills` | Skills ({n}) |
| `novo.preflight.generic` | Esta pasta tem configurações do Claude Code do próprio projeto (settings, hooks, MCP, agentes, comandos ou skills). |
| `novo.preflight.why` | Configurações de projeto podem rodar comandos assim que a sessão começa e liberar ferramentas sem perguntar. Só carregue se você confia em quem escreveu este projeto. |
| `novo.preflight.skip` | Não carregar (recomendado) |
| `novo.preflight.load` | Carregar as configurações do projeto |
| `novo.preflight.load.note` | Você confirma no Windows ao começar. Se esses arquivos mudarem, o {app} pergunta de novo. |
| `novo.preflight.previous` | Você já decidiu sobre estas configurações em {data}. Elas não mudaram desde então. |
| `novo.preflight.changed` | Estas configurações mudaram desde a última vez. Confira de novo. |
| `novo.cancel` | Cancelar |
| `novo.start` | Começar com o TechLead |
| `novo.start.disabled` | Escolha a pasta e descreva o projeto para começar. |
| `novo.start.confirming` | Confirmando no Windows… |
| `novo.start.cancelled` | Nada foi iniciado. |
| `novo.start.in-progress` | Já existe um projeto começando. Espere ele abrir. |
| `novo.help.title` | O que vai acontecer |

## 8. Acessibilidade

- Formulário com seções `fieldset`/`legend` numeradas; ordem de foco = ordem visual; o rodapé fixo vem por último.
- **Escolher pasta…** anuncia o resultado ("Pasta escolhida: C:\…\loja. 1 aviso.").
- Rádios com descrição ligada por `aria-describedby`; os avisos de modo permissivo são lidos ao selecionar.
- Erros por campo: `aria-invalid` + mensagem associada; ao tentar começar com erro, o foco vai para o primeiro campo
  com problema.
- **Começar** desabilitado usa `aria-disabled` com a razão.

## 9. Movimento

Seção de pré-voo e avisos aparecem com altura em `motion.duration.ui` (reduzido: corte). Nada mais anima.

## 10. Som

Nenhum.

## 11. Tokens

`input.*`, `control.*`, `button.primary.bg`, `button.secondary.bg`, `button.height.lg`, `banner.warning-bg`,
`banner.warning-text`, `banner.warning-border`, `command-block.*`, `card.*`, `color.feedback.warning.text`,
`color.feedback.danger.text`, `typography.title-1`, `typography.title-3`, `typography.body`, `typography.mono`,
`space.section`, `space.stack.lg`, `motion.duration.ui`, `color.focus.ring`.
