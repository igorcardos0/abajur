# Banco de Perguntas do TechLead

Use este banco como **matéria-prima**, não como formulário. Reescreva cada pergunta para o projeto do usuário
e troque as opções por alternativas concretas daquele contexto. Primeira opção = sua recomendação "(Recomendado)".

### Modo rápido (padrão): no máximo 4 perguntas, numa rodada, ou nenhuma
Escolha só o que muda o resultado e não dá para assumir. Ordem de preferência:
1. **Vídeo:** V1 (formato) e V2 (ponto de partida), se o pedido não trouxer o prefixo `[Tipo: Vídeo · ...]`.
   **Mídia social:** S1 a S5 (exceção: até 5 perguntas, numa rodada de 4 + 1), pulando o que o pedido ou a pasta já responderem.
2. **O que e para quem:** A1/A3, só se o pedido não disser.
3. **Ação principal ou objetivo:** C1 (site ou landing) ou A2.
4. **Marca:** D1, se houver entrega visual.
5. **Específica do tipo:** H1 (app), G1 resumida (sistema com login ou dado sensível).

O resto vira premissa com o recomendado. Registre as premissas no `questionario.md`.

### Modo completo (só quando o usuário pedir)
**Núcleo obrigatório (★):** A1, A2, A3, B1, D1, F1, F2, G1, J1, J2.
**Condicionais obrigatórias:** C1 (há site/landing) · E1 (há produto com dados) · H1 (há mobile) · V1 e V2 (há vídeo).
**Total:** mínimo 10, máximo 30.

---

## A — Visão e negócio

| ID | Pergunta | Opções sugeridas |
|---|---|---|
| A1 ★ | O que vamos entregar? (multiSelect) | Site institucional · Landing page de conversão · Web app/SaaS · App mobile · API/back-office · Painel administrativo |
| A2 ★ | Qual o objetivo de negócio nº 1 e como medimos sucesso? | Gerar leads qualificados · Vender online · Cadastros/ativação de usuários · Autoridade de marca e SEO |
| A3 ★ | Quem é o público principal e onde ele está? | B2C Brasil · B2B Brasil · Público global (multi-idioma) · Uso interno da empresa |
| A4 | Há concorrentes ou referências que você admira? | Vou enviar links · Pesquise você os principais do setor · Sem referências |
| A5 | Qual o modelo de receita? | Assinatura recorrente · Venda de serviço/consultoria · E-commerce/venda única · Marketplace/comissão |
| A6 | Em que fase o projeto está? | MVP para validar · Produto já validado que precisa escalar · Reescrita de sistema existente |

## B — Escopo e funcionalidades

| ID | Pergunta | Opções sugeridas |
|---|---|---|
| B1 ★ | Quais funcionalidades são obrigatórias no MVP? (multiSelect, opções do contexto) | ex.: Formulário de contato · Área do cliente · Pagamento online · Agendamento · Blog · Chat |
| B2 | Quais páginas/seções o site precisa? (multiSelect) | Home · Sobre · Serviços/Produtos · Cases/Depoimentos · Blog · FAQ · Preços · Contato |
| B3 | Haverá área logada? Quais tipos de usuário? | Não · Sim, só clientes · Clientes + admin · Multi-papéis (admin, gestor, cliente, parceiro) |
| B4 | Quem vai editar o conteúdo e como? | Headless CMS (Recomendado para sites com conteúdo vivo) · Painel admin próprio · Conteúdo no código (raramente muda) |
| B5 | Quais idiomas? | Só PT-BR · PT-BR + EN · Multi-idioma (3+) |
| B6 | Precisa de algo em tempo real? (multiSelect) | Notificações · Chat · Dashboard ao vivo · Não precisa |
| B7 | Recursos adicionais? (multiSelect) | Busca · Upload de arquivos · Exportação (PDF/CSV) · Multi-empresa (multi-tenant) |

## C — Conversão e marketing

