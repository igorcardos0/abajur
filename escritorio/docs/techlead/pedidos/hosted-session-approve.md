# Pedido hosted-session-approve — "Aprovar para a sessão" só quando há regra (sessões hospedadas)

De: lead-backend | Para: lead-frontend (via techlead) | Data: 2026-10-28 | Contrato: IPC **v1.4** (compatível)
Origem: achado do usuário no app instalado ("Novo projeto", modo Automático, login do Claude Code). Relatório do backend:
`docs/techlead/relatorios/hosted-perms-lead-backend.md`.

## Problema visto pelo usuário
O cartão de permissão mostra **sempre** o botão "Aprovar para a sessão". Num pedido de leitura (`Read` de um arquivo fora
do projeto) o host não tinha regra de sessão; o clique ia ao main, que respondia `CONFLICT`, e o toast dizia
"Conflito com o estado atual. Este pedido não tem uma regra para a sessão. Aprove só desta vez ou negue."
(`use-interactions.ts`, caso `CONFLICT` + `console.permission.no-rule`). O usuário aprovava uma por uma.

## O que o backend já entregou (não depende do frontend)
- As pastas do time (`~/.claude/time-dev` e `~/.claude/skills`, ou as de `CLAUDE_CONFIG_DIR`) são lidas **sem cartão**.
- Leituras passam a ter regra de sessão: `Read` de arquivo = o arquivo exato; `Glob`/`Grep` com `path` = a pasta. Só
  leitura. O host monta a regra mesmo quando o SDK não manda `permission_suggestions`.
- Bash/PowerShell (comando exato) e WebFetch (domínio) continuam como antes, agora com `scope`/`target`.

## Contrato v1.4 (`packages/contracts/src/ipc.ts`)
`PendingInteraction.sessionRule` ganhou dois campos **opcionais** (um produtor 1.3 não manda nenhum dos dois):

```ts
export const SESSION_RULE_SCOPES = ['command', 'domain', 'read_file', 'read_folder'] as const;
export type SessionRuleScope = (typeof SESSION_RULE_SCOPES)[number];

sessionRule?: {
  toolName: string;          // até 256 — ferramenta da regra (para leitura é sempre "Read", também num Glob/Grep)
  ruleContent?: string;      // até 4.096 — conteúdo da regra, mascarado (ex.: "//c/Users/igord/Projetos/x/README.md")
  scope?: SessionRuleScope;  // v1.4 — o que a regra cobre
  target?: string;           // v1.4, até 4.096 — o comando, o domínio ou o caminho Windows, mascarado (texto NÃO confiável)
}
```

Semântica (vale também para produtor 1.3): **`sessionRule` presente = o cartão oferece "aprovar para a sessão"; ausente =
não oferece.** `answerPermission` **não mudou**: o renderer continua mandando só `decision: 'allow_session'` (nunca regra,
`scope`, `target`, `updatedPermissions` ou `suggestions`; o schema estrito recusa).

### Exemplos de `sessionRule` (o que chega em `onInteractionRequest` e `listPendingInteractions`)

| `toolName` do cartão | `sessionRule` |
|---|---|
| `Bash` | `{ "toolName": "Bash", "ruleContent": "npm run build", "scope": "command", "target": "npm run build" }` |
| `WebFetch` | `{ "toolName": "WebFetch", "ruleContent": "domain:docs.example.com", "scope": "domain", "target": "docs.example.com" }` |
| `Read` | `{ "toolName": "Read", "ruleContent": "//c/Users/igord/Projetos/outro/README.md", "scope": "read_file", "target": "C:\\Users\\igord\\Projetos\\outro\\README.md" }` |
| `Glob` ou `Grep` (pasta) | `{ "toolName": "Read", "ruleContent": "//c/Users/igord/Projetos/outro/**", "scope": "read_folder", "target": "C:\\Users\\igord\\Projetos\\outro" }` |
| `Write`, `Edit`, `ExitPlanMode`, MCP, `Read` de `~/.claude/settings.json`, de AppData etc. | ausente |

