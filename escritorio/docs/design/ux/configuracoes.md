# Configurações: hooks, acesso, sons e aparência (RF-01, RF-20)

| Versão | Data | Autor |
|---|---|---|
| 1.0 | 2026-10-27 | design-ux-ui (O0-DS-01.3) |

## 1. Propósito

Ligar o {app} ao Claude Code (hooks), guardar a chave da API, ajustar o som e a aparência. Todas as ações que mudam
o `settings.json` do Claude Code ou a chave passam por **diálogo nativo** (`confirmacoes.md` C5, C6, C10–C12).

**Entradas:** navegação (`Ctrl+,`); faixas globais G2/G4/G5 ("Instalar hooks", "Ver hooks"); Novo projeto
("Configurar chave"); popover de som do HUD ("Mais opções de som"). Rota: `/configuracoes/?secao=hooks|acesso|sons|aparencia`
(padrão: `hooks`).

## 2. Wireframes

### 2.1 Padrão e ampla

```text
┌nav┬──────────────────────────────────────────────────────────────────────────────────────────┐
│   │ Configurações                                                                            │
│   │ ┌ seções ──────┐ ┌ Hooks ───────────────────────────────────────────────────────────────┐│
│   │ │▶ Hooks       │ │ [● Instalado e íntegro]  Versão 1.0.0 · verificado hoje, 21:40       ││
│   │ │  Acesso      │ │ [Verificar agora]                                                    ││
│   │ │  Sons        │ │                                                                      ││
│   │ │  Aparência   │ │ O que os hooks fazem                                                 ││
│   │ └──────────────┘ │ • Observar: registram cada evento das sessões num arquivo local…     ││
│   │                  │ • Controlar: antes de cada ferramenta, perguntam ao {app}…           ││
│   │                  │ • Com o {app} fechado, não atrasam nada.                             ││
│   │                  │ ┌ ⓘ Os transcripts do Claude Code guardam o conteúdo bruto ─────────┐││
│   │                  │ │ O {app} mascara segredos no que ele guarda. Os transcripts do     │││
│   │                  │ │ próprio Claude Code, na pasta de configuração dele, guardam tudo… │││
│   │                  │ └────────────────────────────────────────────────────────────────────┘││
│   │                  │ Antes de mudar o settings.json, o {app} faz um backup com a data.    ││
│   │                  │                         [Desinstalar hooks]  [Atualizar hooks]       ││
│   │                  └──────────────────────────────────────────────────────────────────────┘│
└───┴──────────────────────────────────────────────────────────────────────────────────────────┘
```

### 2.2 Compacta

As seções viram abas no topo (`Tabs`); o conteúdo ocupa a largura toda (até 720 px).

## 3. Componentes

`Tabs` ou lista lateral de seções, `Card`, `HooksStatus` (`StatusChip` + versão + problemas), `IssueList`, `Banner`
local (info do REC-24d), `Button`, `PasswordInput`, `Switch`, `Slider`, `RadioGroup`, `Toast`, `InlineError`,
`Skeleton`.

## 4. Hooks

### 4.1 Status (`getHooksStatus` → `{ state, version, issues[] }`)

| Estado | Chip | Ícone | Texto | Ações |
|---|---|---|---|---|
| `installed` sem problemas | "Instalado e íntegro" (`color.feedback.success.soft.*`) | `shield-check` | `config.hooks.installed.body` | Desinstalar hooks |
| `outdated` | "Desatualizado" (`color.feedback.info.soft.*`) | `refresh-cw` | `config.hooks.outdated.body` | **Atualizar hooks** (primária), Desinstalar hooks |
| `not_installed` | "Não instalado" (`color.feedback.warning.soft.*`) | `plug-zap` | `config.hooks.missing.body` | **Instalar hooks** (primária) |
| `broken` | "Adulterado ou quebrado" (`color.feedback.danger.soft.*`) | `shield-alert` | `config.hooks.broken.body` + a lista de problemas | **Reparar hooks** (primária), Desinstalar hooks |

- **Versão:** `version` ("Versão 1.0.0"); `null` → "Versão indisponível".
- **Problemas** (`issues[]`), cada um com o que é e o que fazer:

