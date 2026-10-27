# ADR-004: Sessões hospedadas pelo Claude Agent SDK

- Status: Proposto (validar no spike O0-BE-01, itens f e g) · Data: 2026-10-27

## Contexto
O usuário quer iniciar projetos pelo app e responder ao TechLead ali mesmo: questionário, aprovação e permissões. Ele também quer escolher entre o login do Claude Code e a chave da API.

## Decisão
Usar `@anthropic-ai/claude-agent-sdk` num `utilityProcess` do Electron.

- **Sessão:**
  - `settingSources: ["user", "project"]`, para carregar o time global e o skill `/techlead`;
  - `cwd` igual à pasta escolhida;
  - prompt em streaming input, para mensagens e `interrupt`;
  - `permissionMode` escolhido ao criar a sessão.
- **Interação:** `canUseTool` encaminha as permissões e o `AskUserQuestion` para cartões e formulários no app.
- **Autenticação:**
  - "Login do Claude Code": usa o executável e as credenciais do Claude Code instalado (`pathToClaudeCodeExecutable`, se necessário);
  - "API key": a chave fica guardada com `safeStorage` e é passada só pelo `env` do processo filho.
- **Eventos:** os eventos do SDK entram no mesmo pipeline dos hooks.

## Alternativas
- **`claude -p` em stream-json manualmente.** Plano B, se o SDK falhar no Windows.
- **Só sessões externas.** Rejeitado pelo usuário.

## Consequências
- Controle total das sessões hospedadas.
- Dependência da compatibilidade do SDK com o login do Claude Code. É o risco nº 1, e os planos B e C estão no PLANO §17.
