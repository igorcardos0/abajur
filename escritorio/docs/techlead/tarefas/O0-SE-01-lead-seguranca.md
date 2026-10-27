# Tarefa O0-SE-01: Threat model e requisitos de segurança
Para: lead-seguranca | De: techlead | Onda: 0 | Tipo: ESPECIFICACAO

## Contexto
O Escritório é um app desktop Electron + Next.js, local e de usuário único, que observa e controla sessões do Claude Code.
- Raiz: `C:\Users\igord\Desktop\AGENTES\escritorio`.
- Plano: `docs/techlead/PLANO.md`. Leia §5, §6, §7, §12 e os ADRs 002, 003, 004, 005 e 008.

Pontos sensíveis:
- **Hooks globais.** Ficam no `~/.claude/settings.json` do usuário e rodam em **toda** sessão do Claude Code. São dois:
  - um script Node assíncrono que grava um spool em `%LOCALAPPDATA%`;
  - um hook HTTP síncrono para `127.0.0.1` que pode injetar mensagem, segurar (pausar) ou negar (parar) ações dos agentes.
- **Servidor de controle local.**
- **Electron.** IPC entre o renderer e o main, e um renderer que exibe conteúdo vindo de ferramentas (código, comandos, saídas): não confiável.
- **Agent SDK.** Sessões hospedadas, com o login do Claude Code ou uma chave de API guardada com `safeStorage`.
- **Mascaramento de segredos** antes de gravar no SQLite.
- **Instalador** `.exe` não assinado.

## Objetivo
Publicar o threat model e os requisitos de segurança numerados por área, que guiarão as ondas 1 e 2 e o gate da O3.

## Entregáveis
- `docs/seguranca/threat-model.md`:
  - diagrama de fluxo de dados com fronteiras de confiança (Mermaid);
  - ameaças STRIDE por componente: hooks e spool, servidor de controle, ingestor, banco, IPC/preload, renderer, host do SDK, armazenamento da chave, instalador de hooks (merge do `settings.json`), instalador do app, supply chain;
  - cada ameaça com probabilidade, impacto, mitigação, dono (lead) e **como verificar** (o teste que prova).
- Seção **Requisitos** no mesmo arquivo:
  - `SR-01..SR-NN`, agrupados por área (backend, frontend, dados, infra, qa), cada um verificável;
  - deve cobrir no mínimo:
    - token e bind local do servidor de controle;
    - validação de `Origin`/`Host`;
    - limites de tamanho;
    - IPC com allowlist + zod;
    - CSP sem `unsafe-eval` em produção;
    - nada de `dangerouslySetInnerHTML` (ou sanitização forte se houver Markdown);
    - `shell.openExternal` restrito;
    - navegação bloqueada;
    - merge atômico do `settings.json` com backup e rollback;
    - hook que nunca derruba a sessão;
    - mensagem do usuário rotulada e sem elevar permissões;
    - mascaramento antes de persistir e de exibir;
    - chave da API só em `safeStorage` e só no `env` do processo filho;
    - permissões de arquivos do spool e do banco;
    - lockfile e auditoria de dependências;
    - logs sem segredos.
- `docs/seguranca/corpus-segredos.md`: corpus **sintético** (valores falsos, gerados, sem nenhum segredo real) para testar o mascaramento.
  - Pelo menos 40 positivos: AWS access key/secret, GitHub PAT clássico e fine-grained, chave Anthropic, OpenAI, Stripe live/test, Slack, Google API, JWT, chave privada PEM, URL com senha, `Authorization: Bearer`, linhas `.env` com `*_SECRET/*_TOKEN/*_PASSWORD`, connection strings, e alguns em JSON e em comandos bash.
  - Pelo menos 20 negativos: hashes de commit, UUIDs, base64 de imagens pequenas, nomes de variáveis sem valor, textos comuns.
  - Cada caso indica o trecho que deve ser mascarado.
- Critérios do **gate de segurança da O3** (o que bloqueia a entrega).

## Critérios de aceite (verificáveis)
- [ ] Todas as ameaças têm mitigação, dono e teste.
- [ ] Os requisitos SR são verificáveis e atribuídos a uma área.
- [ ] O corpus tem ≥ 40 positivos e ≥ 20 negativos, todos sintéticos.
- [ ] Os pontos dos ADRs 003, 004 e 008 que você considerar inseguros aparecem numa seção "Recomendações ao techlead", com a alternativa.

## Escopo de arquivos
- **Pode criar/alterar:** `docs/seguranca/**`.
- **Não pode alterar:** qualquer outro caminho, exceto o seu relatório em `docs/techlead/relatorios/`.

## Entradas
- `docs/techlead/PLANO.md`, `docs/techlead/adr/*.md`, `docs/techlead/questionario.md` (premissas P4–P7).
- PROTOCOLO e PADROES-TECNICOS em `C:/Users/igord/.claude/time-dev/`.
- Documentação oficial dos hooks do Claude Code: https://code.claude.com/docs/en/hooks (tipos `command`/`http`, `async`, `onFailure`, timeouts, `PreToolUse` `permissionDecision`/`additionalContext`).

## Restrições
- Baseline: OWASP ASVS L2 adaptado a desktop, e as boas práticas de segurança do Electron.
- Nada de segredos reais em lugar nenhum.

## Fora de escopo
- Implementar código.
- Rodar scanners: não há código ainda; isso fica para a O3.

## Entrega
Escreva o relatório completo em `docs/techlead/relatorios/O0-SE-01-lead-seguranca.md` e retorne o resumo no formato do protocolo (seção 6, Lead → techlead, até 40 linhas).