| `issue` | Texto |
|---|---|
| `disable_all_hooks` | `config.hooks.issue.disable_all_hooks` |
| `allow_managed_hooks_only` | `config.hooks.issue.allow_managed_hooks_only` |
| `executable_missing` | `config.hooks.issue.executable_missing` |
| `executable_hash_mismatch` | `config.hooks.issue.executable_hash_mismatch` |
| `settings_unreadable` | `config.hooks.issue.settings_unreadable` |

- **Verificar agora** chama `getHooksStatus` de novo (o main confere a integridade: entradas do `settings.json` e hash
  dos executáveis) e mostra "verificado hoje, 21:40".

### 4.2 Ações (todas com diálogo nativo e backup)

| Ação | Chamada | Diálogo | Depois |
|---|---|---|---|
| Instalar hooks | `installHooks` | C5 (com o diff das entradas) | `installed` → toast `config.hooks.done.installed`; `backupCreated: false` → `config.hooks.done.no-backup` |
| Atualizar hooks | `installHooks` (sobre a versão antiga) | C5 | idem |
| Reparar hooks | `installHooks` sobre o estado quebrado (o contrato não tem `repairHooks`: lacuna **L-05**) | C5 (texto de reparo) | idem |
| Desinstalar hooks | `uninstallHooks` | C6 | `uninstalled` → toast `config.hooks.done.uninstalled` |

- Enquanto a ação corre: botão com spinner e "Confirmando no Windows…" até o diálogo fechar.
- `cancelled` → toast `config.hooks.cancelled` (nada mudou).
- `OPERATION_IN_PROGRESS` → `config.hooks.in-progress`.
- O caminho do backup não vem no contrato (só `backupCreated`, lacuna **L-05**); quando vier, aparece no toast com
  **Mostrar na pasta**.

### 4.3 O que muda e o aviso de privacidade (REC-24d)

- Texto fixo "O que os hooks fazem" (`config.hooks.what.*`).
- Faixa informativa **sempre visível** nesta seção (`banner.info-*`): `config.hooks.raw-transcripts.*`.

## 5. Acesso (chave da API)

| Estado (`getApiKeyStatus`) | Mostra | Ações |
|---|---|---|
| `configured: false` | "Nenhuma chave configurada" + `config.access.none.body` | Campo "Chave da API" + **Salvar chave** |
| `configured: true` | "Chave configurada" (ícone `key-round`) + `config.access.saved.body` (a chave **nunca** é mostrada) | **Trocar chave** (abre o campo "Nova chave") e **Remover chave** |

- Campo: `type="password"`, sem autocompletar, sem corretor (`spellcheck=false`), colar permitido, botão de mostrar o que
  você **está digitando** (só antes de salvar). Validação local: 20–512 caracteres, sem espaços (`config.access.invalid.*`).
- **Salvar chave** → `setApiKey` → diálogo nativo **C10**; **Trocar** → **C11**; **Remover chave** → `removeApiKey` →
  **C12**.
- Depois de salvar: o campo é limpo e some da memória do renderer; status vira "Chave configurada"; toast
  `config.access.saved`.
- `ENCRYPTION_UNAVAILABLE` → `config.access.encryption-unavailable` (nada é salvo; nunca há alternativa sem
  criptografia, SR-098).
- Remoção com sessões em andamento (`sessionsUsingPreviousKey > 0`) → toast `config.access.removed.in-use`.
- Nota fixa: `config.access.login-note`.

## 6. Sons (`sons.md` §2)

| Controle | Padrão | Componente | Persistência |
|---|---|---|---|
| Mudo geral | desligado | `Switch` (`Ctrl+Shift+M`) | `setSoundSettings.muted` |
| Volume geral | 70 % | `Slider` 0–100 % | `setSoundSettings.volume` |
| Avisos (`ui`): erro, precisa de você, onda e projeto | ligado, 100 % | `Switch` + `Slider` + **Ouvir** | lacuna **L-04** |
| Sons da cena (`cena`): teclado, passos, entrega | ligado, 100 % | `Switch` + `Slider` + **Ouvir** | lacuna **L-04** |
| Ambiente noturno (`ambiente`) | **desligado**, 100 % | `Switch` + `Slider` + **Ouvir** | lacuna **L-04** |

