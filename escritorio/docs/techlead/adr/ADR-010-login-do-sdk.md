# ADR-010: Autenticação das sessões hospedadas pelo Agent SDK
Status: aceito · Data: 2026-10-28 · Decisor: usuário (via techlead)

## Contexto
- O spike O0-BE-01 (item f) provou que o Agent SDK no Windows funciona com o login do Claude Code já instalado (`apiKeySource=none`), inclusive num `utilityProcess` do Electron.
- A documentação oficial do SDK diz que produtos de terceiros não devem oferecer o login do claude.ai sem aprovação da Anthropic e recomenda a chave de API.
- O Abajur é de uso pessoal do usuário, nesta máquina, e não é distribuído (premissa do questionário).

## Decisão
Oferecer os dois modos no "Novo projeto":
- **Chave de API**, o padrão recomendado pela documentação. A chave fica no `safeStorage`, nunca é devolvida à UI e só é definida com confirmação nativa.
- **Login do Claude Code**, marcado como "uso pessoal". A tela mostra um aviso fixo: este modo usa a conta do Claude Code desta máquina, é para uso pessoal e não é para distribuir o app.

O techlead revê esta decisão se o app um dia for distribuído.

## Consequências
- O host de sessões (O2-BE-03a) implementa os dois caminhos. O modo login usa o CLI embutido do SDK, ou o `claude` instalado via `pathToClaudeCodeExecutable`, com `settingSources: ["user"]` e `strictMcpConfig: true` (ADR-009).
- A UX do Novo projeto ganha o aviso, a ser feito pelo frontend na O2-FE-02.