| ID | Pergunta | Opções sugeridas |
|---|---|---|
| C1 ◆ | Qual é a ação de conversão principal? | Formulário de lead · Clique para WhatsApp · Checkout/compra · Agendamento · Cadastro/trial |
| C2 | Quais ferramentas de analytics/mídia? (multiSelect) | GA4 + GTM · Meta Pixel + Conversions API · Google Ads · PostHog · Microsoft Clarity |
| C3 | Quer testes A/B desde o lançamento? | Sim, na hero e no CTA · Estrutura pronta, testes depois · Não |
| C4 | Qual o papel do SEO? | Canal principal (blog + SEO técnico forte) · Importante, mas mídia paga lidera · SEO local (Google Business) · Baixa prioridade |
| C5 | Para onde vão os leads? | RD Station · HubSpot · Pipedrive · E-mail/planilha · Integração com CRM próprio |

## D — Marca e design

| ID | Pergunta | Opções sugeridas |
|---|---|---|
| D1 ★ | A identidade visual já existe? | Criar do zero (logo, cores, tipografia) · Parcial — tenho logo, falta o resto · Completa — vou enviar o manual |
| D2 | Qual a personalidade da marca? | Moderna e tecnológica · Premium e sofisticada · Próxima e acolhedora · Ousada e jovem · Séria e corporativa |
| D3 | Preferências visuais? | Claro com acentos vibrantes · Escuro (dark) elegante · Minimalista neutro · Colorido e ilustrado |
| D4 | Quais entregas de design? (multiSelect) | Logo + variações · Ícones customizados · Fonte personalizada · Artes para redes/anúncios · Imagens OG/compartilhamento · Apresentação institucional |
| D5 | Imagens do site? | Ilustrações/composições próprias · Fotos reais que você vai enviar · Banco de imagens curado · Mistura |

## E — Dados

| ID | Pergunta | Opções sugeridas |
|---|---|---|
| E1 ◆ | Quais são as entidades principais e o volume esperado em 12 meses? | ex.: até 10 mil usuários · 10 mil–1 milhão · > 1 milhão (com estimativa de registros/mês) |
| E2 | Precisa de dashboards/BI internos? | Sim, para gestão (Metabase) · Sim, embutido no produto · Não por enquanto |
| E3 | Há integrações ou migração de dados? (multiSelect) | ERP · Planilhas · APIs de terceiros · Migração de sistema legado · Nada |
| E4 | Há dados sensíveis? (multiSelect) | Saúde · Financeiros · Menores de idade · Documentos pessoais · Nenhum além de contato |

## F — Escala e infraestrutura

| ID | Pergunta | Opções sugeridas |
|---|---|---|
| F1 ★ | Qual o tráfego esperado no lançamento, em 12 meses, e os picos? | < 50 mil visitas/mês · 50 mil–1 milhão/mês · > 1 milhão/mês · Picos fortes de campanha/TV (x10 em minutos) |
| F2 ★ | Hospedagem e orçamento mensal de infra? | Decida você (Recomendado: <escolha>) · AWS · Vercel + serviços gerenciados · GCP · Já tenho infraestrutura |
| F3 | Ambientes e domínio? | dev + staging + produção (Recomendado) · Só produção · Domínio já existe (onde está o DNS?) |
| F4 | Disponibilidade e regiões? | 99,9 % Brasil (Recomendado) · 99,95 % multi-AZ · Global com CDN e multi-região |
| F5 | Quais contas já existem? (multiSelect, sem credenciais) | GitHub · AWS/GCP · Vercel · Cloudflare · Sentry · Nenhuma |

## G — Segurança e compliance

| ID | Pergunta | Opções sugeridas |
|---|---|---|
| G1 ★ | Quais requisitos de segurança/compliance se aplicam? (multiSelect) | LGPD (sempre) · Pagamentos (PCI via gateway) · Dados sensíveis · Auditoria/trilha de ações · SSO corporativo |
| G2 | Como os usuários entram? (multiSelect) | E-mail + senha · Magic link · Google/Apple · SSO (SAML/OIDC) · MFA para admins |
| G3 | Precisa de log de auditoria? | Sim, para ações administrativas · Sim, completo · Não |

## H — Mobile

| ID | Pergunta | Opções sugeridas |
|---|---|---|
| H1 ◆ | Quais plataformas? | iOS + Android (Recomendado) · Só Android · Só iOS · Também tablets |
| H2 | Quais recursos nativos? (multiSelect) | Push · Câmera/galeria · Geolocalização · Biometria · Offline · Pagamento in-app |
| H3 | Publicação nas lojas? | Você tem contas Apple/Google · Precisa criar · Distribuição interna primeiro |