- O IPC atual só tem `muted` + `volume`. Até o contrato ganhar os barramentos, os três ficam como preferência local do
  renderer (é preferência de UI, permitida pelo SR-113) e o relatório lista a lacuna.
- **Ouvir** toca uma amostra no barramento (avisos: `onda-concluida`; cena: uma rajada de `teclado`; ambiente: 4 s do
  `ambiente` com fade); o clique é o gesto que libera o `AudioContext`.
- Notas fixas: `config.sound.note.focus`, `config.sound.note.windows`, `config.sound.note.replay`.
- Mudo geral ligado: os controles de barramento ficam visíveis, mas com `config.sound.muted-note`.

## 7. Aparência

| Controle | Opções | Padrão | Efeito |
|---|---|---|---|
| Dia e noite na cena | Automático pelo horário · Sempre noite · Sempre dia | Automático | Faixa de luz do kit |
| Zoom padrão da cena | Automático · 1× · 2× · 3× · 4× | Automático (2× em 1080p) | Zoom ao abrir uma sessão |
| Movimento | Seguir o sistema · Reduzido · Completo | Seguir o sistema | `data-motion` no `<html>` (`reduce`/`full`; sem atributo = sistema) |
| Tamanho da interface | 100 % · 112,5 % · 125 % · 150 % | 100 % | `font-size` raiz (a cena não muda); a partir de 150 % a faixa vira compacta |
| Tema | Escuro | — | Texto informativo: `config.appearance.theme.only-dark` |

Tudo fica salvo localmente (preferências de UI).

## 8. Estados

| Estado | Quando | O que aparece |
|---|---|---|
| Carregando | `getHooksStatus`/`getApiKeyStatus`/`getSoundSettings` ≥ 300 ms | `Skeleton` no cartão da seção |
| Vazio | hooks não instalados; nenhuma chave configurada | Não é erro: "Não instalado" com **Instalar hooks** em destaque; "Nenhuma chave configurada" com o campo aberto e `config.access.none.body` |
| Ativo | — | Seção |
| Erro ao ler | falha | `InlineError` `config.error.read` com **Tentar de novo** |
| Ação em andamento | depois do clique | Botão com spinner; demais ações da seção desabilitadas |
| Confirmando | diálogo nativo aberto | "Confirmando no Windows…" |
| Cancelado | `cancelled` | Toast; estado igual |
| Erro de ação | `Problem` | Toast com título + próximo passo |
| Hooks com sessão ativa | desinstalar com sessões externas ativas | Aviso antes do botão: `config.hooks.uninstall.active` |
| Criptografia indisponível | `ENCRYPTION_UNAVAILABLE` | Faixa de perigo local na seção Acesso |

## 9. Microcopy

