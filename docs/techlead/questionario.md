# Questionário — Escritório (visualizador e controle do time de agentes)

Data: 2026-10-27 · Conduzido por: techlead · Total: 22 perguntas (produto médio: web local + servidor local + desktop)

Pedido inicial: app Next.js local que mostra, em pixel art isométrica, os agentes do time (techlead, 8 leads,
24 subagentes) trabalhando ao vivo via hooks do Claude Code, e permite interagir com eles.

| # | Bloco | Pergunta | Resposta | Implicação no plano |
|---|---|---|---|---|
| 1 | A1 | Além do escritório ao vivo, o que entra? | Painel do agente · Replay de execuções · Métricas (modo demo **não** foi escolhido) | Três módulos além da cena. Modo demo vira só um gerador de eventos interno para testes e desenvolvimento, sem destaque na interface. |
| 2 | A2 | Objetivo nº 1 | "Os 3": acompanhar e entender · controlar o time pelo app · mostrar o time para outros | O app é observabilidade + console de controle + vitrine. O acabamento visual é requisito, não enfeite. |
| 3 | B1 | Interações com os agentes | Mandar mensagem a um agente · Parar ou pausar · Responder ao TechLead pelo app · Iniciar projetos pelo app | Precisa de duas vias de controle: hooks bidirecionais para sessões externas e sessão hospedada pelo app (Agent SDK) para controle total. |
| 4 | A3 | Público | Só você, nesta máquina | Sem login nem multiusuário. Tudo local. |
| 5 | B (arq.) | Quais sessões mostrar e controlar? | As duas: externas (app Claude/terminal) e iniciadas pelo app | Coletor de hooks global para todas as sessões, mais sessões hospedadas com controle total. As externas recebem mensagem, pausa e parada via hooks. |
| 6 | F2/G | Como as sessões do app acessam o Claude? | Permitir as duas: Claude Code logado (plano) e chave da API | Seletor de autenticação por sessão. A chave da API não fica em arquivo de texto. |
| 7 | D | Estilo de arte | Pixel art isométrica original | Motor isométrico com sprites gerados em código. Arte original, nenhum asset de terceiros. |
| 8 | J4 | Pasta do projeto | `Desktop\AGENTES\escritorio` | Raiz do repositório. Fica fora do `install.ps1` do time. |
| 9 | D4 | Detalhes de vida | Personagem único por agente · Andar e entregar relatório · Sons · Dia/noite pelo horário | 33 personagens únicos com crachá, pathfinding no grid, áudio com mudo e iluminação por horário. |
| 10 | E1 | Quanto histórico guardar | Tudo, por projeto | Banco local persistente (SQLite) com retenção ilimitada e índice por projeto e sessão. |
| 11 | G | O que gravar das ações | Tudo, com segredos mascarados | Mascaramento de segredos no coletor, antes de gravar. Teste de mascaramento obrigatório. |
| 12 | F1 | Sessões simultâneas | Várias sessões e projetos | Uma visão "prédio" com todas as sessões e um escritório por sessão. Coletor concorrente. |
| 13 | F2 | Como abrir no dia a dia | App desktop instalável | Empacotamento desktop com instalador Windows. |
| 14 | G2 | Quem aprova ações nas sessões do app | Escolher ao iniciar o projeto | Modo de permissão escolhido ao criar a sessão (aprovar pelo app, aceitar edições, automático). Os cartões de aprovação no app são obrigatórios. |
| 15 | J1 | O que pesa mais | Qualidade, robustez **e** velocidade de entrega juntos | Pirâmide de testes padrão, gates completos e ondas enxutas e paralelas. Sem gold plating. |
| 16 | J2 | Autorizações | Commits locais por onda · Instalar pacotes npm · Instalar hooks globais (com backup) · "Praticamente tudo que não envolva apagar algo do meu servidor principal na hora de p[rodução]" | Autonomia ampla no ambiente local. Exclusões de dados do usuário e qualquer ação em servidor ou produção continuam pedindo confirmação. Push/PR: não há remoto, então não se aplica. |
| 17 | F2 | Tecnologia desktop | Electron | Electron com o Next.js empacotado e o processo principal em Node rodando coletor, SDK e banco. |
| 18 | E2 | Métricas | Tempo por tarefa e onda · Tokens e uso por agente · Ações e erros · Gargalos | Tokens lidos dos transcripts ou das mensagens do SDK. Agregações por agente, lead, onda e projeto. |
| 19 | G1 | Proteções | Confirmar ações destrutivas | Confirmação obrigatória para parar agente e apagar histórico. Baseline do time mantido mesmo sem ter sido pedido (ver premissas): servidor só em 127.0.0.1, token local e chave no cofre do sistema. |
| 20 | J | Notificações do Windows | TechLead precisa de você · Onda concluída · Erro ou bloqueio · Projeto entregue | Notificações nativas do Electron com clique que abre a sessão certa. |
| 21 | D1 | Identidade do app | Criar do zero | lead-design cria nome final, logo, ícone do app e paleta. |
| 22 | D3 | Tema da interface | Escuro aconchegante | Tokens dark-first em tons quentes. Contraste AA mesmo no escuro. |

## Premissas registradas (lacunas não críticas)

- P1 — Interface e textos em PT-BR. Código em inglês (PADROES-TECNICOS).
- P2 — Só Windows 11 na v1 (a máquina do usuário). O código evita APIs exclusivas de Windows onde possível.
- P3 — Instalador sem assinatura de código: o Windows SmartScreen vai avisar na primeira instalação. Assinatura fica para o backlog.
- P4 — Baseline de segurança aplicado mesmo sem pedido explícito, por ser padrão do time:
  - servidor HTTP/WS só em `127.0.0.1`, com token local por instalação;
  - chave da API no cofre do sistema via `safeStorage` do Electron;
  - mascaramento de segredos.
- P5 — Em sessões externas (abertas no app Claude ou no terminal), as perguntas do `AskUserQuestion` aparecem no Escritório, mas são respondidas na própria sessão. Responder pelo app vale para as sessões iniciadas pelo Escritório. A viabilidade de responder também nas externas será investigada no spike O0-BE-01.
- P6 — A entrega de mensagem a um agente de sessão externa acontece no próximo passo de ferramenta dele (via hook). Se o agente estiver só pensando, a mensagem espera.
- P7 — "Pausar" um agente de sessão externa segura o próximo passo dele num hook até você retomar. O tempo máximo é limitado pelo timeout do hook. Ao estourar, ele segue e o app avisa.
- P8 — Tokens: o Claude Code informa uso por mensagem nos transcripts e no SDK. Quando um dado não existir, a métrica mostra "indisponível", nunca uma estimativa disfarçada.
- P9 — Sem repositório remoto, CI na nuvem ou deploy: a verificação roda por scripts locais (`pnpm verify`).
- P10 — Gerador de eventos sintéticos (fixtures/replay de exemplo) existe para desenvolvimento e testes E2E, mas não como "modo demo" de produto.
