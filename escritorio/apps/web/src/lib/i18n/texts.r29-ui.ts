// App microcopy of the R29 round (2026-10-29): question card shortcuts and the type of project of "Novo projeto". Same
// voice and same ICU subset as the generated file; `t()` reads the generated texts first and then these. `app-messages.ts`
// merges the parts, and the test in `app-messages.test.ts` fails while a key exists in two places. Never put agent
// content here.
export const R29_UI_TEXTS = {
  'console.question.accept-recommended': 'Aceitar recomendadas',
  'console.question.accept-recommended.help':
    'Responde cada pergunta com a opção marcada como recomendada (sem marca, a primeira).',
  'console.question.let-agent-decide': 'Deixar o agente decidir',
  'console.question.let-agent-decide.help':
    'O agente escolhe pelo recomendado e segue sem perguntar de novo.',
  'console.question.let-agent-decide.answer':
    'Decida você: escolha a opção recomendada, ou a melhor para o projeto, e siga sem me perguntar de novo.',
  'novo.kind.legend': 'Tipo de projeto',
  'novo.kind.required': 'Escolha o tipo de projeto para começar.',
  'novo.kind.app': 'Aplicativo',
  'novo.kind.app.help': 'App para iOS e Android.',
  'novo.kind.site': 'Site ou landing page',
  'novo.kind.site.help': 'Mais direto, time enxuto.',
  'novo.kind.sistema-web': 'Sistema web',
  'novo.kind.sistema-web.help': 'Painel, área logada, API e banco.',
  'novo.kind.sistema-windows': 'Sistema para Windows',
  'novo.kind.sistema-windows.help': 'Programa de computador com instalador.',
  'novo.kind.design': 'Design ou marca',
  'novo.kind.design.help': 'Logo, identidade visual, artes.',
  'novo.kind.video': 'Vídeo',
  'novo.kind.video.help': 'Criativos para Reels, Instagram, Shorts e YouTube.',
  'novo.kind.social': 'Mídia social',
  'novo.kind.social.help': 'Posts, carrosséis e stories prontos numa pasta.',
  'novo.kind.outro': 'Outro',
  'novo.kind.outro.help': 'O TechLead monta o time pelo pedido.',
  'novo.video.format.legend': 'Formato do vídeo',
  'novo.video.format.reels': 'Reels (Instagram, 9:16)',
  'novo.video.format.feed': 'Feed do Instagram (4:5)',
  'novo.video.format.stories': 'Stories (9:16)',
  'novo.video.format.shorts': 'Shorts (YouTube, 9:16)',
  'novo.video.format.youtube': 'YouTube (16:9)',
  'novo.video.source.legend': 'Ponto de partida',
  'novo.video.source.bruto': 'Tenho o vídeo bruto (na pasta do projeto)',
  'novo.video.source.prompt': 'Do zero, por prompt',
  'novo.video.required': 'Escolha o formato e o ponto de partida do vídeo.',
  'novo.preflight.other': 'Outras configurações ({n})',
} as const;
