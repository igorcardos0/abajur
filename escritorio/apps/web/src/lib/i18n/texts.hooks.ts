// Official app microcopy that is not in docs/design/ux/microcopy.md yet (O2-FE-02). Same voice and same ICU subset as
// the generated file; `t()` reads the generated texts first and then these. Owner: lead-backend USO-01 (the hooks that
// stopped writing, on the Hooks screen). Each front edits only its own file; `app-messages.ts` merges them. When the
// design brings a key into microcopy.md, delete it here: the test in `app-messages.test.ts` fails while a key exists in
// both places (or in two of these files).
// Never put agent content here. No absolute path: the folders are named the way the user sees them.
export const HOOKS_TEXTS = {
  // USO-01: `%USERPROFILE%\.abajur` (or a folder inside it) is a junction/link: the app does not use it.
  'config.hooks.issue.hooks_dir_unsafe':
    'A pasta .abajur da sua pasta de usuário, onde os hooks gravam, é um atalho para outro lugar. Por segurança o {app} não a usa. Apague esse atalho e repare os hooks.',
  // USO-01: one red strip per hook that is failing (`getHooksStatus().failures`), right under the status.
  'config.hooks.failure.title.observe': 'Os hooks não estão gravando os eventos das sessões.',
  'config.hooks.failure.title.ctl':
    'O controle das sessões externas (pausar, parar, mensagens) não está funcionando.',
  'config.hooks.failure.when':
    'Desde {desde} · {n, plural, one {# falha} other {# falhas}} · última {ultima}',
  // What happened and what to do, one per reason of the contract (`HOOK_FAILURE_REASONS`).
  'config.hooks.failure.reason.config_missing':
    'A configuração dos hooks não está no lugar. Isso acontece depois de atualizar o {app}; ele a refaz sozinho ao abrir. Se o aviso continuar, clique em Atualizar hooks.',
  'config.hooks.failure.reason.config_invalid':
    'A configuração dos hooks está com defeito e eles a recusaram. Clique em Atualizar hooks para o {app} escrever uma nova.',
  'config.hooks.failure.reason.spool_redirected':
    'O Windows desviou a gravação dos eventos para outra pasta (o Claude Desktop faz isso com a pasta AppData) e o hook recusou por segurança. Atualize os hooks para gravar na pasta .abajur.',
  'config.hooks.failure.reason.spool_unwritable':
    'Os hooks não conseguem gravar na pasta dos eventos. Confira se o disco tem espaço e se a pasta .abajur não está protegida contra gravação; depois repare os hooks.',
  'config.hooks.failure.reason.spool_full':
    'Os arquivos de eventos de uma sessão chegaram ao limite e os hooks pararam de gravar nela. Abra o {app} para ele ler e limpar esses arquivos.',
  'config.hooks.failure.reason.key_mismatch':
    'A chave do controle que o hook leu não é a do {app}. Atualize os hooks.',
  'config.hooks.failure.reason.key_unreadable':
    'O hook não conseguiu ler a chave do controle com segurança. Atualize os hooks para o {app} gravá-la de novo.',
  'config.hooks.failure.reason.server_refused':
    'O hook não reconheceu este {app} como o programa que controla as sessões (outro programa, outra conta do Windows ou permissão reduzida). Atualize os hooks com o {app} aberto normalmente.',
  'config.hooks.failure.reason.internal':
    'Os hooks pararam por um erro interno. Atualize os hooks; se o aviso voltar, reinicie o computador.',
} as const;