## V — Vídeo

| ID | Pergunta | Opções sugeridas |
|---|---|---|
| V1 ◆ | Em que formato o vídeo vai sair? (multiSelect) | Reels (Instagram, 9:16) · Stories (9:16) · Shorts (YouTube, 9:16) · YouTube (16:9) |
| V2 ◆ | De onde partimos? | Tenho o vídeo bruto (vou colocar na pasta do projeto) · Do zero, por prompt (roteiro, imagens, narração e trilha geradas ou livres) |
| V3 | O que o vídeo divulga e qual a ação? | Anúncio de site ou sistema (CTA: visitar o site) · Demo de produto ou app (CTA: testar/baixar) · Crescer o perfil do Instagram (CTA: seguir/DM) · Conteúdo de tecnologia (alcance) |
| V4 | Quantas variações e que duração? | 1 criativo + 2 variações de gancho, 15–30 s (Recomendado para anúncio) · 1 vídeo de 30–60 s · Série de 3 a 5 conteúdos |
| V5 | Há marca e material de tela? | Usar a marca e gravar as telas do site/sistema (Recomendado) · Tenho gravações prontas na pasta · Sem marca: texto animado e mockups genéricos |

## S — Mídia social (as 5 perguntas básicas)

| ID | Pergunta | Opções sugeridas |
|---|---|---|
| S1 ◆ | Qual o objetivo e para quem? | Vender ou gerar contatos · Crescer o perfil (seguidores e alcance) · Autoridade no nicho · Divulgar lançamento de site/sistema/produto |
| S2 ◆ | Que estilo de arte? | Moderno e clean (Recomendado para tecnologia) · Colorido e chamativo · Escuro e premium · Divertido com ilustrações |
| S3 ◆ | Tem referências? | Vou deixar na pasta `social/referencias/` (Recomendado) · Vou mandar links · Pesquise você referências do nicho |
| S4 ◆ | E a marca? | Usar a minha (cores, fontes e logo na pasta) · Criar um estilo simples para os posts · Pedir uma marca completa ao lead-design |
| S5 ◆ | Período, frequência e formatos? (multiSelect nos formatos) | 1 mês, 3 posts por semana (Recomendado) · 2 semanas, post diário · Feed (4:5) · Carrossel · Stories |

## I — Qualidade

| ID | Pergunta | Opções sugeridas |
|---|---|---|
| I1 | Qual o nível de rigor de testes? | Padrão: pirâmide completa + E2E dos fluxos críticos (Recomendado) · Enxuto: só fluxos críticos · Alto: + carga, visual e a11y auditada |
| I2 | Quais navegadores/dispositivos priorizar? | Mobile first (Chrome Android + Safari iOS) · Desktop corporativo · Todos os modernos |

## J — Operação e restrições

| ID | Pergunta | Opções sugeridas |
|---|---|---|
| J1 ★ | O que pesa mais agora? | Qualidade e escala desde o início · Velocidade de lançamento · Custo mínimo |
| J2 ★ | O que o time pode fazer sem perguntar? (multiSelect) | Commits locais ao fim de cada onda · Push e abrir PR · Deploy em staging · Nada sem perguntar |
| J3 | Quem vai manter o projeto depois? | Você/time técnico interno · Este time de agentes · Ninguém técnico (priorizar simplicidade) |
| J4 | Há restrições técnicas? | Stack obrigatória · Sistema legado a integrar · Tecnologias proibidas · Nenhuma |

---

## Dicas de condução

- Rodada 1 costuma ser A1, A2, A3, B1. Rodada 2 aprofunda escopo/conversão/marca. Rodada 3 dados/escala/infra. Rodada 4 segurança/operação.
- Se uma resposta muda o tipo de projeto (ex.: "também quero app"), inclua o bloco correspondente.
- Respostas "Other" com texto livre costumam trazer requisitos escondidos: registre e leve para o plano.
- Quando o usuário escolher "Decida você", registre a decisão como premissa e justifique no ADR.