## O que o renderer precisa fazer
1. **Botão condicional** (`apps/web/src/components/console/permission-card.tsx`): renderizar o botão "Aprovar para a
   sessão" **só quando `interaction.sessionRule !== undefined`**. Sem regra, o cartão mostra só "Negar" (+ motivo) e
   "Aprovar uma vez" — nada de botão desabilitado, nada de toast de conflito. O foco que hoje volta para o botão de
   sessão depois de um `cancelled` só existe quando o botão existe.
2. **Texto da regra por `scope`** (chip acima dos botões, hoje `console.permission.allow-session.rule` "Vale para: {regra}
   nesta sessão"). Sugestão de chaves e textos (ajustar com o design, mantendo o sentido "só leitura"):

   | `scope` | Chave sugerida | Texto |
   |---|---|---|
   | `command` | `console.permission.allow-session.rule.command` | Vale para este comando exato nesta sessão: {alvo} |
   | `domain` | `console.permission.allow-session.rule.domain` | Vale para o domínio {alvo} nesta sessão |
   | `read_file` | `console.permission.allow-session.rule.read-file` | Vale para ler este arquivo nesta sessão (só leitura): {alvo} |
   | `read_folder` | `console.permission.allow-session.rule.read-folder` | Vale para ler esta pasta e o que está dentro dela nesta sessão (só leitura): {alvo} |
   | ausente (produtor 1.3) | `console.permission.allow-session.rule` (atual) | Vale para: {regra} nesta sessão — `sessionRuleText(toolName, ruleContent)` |

   `{alvo}` = `sessionRule.target` (se ausente, cair no texto atual com `ruleContent`). Exibir como **texto puro** pelo
   caminho de conteúdo não confiável já usado no cartão (`toSafeLabel`/`UntrustedContent`, sem Markdown/HTML), cortado
   com reticências (sugestão: 120 caracteres no chip; o caminho inteiro no `title`/tooltip ou no corpo).
3. **Resumo depois de aprovar** (`Resolution` `allow-session`, hoje "Aprovado para a sessão às 21:44 · `Bash(...)`"): com
   `scope` de leitura, preferir "Leitura aprovada para a sessão às 21:44 · {alvo}".
4. **Diálogo nativo C1**: continua sendo do main (`apps/desktop/src/main/ipc/texts.ts`, `c1AllowSession`), com a regra
   `Read(//c/...)`. O renderer não muda nada nele; o `confirm-context.ts` pode usar `scope`/`target` no texto de contexto
   se quiser.
5. **Fallback mantido**: se mesmo assim vier `CONFLICT` num `allow_session` (corrida: a regra deixou de valer, host
   antigo), manter o toast atual (`console.permission.no-rule`).
6. **Fixtures** (`apps/web/src/lib/fixtures/hosted-script.ts`, `handlers-hosted.ts`): acrescentar um cartão `Read` com
   `read_file`, um `Glob` com `read_folder` e um `Write` **sem** `sessionRule`, para testar o botão escondido.

## Critérios de aceite
- [ ] Cartão sem `sessionRule` não tem o botão "Aprovar para a sessão" (unitário do `permission-card` e e2e de fixture).
- [ ] Cartão com `sessionRule` mostra o botão e o chip com o texto do `scope` (os 4 casos + ausente).
- [ ] `answerPermission` continua sem campos novos (o `ipc-v1-4.test.ts` do contrato já trava isso).
- [ ] `target` com caracteres de marcação (`<b>`, `**`, `` ` ``) aparece literal, sem formatação.
- [ ] `pnpm --filter @escritorio/web lint typecheck test` passam.

## Fora de escopo do frontend
- Montar ou alterar regra (é do host; o renderer nunca manda regra).
- O texto do diálogo nativo C1 (main).
