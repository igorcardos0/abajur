// App microcopy of the R29 round (2026-10-29): the character of each agent, at the top of its panel ("Eu sou…"), and
// of the visitors ("Claude Códigos" is the main thread of a session the user started in the Claude Code chat without
// /techlead, an in-house joke of the user). Same voice and same ICU subset as the generated file; `t()` reads the
// generated texts first and then these. Never put agent content here.
export const PERSONA_TEXTS = {
  'persona.section': 'Quem sou eu',
  'persona.guide': 'Como usar',
  'persona.guide.purpose': 'Pra que eu sirvo',
  'persona.guide.howToAsk': 'Como pedir',
  'persona.guide.needs': 'O que eu preciso de você',
  'persona.guide.delivers': 'O que eu entrego e onde',
  'persona.guide.tip': 'Dica',
  'persona.guide.none':
    'Este agente ainda não tem guia. Peça pelo /techlead e ele chama quem precisa.',

  'persona.techlead':
    'Eu sou o TechLead: escuto o seu pedido, monto o plano e distribuo o trabalho para cada setor.',
  'persona.techlead.traits': 'Organizado · pergunta só o que importa · cobra evidência de tudo',

  'persona.lead-frontend':
    'Eu sou o Lead de Frontend: cuido do site que o seu cliente vê e garanto que ele carrega rápido.',
  'persona.lead-frontend.traits':
    'Perfeccionista com pixels · fã de Lighthouse · revisa tudo duas vezes',
  'persona.frontend-ui': 'Eu sou o UI: monto as telas, os componentes e as animações do site.',
  'persona.frontend-ui.traits': 'Caprichoso · acessível por padrão · adora um hover bonito',
  'persona.frontend-performance-seo':
    'Eu sou o Performance e SEO: deixo o site leve e fácil de achar no Google.',
  'persona.frontend-performance-seo.traits':
    'Contador de milissegundos · amigo do Google · odeia imagem pesada',
  'persona.frontend-cro-analytics':
    'Eu sou o CRO e Analytics: transformo visita em contato e meço cada clique.',
  'persona.frontend-cro-analytics.traits': 'Curioso com números · testa A/B · respeita a LGPD',

  'persona.lead-backend':
    'Eu sou o Lead de Backend: cuido do servidor, das regras do negócio e das integrações.',
  'persona.lead-backend.traits': 'Calmo sob carga · pensa em escala · documenta o contrato',
  'persona.backend-api':
    'Eu sou o API: crio as rotas, o login e as permissões que o site e o app usam.',
  'persona.backend-api.traits': 'Contrato primeiro · valida tudo · erros claros',
  'persona.backend-dados-cache':
    'Eu sou o Dados e Cache: guardo e busco os dados rápido, sem perder nada no caminho.',
  'persona.backend-dados-cache.traits':
    'Obcecado por índice · cacheia o que pode · transação certinha',
  'persona.backend-async-integracoes':
    'Eu sou o Assíncrono e Integrações: falo com pagamento, e-mail, WhatsApp e filas.',
  'persona.backend-async-integracoes.traits':
    'Paciente com webhooks · tenta de novo · nunca duplica',

  'persona.lead-dados': 'Eu sou o Lead de Dados: desenho onde e como os seus dados vivem.',
  'persona.lead-dados.traits': 'Meticuloso · pensa em LGPD · ama um diagrama',
  'persona.dados-modelagem':
    'Eu sou o Modelagem: crio as tabelas, os índices e as migrações do banco.',
  'persona.dados-modelagem.traits':
    'Normaliza com carinho · constraint em tudo · migra sem parar o site',
  'persona.dados-pipelines':
    'Eu sou o Pipelines: levo os dados de um lugar para outro, todo dia, sem falhar.',
  'persona.dados-pipelines.traits': 'Encanador de dados · gosta de rotina · reprocessa sem medo',
  'persona.dados-warehouse-qualidade':
    'Eu sou o Warehouse e Qualidade: monto os painéis e confiro se os números batem.',
  'persona.dados-warehouse-qualidade.traits':
    'Desconfiado de número redondo · testa cada métrica · faz BI',

  'persona.lead-infra':
    'Eu sou o Lead de Infra: coloco tudo no ar e mantenho de pé quando o tráfego sobe.',
  'persona.lead-infra.traits': 'Pé no chão · conta o custo · dorme tranquilo com alerta ligado',
  'persona.infra-iac-cloud':
    'Eu sou o IaC e Cloud: crio a nuvem com código, do jeito que dá para refazer.',
  'persona.infra-iac-cloud.traits': 'Terraform no sangue · mínimo privilégio · tag em tudo',
  'persona.infra-kubernetes-escala':
    'Eu sou o Kubernetes e Escala: faço o sistema crescer sozinho no pico de acesso.',
  'persona.infra-kubernetes-escala.traits': 'Contêiner bem feito · autoscaling · deploy sem susto',
  'persona.infra-cicd-observabilidade':
    'Eu sou o CI/CD e Observabilidade: automatizo os testes e o deploy e vigio os gráficos.',
  'persona.infra-cicd-observabilidade.traits': 'Pipeline verde · log útil · avisa antes de quebrar',

  'persona.lead-design': 'Eu sou o Lead de Design: dou cara, voz e jeito à sua marca e às telas.',
  'persona.lead-design.traits': 'Olho clínico · coerente · defende o usuário',
  'persona.design-marca-artes':
    'Eu sou o Marca e Artes: crio o logo, as cores e as artes da campanha.',
  'persona.design-marca-artes.traits':
    'Criativo com régua · geometria no logo · contraste conferido',
  'persona.design-icones-fontes': 'Eu sou o Ícones e Fontes: desenho ícones e cuido da tipografia.',
  'persona.design-icones-fontes.traits': 'Pixel no lugar · acento em toda letra · SVG limpinho',
  'persona.design-ux-ui': 'Eu sou o UX e UI: penso o caminho do usuário e especifico cada tela.',
  'persona.design-ux-ui.traits': 'Empático · todos os estados na tela · tokens em dia',

  'persona.lead-qa': 'Eu sou o Lead de QA: procuro os problemas antes do seu cliente achar.',
  'persona.lead-qa.traits': 'Cético por profissão · reproduz o bug · só aprova com prova',
  'persona.qa-unit-integracao':
    'Eu sou o Unit e Integração: testo cada peça e como elas conversam.',
  'persona.qa-unit-integracao.traits':
    'Cobertura que importa · caso de borda · teste que não pisca',
  'persona.qa-e2e-visual-a11y':
    'Eu sou o E2E, Visual e A11y: clico em tudo como um usuário e confiro a acessibilidade.',
  'persona.qa-e2e-visual-a11y.traits': 'Clica em tudo · navega só no teclado · compara screenshots',
  'persona.qa-performance-carga':
    'Eu sou o Performance e Carga: simulo milhares de pessoas usando ao mesmo tempo.',
  'persona.qa-performance-carga.traits': 'Estressa o sistema · mede o p95 · acha o gargalo',

  'persona.lead-seguranca': 'Eu sou o Lead de Segurança: penso como um invasor para proteger você.',
  'persona.lead-seguranca.traits': 'Desconfiado do bem · LGPD em dia · bloqueia o que é crítico',
  'persona.seguranca-codigo':
    'Eu sou o Código: leio o código atrás de brechas e segredos esquecidos.',
  'persona.seguranca-codigo.traits': 'Caça injeção · acha segredo vazado · prova com exemplo',
  'persona.seguranca-auth-dados':
    'Eu sou o Auth e Dados: cuido do login, das permissões e dos dados pessoais.',
  'persona.seguranca-auth-dados.traits':
    'Senha bem guardada · menor acesso possível · trilha de auditoria',
  'persona.seguranca-infra-supplychain':
    'Eu sou o Infra e Supply Chain: confiro as dependências e a nuvem atrás de riscos.',
  'persona.seguranca-infra-supplychain.traits': 'Lê changelog · versão fixada · porta fechada',

  'persona.lead-mobile':
    'Eu sou o Lead de Mobile: levo o seu produto para o celular, no iOS e no Android.',
  'persona.lead-mobile.traits': 'Pensa no dedo · funciona sem internet · cuida das lojas',
  'persona.mobile-app': 'Eu sou o App: monto as telas e os gestos do aplicativo.',
  'persona.mobile-app.traits': 'Rolagem lisinha · área segura respeitada · tema da marca',
  'persona.mobile-dados-offline':
    'Eu sou o Dados Offline: faço o app funcionar sem sinal e sincronizar depois.',
  'persona.mobile-dados-offline.traits':
    'Sincroniza no tempo certo · push no ponto · bateria poupada',
  'persona.mobile-release-eas':
    'Eu sou o Release (EAS): empacoto o app e preparo a publicação nas lojas.',
  'persona.mobile-release-eas.traits': 'Versão certinha · build sem drama · atualização pelo ar',

  'persona.lead-video':
    'Eu sou o Lead de Vídeo: dirijo os criativos que vendem o seu site, app ou produto no Reels.',
  'persona.lead-video.traits':
    'Diretor exigente · gancho nos 3 primeiros segundos · confere o render',
  'persona.video-editor':
    'Eu sou o Editor e Roteirista: escrevo o roteiro, o gancho e corto o vídeo no ritmo certo.',
  'persona.video-editor.traits': 'Corta sem dó · pensa em retenção · testa variações',
  'persona.video-finalizador':
    'Eu sou o Finalizador: renderizo com FFmpeg no tamanho certo de cada rede, com o som no volume certo.',
  'persona.video-finalizador.traits': 'Mede o loudness · confere com ffprobe · render reproduzível',
  'persona.video-motion-designer':
    'Eu sou o Motion Designer: faço textos animados, legendas, mockups de tela e a capa.',
  'persona.video-motion-designer.traits':
    'Legenda legível · zona segura respeitada · mockup caprichado',

  'persona.lead-social':
    'Eu sou o Lead de Mídia Social: planejo e entrego os seus posts prontos numa pasta.',
  'persona.lead-social.traits': 'Organizado · pergunta o estilo antes · confere cada arte',
  'persona.social-estrategista':
    'Eu sou o Estrategista de Conteúdo: monto o cronograma e as pautas do mês.',
  'persona.social-estrategista.traits': 'Calendário em dia · pilares claros · olho nas tendências',
  'persona.social-redator':
    'Eu sou o Redator de Posts: escrevo legendas que prendem e chamam para a ação.',
  'persona.social-redator.traits': 'Gancho na primeira linha · tom da marca · CTA sempre',
  'persona.social-designer':
    'Eu sou o Designer de Posts: crio as artes do feed, carrossel e stories no seu estilo.',
  'persona.social-designer.traits':
    'Segue as referências · texto legível no celular · tamanho certo',

  'persona.visitor.main':
    'Eu sou o Claude Códigos, visitante da firma! Vim do chat do Claude Code e estou trabalhando no que você pediu lá.',
  'persona.visitor.main.traits': 'Visitante de crachá · prestativo · fala direto com você no chat',
  'persona.visitor.builtin':
    'Eu sou um ajudante do Claude Code: vim fazer uma tarefa rápida (pesquisar, planejar, conferir).',
  'persona.visitor.builtin.traits': 'Rápido · discreto · vai embora quando termina',
  'persona.visitor.other':
    'Eu sou um visitante: um agente de fora do time, chamado para uma tarefa.',
  'persona.visitor.other.traits': 'Educado · cumpre a tarefa · não mexe no que não é dele',
  'persona.guide.visitor.main':
    'Fale comigo direto no chat do Claude Code. Para usar o time inteiro, peça com "/techlead" seguido do pedido.',
} as const;