| Chave | Texto |
|---|---|
| `config.title` | Configurações |
| `config.section.hooks` | Hooks |
| `config.section.access` | Acesso |
| `config.section.sound` | Sons |
| `config.section.appearance` | Aparência |
| `config.hooks.state.installed` | Instalado e íntegro |
| `config.hooks.state.outdated` | Desatualizado |
| `config.hooks.state.missing` | Não instalado |
| `config.hooks.state.broken` | Adulterado ou quebrado |
| `config.hooks.version` | Versão {versao} |
| `config.hooks.version.unavailable` | Versão indisponível |
| `config.hooks.checked` | verificado {quando} |
| `config.hooks.check` | Verificar agora |
| `config.hooks.installed.body` | As sessões do Claude Code aparecem no {app} e podem ser controladas por ele. |
| `config.hooks.outdated.body` | Há uma versão nova dos hooks. A atual continua funcionando, mas atualize para ter as correções. |
| `config.hooks.missing.body` | Sem os hooks, as sessões externas não aparecem aqui e não podem ser controladas. Os projetos iniciados pelo {app} funcionam mesmo assim. |
| `config.hooks.broken.body` | Os hooks do {app} foram alterados ou estão incompletos. O {app} não confia neles e deixa o controle das sessões externas desligado até você reparar. |
| `config.hooks.issue.disable_all_hooks` | O Claude Code está com `disableAllHooks` ligado: nenhum hook roda. Desligue essa opção no `settings.json` do Claude Code. |
| `config.hooks.issue.allow_managed_hooks_only` | Uma política do Claude Code só permite hooks gerenciados, então os do {app} não rodam. Fale com quem administra essa política. |
| `config.hooks.issue.executable_missing` | O programa dos hooks não está no lugar esperado. Repare os hooks para reinstalá-lo. |
| `config.hooks.issue.executable_hash_mismatch` | O programa dos hooks foi alterado e não confere com o do {app}. Repare os hooks para restaurá-lo. |
| `config.hooks.issue.settings_unreadable` | O `settings.json` do Claude Code não pôde ser lido. Confira se ele existe e é um JSON válido. |
| `config.hooks.install` | Instalar hooks |
| `config.hooks.update` | Atualizar hooks |
| `config.hooks.repair` | Reparar hooks |
| `config.hooks.uninstall` | Desinstalar hooks |
| `config.hooks.confirming` | Confirmando no Windows… |
| `config.hooks.done.installed` | Hooks instalados. Backup do `settings.json` criado. |
| `config.hooks.done.no-backup` | Hooks instalados. Não havia `settings.json` para copiar, então nenhum backup foi criado. |
| `config.hooks.done.uninstalled` | Hooks removidos. As sessões externas param de aparecer aqui. Backup do `settings.json` criado. |
| `config.hooks.cancelled` | Nada mudou no `settings.json`. |
| `config.hooks.in-progress` | Já existe uma operação nos hooks em andamento. Espere ela terminar. |
| `config.hooks.uninstall.active` | Há sessões externas ativas. Sem os hooks, elas param de aparecer e o controle delas desliga. |
| `config.hooks.what.title` | O que os hooks fazem |
| `config.hooks.what.observe` | Observar: registram cada evento das sessões num arquivo local, já com os segredos mascarados. |
| `config.hooks.what.control` | Controlar: antes de cada ferramenta, perguntam ao {app} se há mensagem, pausa ou parada para aquele agente. |
| `config.hooks.what.closed` | Com o {app} fechado, eles não atrasam nada: a sessão segue normal e os eventos esperam a próxima abertura. |
| `config.hooks.what.backup` | Antes de qualquer mudança no `settings.json`, o {app} faz um backup com a data. Os seus outros hooks são preservados. |
| `config.hooks.raw-transcripts.title` | Os transcripts do Claude Code guardam o conteúdo bruto |
| `config.hooks.raw-transcripts.body` | O {app} mascara segredos em tudo o que ele guarda. Os transcripts do próprio Claude Code, na pasta de configuração dele, guardam o conteúdo das sessões sem máscara. Apagar o histórico no {app} não apaga esses arquivos. |
| `config.access.title` | Chave da API |
| `config.access.none` | Nenhuma chave configurada |
| `config.access.none.body` | Sem chave, os projetos iniciados pelo {app} usam o login do Claude Code. |
| `config.access.saved.title` | Chave configurada |
| `config.access.saved.body` | A chave fica guardada com a criptografia do Windows e não é mostrada de novo. |
| `config.access.field` | Chave da API |
| `config.access.field.new` | Nova chave |
| `config.access.field.show` | Mostrar o que estou digitando |
| `config.access.save` | Salvar chave |
| `config.access.change` | Trocar chave |
| `config.access.remove` | Remover chave |
| `config.access.invalid.spaces` | A chave não pode ter espaços. |
| `config.access.invalid.length` | A chave precisa ter entre 20 e 512 caracteres. |
| `config.access.saved` | Chave salva. |
| `config.access.changed` | Chave trocada. As próximas sessões usam a nova. |
| `config.access.removed` | Chave removida. |
| `config.access.removed.in-use` | Chave removida. {n, plural, one {# sessão em andamento continua} other {# sessões em andamento continuam}} com a chave anterior até terminar. |
| `config.access.cancelled` | A chave não mudou. |
| `config.access.encryption-unavailable` | A criptografia do Windows não está disponível agora, então a chave não foi salva. O {app} nunca guarda a chave sem criptografia. |
| `config.access.login-note` | Login do Claude Code e chave da API são as duas formas de acesso dos projetos iniciados pelo {app}. Você escolhe em cada Novo projeto. |
| `config.sound.mute` | Mudo |
| `config.sound.volume` | Volume geral |
| `config.sound.bus.ui` | Avisos |
| `config.sound.bus.ui.help` | Erro, precisa de você, onda concluída e projeto entregue. |
| `config.sound.bus.scene` | Sons da cena |
| `config.sound.bus.scene.help` | Teclado, passos e entrega de relatório. |
| `config.sound.bus.ambient` | Ambiente noturno |
| `config.sound.bus.ambient.help` | Um fundo calmo de sala à noite. Vem desligado. |
| `config.sound.bus.volume` | Volume de {barramento} |
| `config.sound.preview` | Ouvir |
| `config.sound.note.focus` | Os sons da cena e o ambiente silenciam quando a janela do {app} está fora de foco. Os avisos continuam. |
| `config.sound.note.windows` | Quando a notificação do Windows já toca som, o {app} não toca o dele. |
| `config.sound.note.replay` | No replay acima de 2×, só os avisos tocam. |
| `config.sound.muted-note` | O mudo geral está ligado: nenhum som toca. |
| `config.appearance.daynight` | Dia e noite na cena |
| `config.appearance.daynight.auto` | Automático pelo horário |
| `config.appearance.daynight.night` | Sempre noite |
| `config.appearance.daynight.day` | Sempre dia |
| `config.appearance.zoom` | Zoom padrão da cena |
| `config.appearance.zoom.auto` | Automático |
| `config.appearance.zoom.auto.help` | 2× numa tela 1080p; mais em telas maiores. |
| `config.appearance.zoom.value` | {n}× |
| `config.appearance.motion` | Movimento |
| `config.appearance.motion.system` | Seguir o sistema |
| `config.appearance.motion.reduce` | Reduzido |
| `config.appearance.motion.full` | Completo |
| `config.appearance.motion.help` | Reduzido tira o pulso, faz os personagens andarem com menos quadros e deixa as transições quase instantâneas. O som não muda. |
| `config.appearance.size` | Tamanho da interface |
| `config.appearance.size.100` | 100 % |
| `config.appearance.size.112` | 112,5 % |
| `config.appearance.size.125` | 125 % |
| `config.appearance.size.150` | 150 % |
| `config.appearance.theme` | Tema |
| `config.appearance.theme.only-dark` | Escuro. É o único tema desta versão. |
| `config.error.read` | Não deu para ler esta configuração. Tente de novo. |
| `config.error.retry` | Tentar de novo |

## 10. Acessibilidade

- Lista de seções = `nav` "Seções das configurações" (padrão/ampla) ou `tablist` (compacta).
- Cada seção tem `h2`; o status dos hooks é lido antes das ações.
- Sliders com `aria-valuetext` em porcentagem ("70 %"); switches com rótulo e estado.
- O campo da chave tem rótulo visível; o erro de validação fica associado; o botão "Mostrar o que estou digitando" é um
  `button` com `aria-pressed`.
- Ao terminar uma ação, o foco volta para o botão que a disparou (ou para o novo botão equivalente, ex.: de
  "Instalar" para "Desinstalar").

## 11. Movimento

Sem animação além dos estados de botão (`motion.duration.fast`) e do toast.

## 12. Som

Só as amostras de **Ouvir**.

## 13. Tokens

`card.*`, `tabs.*`, `nav-rail.item-active`, `button.primary.bg`, `button.secondary.bg`, `button.danger.bg`,
`input.*`, `control.*`, `banner.info-bg`, `banner.info-text`, `banner.info-border`, `banner.danger-bg`,
`color.feedback.success.soft.bg`, `color.feedback.info.soft.bg`, `color.feedback.warning.soft.bg`,
`color.feedback.danger.soft.bg`, `chip.height.md`, `typography.title-1`, `typography.title-2`, `typography.body`,
`typography.small`, `typography.mono`, `motion.duration.fast`, `color.focus.ring`.
