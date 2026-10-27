# Fluxos

| Versão | Data | Autor |
|---|---|---|
| 1.0 | 2026-10-27 | design-ux-ui (O0-DS-01.3) |

Cada fluxo tem o caminho feliz, os erros, o abandono e o retorno. Os nomes dos métodos e eventos são os do contrato
(`docs/contratos/ipc.md`, `docs/contratos/eventos.md`). "Nativo" = diálogo do Windows aberto pelo processo principal
(`confirmacoes.md`). Textos entre aspas são chaves de `microcopy.md`.

## F1 — Jornada 1: acompanhar uma execução externa

```mermaid
flowchart TD
  A["Você roda /techlead no app Claude ou no terminal"] --> B{"Hooks instalados?"}
  B -->|"não"| B1["Prédio vazio com aviso G4<br/>'Os hooks não estão instalados…'"] --> B2["Instalar hooks: F5"]
  B2 --> A
  B -->|"sim"| C{"O app está aberto?"}
  C -->|"não"| C1["Eventos vão para o spool"] --> C2["Ao abrir: faixa G6 'Lendo os eventos guardados…'"] --> D
  C -->|"sim"| D["onSessionsChanged: a janela da sessão acende na fachada<br/>e o cartão aparece no topo do prédio"]
  D --> E["Você abre o cartão"]
  E --> F["Escritório da sessão: o TechLead já está na sala dele"]
  F --> G["SubagentStart: o lead entra pela porta e anda até a mesa"]
  G --> H["Ferramentas viram balões: 'Lendo PLANO.md', 'Rodando testes'"]
  H --> I["Você clica num agente ou usa Tab + Enter"]
  I --> J["Painel do agente: tarefa, linha do tempo, relatório"]
  J --> K{"Sessão encerra?"}
  K -->|"SessionEnd"| L["Agentes saem; selo 'Sessão encerrada'; botão Rever"]
  K -->|"não"| H
  D -.->|"ingestão parada"| X1["Faixa G1 'A leitura de eventos parou…'<br/>cena congela com 'última novidade 21:40'"]
  X1 -.->|"volta a ler"| D
  F -.->|"abandono: Esc ou Prédio"| P["Volta ao prédio; a sessão segue ao vivo"]
```

## F2 — Jornada 2: intervir (mensagem, pausa, parada)

```mermaid
flowchart TD
  A["Você vê um agente no caminho errado"] --> B["Seleciona o agente na cena ou na lista"]
  B --> C["Painel do agente"]
  C --> D{"O que fazer?"}
  D -->|"Mandar mensagem"| M["F6 Mensagem"]
  D -->|"Pausar"| P["F7 Pausa"]
  D -->|"Parar"| S["F7 Parada com confirmação nativa"]
  M --> E{"Resolveu?"}
  P --> E
  E -->|"sim"| F["Retomar, se pausado"]
  E -->|"não"| S
  C -.->|"controle fora G3 ou hooks quebrados G2"| X["Botões desabilitados com o motivo<br/>'O controle das sessões externas está fora do ar'"]
  C -.->|"agente encerrou"| Y["Ações somem; 'Este agente já terminou.'"]
```

## F3 — Jornada 3: conduzir um projeto pelo app

```mermaid
flowchart TD
  A["Novo projeto"] --> B["F8 Novo projeto até a primeira permissão"]
  B --> C["Console: o TechLead faz o questionário em formulários"]
  C --> D["Você responde: answerQuestion"]
  D --> E["TechLead propõe o plano: cartão 'Aprovar o plano'"]
  E -->|"Aprovar"| F["Ondas começam; leads entram no escritório"]
  E -->|"Pedir mudanças"| C
  F --> G["Cartões de permissão no console e no prédio"]
  G -->|"Aprovar uma vez"| F
  G -->|"Negar"| F
  G -->|"Aprovar para a sessão"| G1["Nativo: aprovar para a sessão"] -->|"confirmado"| F
  G1 -->|"Cancelar"| G
  F --> H["Notificação do Windows: onda concluída"]
  H --> I{"Última onda?"}
  I -->|"não"| F
  I -->|"sim"| J["Projeto entregue! TechLead comemora; notificação"]
  C -.->|"você fecha o app"| K["Pedidos pendentes recebem deny ao fechar (SR-095)<br/>ao reabrir: sessão aparece como encerrada"]
  G -.->|"pedido expirou (REQUEST_EXPIRED)"| L["Cartão vira 'Este pedido expirou.' sem ações"]
```

## F4 — Jornada 4: revisar e mostrar

```mermaid
flowchart TD
  A["Histórico"] --> B["Lista de execuções por projeto"]
  B -->|"vazio"| B1["'Nenhuma execução terminada ainda.'"]
  B --> C["Escolhe uma execução"]
  C --> D["F9 Replay"]
  D --> E["Métricas da sessão: aba Métricas"]
  E --> F["Gargalos: mais lentos, mais correções, onde travou"]
  F --> G["Clique num gargalo leva ao instante na linha do tempo do replay"]
```

