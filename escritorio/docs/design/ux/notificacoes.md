# Notificações do Windows (RF-19, SR-103)

| Versão | Data | Autor |
|---|---|---|
| 1.0 | 2026-10-27 | design-ux-ui (O0-DS-01.3) |

## 1. Propósito

Avisar quando o time precisa de você ou terminou algo, mesmo com o {app} em segundo plano. A notificação aparece na tela
de bloqueio e fica na central do Windows, fora do alcance de "apagar histórico": por isso ela **só usa campos de
template** (SR-103, LG-02).

## 2. Regras

| Regra | Valor |
|---|---|
| Campos permitidos | Tipo do evento (fixo), nome do projeto (`ProjectSummary.name`), nome de exibição do agente (rótulo do catálogo, `AgentEntry.label`; visitante = "Um visitante") e a área |
| Proibido | Comando, caminho, saída, texto de mensagem, pergunta, nome técnico vindo de fora do catálogo, qualquer texto livre do payload. Título e corpo ainda passam pelo `redactText` (main) |
| Quem monta | O main (`onNotification` entrega ao renderer `title`/`body` já montados); esta tabela é o modelo |
| Origem confiável | "Precisa de você" só sai de eventos do controle/SDK ou de sessão confirmada; evento só do spool não gera essa notificação (SR-103, LG-08) |
| Limite | No máximo **6 por minuto**; o excedente vira **um resumo** no minuto seguinte |
| Agrupamento | Vários "precisa de você" da mesma sessão em 2 s viram um só |
| Janela em foco | Com a janela do {app} em foco, não sai notificação do Windows: aparece um toast do app com o mesmo texto (e o som do app). Fora de foco ou minimizada: notificação do Windows |
| Clique | Foca a janela e abre a sessão pelo id interno (`onOpenSession`, SR-087): hospedada com pedido → Console com o pedido em foco; externa → Escritório com o agente selecionado |
| Botões na notificação | Nenhum (nada se aprova pela notificação) |
| Preferências | O Windows decide se elas aparecem (Configurações do Windows > Notificações); o {app} não tem preferência própria na v1 |

## 3. Modelos

O Windows mostra o nome do app ({app}) e o ícone no topo da notificação; o título é o projeto.

| `kind` | Quando | Título | Corpo |
|---|---|---|---|
| `needs_you` (permissão) | pedido de permissão pendente | {projeto} | {Agente} ({área}) precisa de você: uma permissão. |
| `needs_you` (pergunta) | `AskUserQuestion` pendente | {projeto} | {Agente} ({área}) precisa de você: responder uma pergunta. |
| `needs_you` (plano) | plano pendente | {projeto} | O TechLead precisa de você: aprovar o plano. |
| `needs_you` (externa, sem detalhe) | `needsAttention` em sessão externa | {projeto} | {Agente} ({área}) precisa de você na sessão do Claude. |
| `wave_done` | onda concluída | {projeto} | Onda concluída. O time segue para a próxima. |
| `error` (bloqueio) | o mesmo agente falhou 3 vezes seguidas em até 2 min, ou a sessão parou por erro | {projeto} | {Agente} ({área}) falhou 3 vezes seguidas. Veja o que aconteceu no {app}. · A sessão parou por um erro. Veja o que aconteceu no {app}. |
| `error` (pedido expirado) | pedido pendente há mais de 30 min recebeu negação automática (SR-095) | {projeto} | Um pedido ficou 30 min sem resposta e foi negado. |
| `delivered` | relatório final do TechLead (projeto entregue) | {projeto} | Projeto entregue! O TechLead mandou o relatório final. |
| resumo | passou de 6 em 1 min | {app} | Mais {n} avisos. Abra o {app} para ver. |

- `{Agente}` = "O TechLead", "O Lead de Frontend", "O UI"… (artigo "O" + rótulo do catálogo); visitante: "Um visitante"
  (sem a área).
- `{área}` = nome da área (Frontend, Backend…); omitido para o TechLead.
- Exemplo: título "loja", corpo "O Lead de Design (Design) precisa de você: uma permissão."

## 4. Mapeamento com o contrato

`onNotification.kind` tem `needs_you`, `wave_done`, `error`, `delivered`. Assumimos que `delivered` = projeto entregue
(lacuna **L-12**: confirmar e acrescentar um subtipo para os modelos de `needs_you`/`error`, e o indicador `systemSound`
para a regra de som).

## 5. Som

- Se o Windows exibiu a notificação **com som**, o app **não** toca o `precisa-de-voce` desse evento (`sons.md` §2).
- Se a notificação saiu sem som (assistente de foco, notificações silenciosas) ou a janela está em foco (toast do app), o
  app toca o próprio som, com as regras de repetição (até 2× a cada 30 s) e coalescência (2 s).
- `onda-concluida` e `projeto-entregue` seguem a mesma regra.

## 6. Na UI do app

- Contador "precisa de você" na barra de título (sessões com `needsAttention`).
- Toast do app (com a janela em foco), canto inferior direito, com o mesmo texto e o botão **Abrir**; some em
  `motion.duration.toast-hold` (os de "precisa de você" ficam até você abrir ou dispensar).
- Título da janela com "(N)".

## 7. Estados

| Estado | O que acontece |
|---|---|
| Notificações do Windows desligadas | Nada é mostrado pelo Windows; o app continua com o contador e o som |
| Sessão apagada antes do clique | Abre o prédio + toast `notif.session-gone` |
| Muitas em sequência | Resumo depois de 6 por minuto |
| App fechado | Não há notificação (o app é quem as cria); ao abrir, o contador mostra as pendências |

## 8. Microcopy

| Chave | Texto |
|---|---|
| `notif.needs-you.permission` | {agente} ({area}) precisa de você: uma permissão. |
| `notif.needs-you.question` | {agente} ({area}) precisa de você: responder uma pergunta. |
| `notif.needs-you.plan` | O TechLead precisa de você: aprovar o plano. |
| `notif.needs-you.external` | {agente} ({area}) precisa de você na sessão do Claude. |
| `notif.wave-done` | Onda concluída. O time segue para a próxima. |
| `notif.error.repeated` | {agente} ({area}) falhou 3 vezes seguidas. Veja o que aconteceu no {app}. |
| `notif.error.session` | A sessão parou por um erro. Veja o que aconteceu no {app}. |
| `notif.error.expired` | Um pedido ficou 30 min sem resposta e foi negado. |
| `notif.delivered` | Projeto entregue! O TechLead mandou o relatório final. |
| `notif.summary` | Mais {n} avisos. Abra o {app} para ver. |
| `notif.visitor` | Um visitante |
| `notif.toast.open` | Abrir |
| `notif.toast.dismiss` | Dispensar |
| `notif.session-gone` | Esta sessão não existe mais. |

## 9. Acessibilidade

A notificação do Windows é lida pelo leitor de tela do sistema. O toast do app entra na região viva polida
("Notificações do app"); os de "precisa de você" usam a região assertiva uma vez. O contador da barra de título tem
nome acessível "2 sessões precisam de você".

## 10. Tokens

Notificação do Windows: sem tokens (do sistema). Toast do app: `toast.*`, `color.status.needs-you.base`,
`motion.duration.toast-hold`.