## F5 — Primeiro uso: instalar os hooks

```mermaid
flowchart TD
  A["App abre pela primeira vez"] --> B["getHooksStatus"]
  B -->|"installed"| Z["Prédio normal"]
  B -->|"not_installed"| C["Prédio vazio + faixa G4 + cartão de boas-vindas<br/>'Para ver as sessões do Claude Code aqui, instale os hooks.'"]
  C --> D["Botão Instalar hooks → Configurações > Hooks"]
  D --> E["Tela de hooks explica o que muda e mostra o aviso REC-24d"]
  E --> F["Botão Instalar hooks → installHooks"]
  F --> G["Nativo: instalar hooks, com o diff das entradas"]
  G -->|"Cancelar"| E1["'Instalação cancelada. Nada mudou no settings.json.'"] --> E
  G -->|"Instalar hooks"| H{"Resultado"}
  H -->|"installed"| I["'Hooks instalados. Backup do settings.json criado.'<br/>status vira Instalado e íntegro"]
  I --> J["Faixa some; prédio espera sessões<br/>'Rode /techlead no Claude ou comece um Novo projeto.'"]
  H -->|"OPERATION_IN_PROGRESS"| K["'Já existe uma operação em andamento…'"] --> E
  H -->|"outro erro"| L["Toast com o título do erro + 'Tentar de novo'"] --> E
  C -.->|"dispensar"| M["Faixa some até reabrir o app; o cartão continua no vazio"]
```

## F6 — Mandar mensagem a um agente

```mermaid
stateDiagram-v2
  [*] --> Rascunho: você digita (contador até 8.000)
  Rascunho --> Rascunho: mais de 8.000 → botão desabilitado + 'Passou de 8.000 caracteres'
  Rascunho --> Enviando: Mandar (Ctrl+Enter)
  Enviando --> NaFila: sendMessage → queued
  Enviando --> Rascunho: RATE_LIMITED ('Você mandou 10 mensagens neste minuto…') ou erro (texto preservado)
  Enviando --> Falhou: AGENT_ENDED / SESSION_NOT_FOUND
  NaFila --> Entregue: onMessageStatus delivered
  NaFila --> Falhou: failed (agent_ended, session_ended, block_too_large, cancelled)
  Entregue --> NaoConfirmada: unconfirmed (tool_use_id não apareceu em 60 s)
  NaFila --> NaoConfirmada: unconfirmed
  NaoConfirmada --> Rascunho: 'Mandar de novo' recoloca o SEU texto no campo
  Falhou --> Rascunho: 'Mandar de novo' (se o agente ainda existe)
  Entregue --> [*]
  Falhou --> [*]
```

- O campo limpa quando a mensagem entra na fila; o texto fica no item da lista "Mensagens" do painel, com o status.
- "Chega na próxima ação do agente": se ele está só pensando, a mensagem espera (premissa P6).
- Hospedada: a entrega é imediata pelo `streamInput` (status vai direto a `delivered`).

## F7 — Pausar, retomar e parar

```mermaid
flowchart TD
  A["Pausar"] --> B["pauseAgent → status paused, maxPauseMs, expiresAt"]
  B --> C["Contador 'Pausado · libera sozinho em 9 min 30 s'<br/>na cena: pose pausado + ícone"]
  C --> D{"Antes de expirar"}
  D -->|"você retoma"| E["resumeAgent → running<br/>'Retomado.'"]
  D -->|"falta 1 min"| F["Aviso: 'A pausa libera sozinha em 1 min. Parar o agente?'<br/>[Parar agente] [Continuar pausado até liberar]"]
  F --> G{"Expirou"}
  G --> H["'Pausa liberada automaticamente. O agente seguiu.'<br/>toast + linha na trilha"]
  D -->|"você para"| S
  A -.->|"RATE_LIMITED"| R["'Muitas ações em pouco tempo…'"]
  S["Parar"] --> T["stopAgent → Nativo: parar agente"]
  T -->|"Cancelar"| U["outcome cancelled: nada muda; foco volta ao botão Parar"]
  T -->|"Parar agente"| V{"outcome"}
  V -->|"stopping"| W["'Parando…' até o fim confirmado"]
  V -->|"stopped"| X["Estado parado: pose de pé + ícone; 'Parado. Ele não retoma sozinho.'"]
  W --> X
  X --> Y["O estado parado sobrevive ao reinício do app (SR-038)"]
```

Parar a **sessão** inteira (menu do HUD ou do console) segue o mesmo caminho com `stopSession` e o diálogo nativo
"Parar a sessão?".

## F8 — Novo projeto até a primeira permissão

```mermaid
flowchart TD
  A["Novo projeto"] --> B["Escolher pasta → pickProjectFolder"]
  B -->|"cancelled"| A
  B -->|"FOLDER_NOT_ALLOWED"| B1["'Esta pasta não pode ser usada…' + motivo"] --> A
  B -->|"picked + warnings"| C["Pasta escolhida; avisos de Desktop/Documentos"]
  C --> D["Acesso: login do Claude Code ou chave da API"]
  D -->|"chave escolhida e getApiKeyStatus = false"| D1["'A chave da API não está configurada.'<br/>Configurar chave → Configurações > Acesso"] --> D
  D --> E["Modo de permissão: Padrão marcado"]
  E -->|"Aceitar edições ou Automático"| E1["Aviso do efeito na tela; o diálogo nativo vem ao iniciar"]
  E --> F["Descrição do projeto"]
  F --> G{"A pasta tem settings/hooks/MCP/skills/agentes?"}
  G -->|"sim"| H["Pré-voo: o que foi encontrado<br/>Padrão: não carregar"]
  H -->|"Carregar"| H1["loadProjectSettings true"]
  H -->|"Não carregar"| I
  H1 --> I
  G -->|"não"| I["Começar com o TechLead → createHostedSession"]
  I --> J{"Precisa de nativo?"}
  J -->|"modo permissivo e/ou carregar settings"| K["Nativo: iniciar com …"]
  K -->|"Cancelar"| F
  J -->|"não"| L
  K -->|"Iniciar"| L["outcome created: abre o Console<br/>'Iniciando o TechLead…'"]
  L --> M["system/init: sessionId chega; o escritório acende"]
  M --> N["Primeiro AskUserQuestion: formulário no console"]
  N --> O["Primeira permissão: cartão; o botão Aprovar habilita em 700 ms"]
  I -.->|"API_KEY_NOT_CONFIGURED"| D1
  I -.->|"PERMISSION_MODE_NOT_ALLOWED"| E
  I -.->|"HOST_UNAVAILABLE"| P["'O serviço que roda as sessões não respondeu…' + Tentar de novo"]
```

## F9 — Replay

```mermaid
flowchart TD
  A["Histórico ou botão Rever"] --> B["Abrir execução"]
  B --> C["Carregando: getReplaySnapshots + getSessionTimeline em páginas<br/>'Carregando 20.412 eventos…'"]
  C -->|"erro"| C1["'Não deu para abrir esta execução…' + Tentar de novo / Voltar"]
  C --> D["Cena em modo replay: selo Replay, controles de agente desligados"]
  D --> E["Tocar 1×; mudar velocidade 0,5×–16×"]
  E --> F["Clique num marcador ou [ ] : pula para o evento"]
  F --> G["Seek: snapshot mais próximo + delta; ≤ 200 ms"]
  G --> E
  E --> H{"Fim"}
  H --> I["Pausa no fim; 'Fim da execução' + Voltar ao início"]
  D -.->|"sessão ainda ao vivo"| J["Replay até o último evento; 'Ir para o ao vivo'"]
```

## F10 — Apagar o histórico de um projeto

```mermaid
flowchart TD
  A["Métricas do projeto ou menu do projeto no prédio: Apagar histórico"] --> B{"Sessão ativa no projeto?"}
  B -->|"sim"| B1["Botão desabilitado: 'Pare as sessões ativas antes de apagar.'"]
  B -->|"não"| C["deleteProject → Nativo: apagar histórico, com nome e tamanho e aviso REC-24d"]
  C -->|"Cancelar"| D["Nada muda; foco volta ao botão"]
  C -->|"Apagar histórico"| E["'Apagando…'"] --> F{"Resultado"}
  F -->|"deleted"| G["Projeto some do prédio e das métricas<br/>'Histórico de #quot;loja#quot; apagado deste computador.'"]
  F -->|"NOT_FOUND"| H["'Este projeto já não existe.'"] --> G
  F -->|"erro"| I["Toast com o erro + 'Tentar de novo'"]
```

## F11 — Clique numa notificação do Windows

```mermaid
flowchart TD
  A["Notificação: 'O TechLead precisa de você' / 'Onda concluída' / 'Erro' / 'Projeto entregue'"] --> B["Clique"]
  B --> C["O main foca a janela e emite onOpenSession com o id interno"]
  C --> D{"Sessão existe?"}
  D -->|"sim, hospedada com pedido"| E["Abre o Console com o cartão pendente em foco"]
  D -->|"sim, externa"| F["Abre o Escritório com o agente que precisa de você selecionado"]
  D -->|"não (apagada)"| G["Prédio + toast 'Esta sessão não existe mais.'"]
  A -.->|"ignorada"| H["Fica na central de notificações; o contador da barra de título continua"]
```
