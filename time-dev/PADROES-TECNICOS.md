# Padrões Técnicos do Time

Padrões **default**. O `docs/techlead/PLANO.md` e os ADRs do projeto podem sobrescrever qualquer item — sempre com justificativa registrada.

---

## 1. Versões e documentação

- Use a **versão estável atual** de cada ferramenta. Antes de fixar versão ou usar uma API, confirme:
  `npm view <pacote> version`, changelog oficial ou documentação via context7 (quando autorizado).
- Em projeto existente, **respeite as versões já instaladas** e leia a documentação daquela versão
  (ex.: o modelo de cache do Next.js muda entre majors).
- Nunca invente flags, opções ou APIs. Se não conseguir confirmar, diga no relatório.

---

## 2. Stack padrão por área

| Área | Default | Alternativas aceitas (com ADR) |
|---|---|---|
| Web | Next.js (App Router, RSC, Server Actions), TypeScript, Tailwind CSS, shadcn/ui (Radix), Motion, next-intl, React Hook Form + Zod | Astro (sites 100% estáticos de conteúdo), Remix/React Router |
| API | NestJS (adapter Fastify), TypeScript, Prisma, PostgreSQL, Redis, BullMQ, OpenAPI via `@nestjs/swagger`, Pino, OpenTelemetry | Drizzle, GraphQL (code-first), gRPC entre serviços |
| Dados | PostgreSQL + PgBouncer, réplicas de leitura, particionamento; Debezium/Kafka (ou Redpanda) para CDC; dbt; Dagster; ClickHouse | Airflow, BigQuery, Snowflake, Iceberg em S3 |
| Infra | Docker, AWS, Terraform/OpenTofu, Cloudflare (DNS/CDN/WAF), GitHub Actions; ECS Fargate (escala média) ou EKS + Karpenter + KEDA (escala alta); Vercel para sites Next.js | GCP (Cloud Run/GKE), Fly.io, Railway (protótipos) |
| Observabilidade | OpenTelemetry → Grafana (Prometheus/Loki/Tempo) ou Grafana Cloud; Sentry para erros | Datadog, New Relic |
| Design | SVG autoral, tokens no formato W3C DTCG, Style Dictionary, SVGO, fonttools/fontmake, Figma (MCP), Canva (MCP) | — |
| QA | Vitest, Testing Library, Supertest, Testcontainers, Playwright, axe-core, k6, Lighthouse CI, Maestro (mobile) | Jest, Cypress, Artillery, Detox |
| Segurança | Semgrep, CodeQL, gitleaks, Trivy, OSV-Scanner/`pnpm audit`, Checkov, OWASP ZAP, helmet, CSP estrita | Snyk, SonarQube |
| Mobile | Expo (dev client) + Expo Router, React Native, TypeScript, TanStack Query, MMKV/expo-sqlite, expo-secure-store, Reanimated, FlashList, EAS Build/Submit/Update, Sentry | React Native CLI (bare) |
| Monorepo | pnpm workspaces + Turborepo | Nx |

---

## 3. Estrutura padrão de repositório

Produto com mais de uma aplicação → monorepo:

```
.
├── apps/
│   ├── web/              # Next.js
│   ├── api/              # NestJS
│   └── mobile/           # Expo
├── packages/
│   ├── design-tokens/    # tokens DTCG + build (CSS vars, Tailwind, RN theme)
│   ├── brand-assets/     # logos, ícones SVG, fontes
│   ├── ui/               # componentes web compartilhados
│   ├── api-client/       # cliente tipado gerado do OpenAPI
│   ├── db/               # schema Prisma, migrations, seeds
│   └── config/           # eslint, tsconfig, prettier compartilhados
├── data/                 # pipelines, dbt, orquestração
├── infra/                # terraform, helm/k8s, scripts de deploy
├── tests/
│   ├── e2e/              # Playwright
│   └── load/             # k6
├── docs/
│   ├── techlead/  contratos/  design/  dados/  qa/  seguranca/  infra/
├── .github/workflows/
├── turbo.json  pnpm-workspace.yaml  package.json  .env.example
```

Projeto simples (ex.: um site institucional só) → app Next.js único na raiz, mantendo `docs/` e `tests/`.

---

## 4. Convenções gerais

- **TypeScript `strict: true`** em tudo. Sem `any` implícito; `any` explícito só com comentário justificando.
- **Código, identificadores, nomes de arquivo e commits em inglês.** Documentação, relatórios e textos do produto no idioma do usuário (padrão PT-BR).
- Nomes: arquivos `kebab-case`, componentes React `PascalCase`, variáveis/funções `camelCase`, constantes `SCREAMING_SNAKE_CASE`, tabelas/colunas `snake_case`.
- ESLint + Prettier configurados em `packages/config`. Zero warnings novos.
- **Validação de ambiente**: toda variável de ambiente é validada no boot (Zod) e documentada em `.env.example` e `docs/infra/env.md`.
- **Validação de entrada** em toda fronteira (HTTP, filas, webhooks, formulários) com schema (Zod / class-validator).
- Erros: nunca engolir exceção; logar com contexto; responder ao cliente sem vazar detalhes internos.
- Sem dependência nova sem necessidade clara; prefira a biblioteca já usada no projeto.
- Funções pequenas, módulos coesos, sem código morto, sem `console.log` esquecido.

---

## 5. Padrões de API

- REST com recursos no plural, versionamento por caminho (`/v1`), JSON `camelCase`.
- **OpenAPI é a fonte da verdade** (`docs/contratos/openapi.yaml`), contract-first para APIs consumidas por web/mobile.
- Erros no formato **RFC 9457** (`application/problem+json`): `type`, `title`, `status`, `detail`, `instance`, `code`, `errors[]`.
- Paginação **por cursor** (`?cursor=&limit=`) em listas que crescem; limite máximo de página definido.
- `Idempotency-Key` obrigatório em POST que cria recurso financeiro, pedido ou envio de mensagem.
- Cabeçalhos: `X-Request-Id` propagado; `RateLimit-*` em endpoints públicos.
- Datas em ISO 8601 UTC; dinheiro em inteiro (centavos) + moeda; IDs públicos não sequenciais (UUIDv7/ULID).
- Timeouts explícitos em toda chamada de saída; retries só em operações idempotentes, com backoff e jitter.

---

## 6. Escalabilidade — checklist universal

Cada lead aplica a parte que lhe cabe:

**Aplicação**
- [ ] Serviços **stateless** (sessão em Redis/JWT, arquivos em object storage) → escala horizontal.
- [ ] Health (`/health/live`, `/health/ready`) e **graceful shutdown**.
- [ ] Trabalho lento/pesado fora do request (filas/jobs); request responde rápido.
- [ ] Timeouts, retries com backoff, circuit breaker em dependências externas.
- [ ] Limites: rate limiting, tamanho de payload, paginação obrigatória.

**Cache (de fora para dentro)**
- [ ] CDN/edge para estáticos e páginas (`s-maxage` + `stale-while-revalidate`).
- [ ] Renderização estática/ISR para páginas públicas; dinâmico só onde precisa.
- [ ] Cache de aplicação em Redis com TTL e invalidação definida; proteção contra stampede.

**Dados**
- [ ] Índices para todas as consultas quentes (verificado com `EXPLAIN ANALYZE`).
- [ ] Connection pooling (PgBouncer/Prisma Accelerate ou equivalente).
- [ ] Leituras pesadas em réplica; analytics fora do banco transacional.
- [ ] Migrations compatíveis com zero downtime (expand → migrate → contract).
- [ ] Estratégia para tabelas que crescem sem limite (particionamento, retenção, arquivamento).

**Infra**
- [ ] Autoscaling por CPU/memória **e** por métrica de negócio/fila (KEDA) com mínimos e máximos definidos.
- [ ] Multi-AZ para estado; backups testados; RPO/RTO definidos.
- [ ] Teste de carga com o pico esperado × 2 antes de lançamento.
- [ ] Custos estimados por faixa de tráfego.

---

## 7. Metas de performance (NFR default)

| Métrica | Meta |
|---|---|
| LCP (p75, mobile) | < 2,5 s (landing: < 2,0 s) |
| INP (p75) | < 200 ms |
| CLS (p75) | < 0,1 |
| Lighthouse mobile (Perf/A11y/BP/SEO) | ≥ 90 em todas (landing: ≥ 95 em Perf) |
| JS de primeira carga (landing) | < 170 KB gzip |
| API leitura p95 / p99 | < 200 ms / < 500 ms |
| API escrita p95 | < 500 ms |
| Taxa de erro 5xx | < 0,1 % |
| Disponibilidade | ≥ 99,9 % (ajustar conforme o plano) |
| App mobile cold start (Android médio) | < 2 s |

---

## 8. Segurança base

- OWASP ASVS nível 2 como referência; OWASP Top 10 (web e API) como checklist mínimo.
- Autenticação por provedor consolidado ou biblioteca auditada; senhas com Argon2id; MFA disponível para admins.
- Autorização verificada **no servidor** em todo recurso (sem IDOR); RBAC/ABAC explícito.
- Segredos em secret manager / variáveis de ambiente; nunca no repositório.
- Cabeçalhos: HSTS, CSP estrita, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, `frame-ancestors`.
- CORS com allowlist explícita. Cookies `HttpOnly`, `Secure`, `SameSite`.
- **LGPD**: mapear dados pessoais, base legal, consentimento para tracking, retenção e direito de exclusão.
- Dependências auditadas no CI; imagens escaneadas; IaC escaneado.

---

## 9. Acessibilidade

- **WCAG 2.2 AA**: contraste ≥ 4,5:1 (texto) / 3:1 (componentes), navegação por teclado, foco visível,
  landmarks e hierarquia de headings corretas, `alt` em imagens, rótulos em campos, `prefers-reduced-motion` respeitado,
  alvos de toque ≥ 44×44 px no mobile.
- Zero violações "serious"/"critical" no axe.

---

## 10. Testes

- Pirâmide: muitos unitários → integração → poucos E2E nos fluxos críticos (conversão, cadastro, pagamento, login).
- Lógica de domínio ≥ 80 % de cobertura de linhas; o importante é cobrir regras e bordas, não o número.
- Testes determinísticos (sem dependência de horário, ordem ou rede externa); Testcontainers para banco/Redis.
- Todo bug corrigido ganha um teste que falhava antes.

---

## 11. Observabilidade

- Logs estruturados em JSON com `requestId`, `userId` (quando houver), nível e contexto — sem dados pessoais sensíveis.
- Traces distribuídos (OpenTelemetry) entre web → api → filas → banco.
- Métricas RED (rate, errors, duration) por endpoint e USE por recurso; SLOs com alertas de burn rate.
- Erros de front, back e mobile no Sentry com source maps e release.

---

## 12. Git e entrega

- Branches `feat/…`, `fix/…`, `chore/…`. Commits no padrão **Conventional Commits**.
- Commit, push e PR **somente com autorização do usuário** (ver PROTOCOLO §10).
- CI mínimo: install → lint → typecheck → test → build → scans de segurança.

---

## 13. Definição de Pronto (DoD)

Uma tarefa só está pronta quando:
1. Critérios de aceite do briefing verificados com evidência.
2. Lint, typecheck, testes e build passam.
3. Testes novos cobrem o comportamento novo.
4. Checklist de escalabilidade da área aplicado.
5. Sem segredos, entradas validadas, autorização no servidor.
6. Acessibilidade AA (quando há interface).
7. Contratos e documentação atualizados (`.env.example`, README da app, docs da área).
8. Relatório escrito em `docs/techlead/relatorios/`.

---

## 14. Vídeo — criativos para Instagram e redes sociais

Padrões do setor de vídeo (`lead-video` e subs), citados pelos agentes como **PV.n**. Foco: criativos de propaganda e
conteúdo para **sites, sistemas, apps, produtos digitais e perfis do Instagram** (demo, "olha o que esse sistema faz",
lançamento, antes e depois, tutorial rápido, prova social, crescimento de perfil). Instagram primeiro; Shorts e YouTube
em segundo plano. **Tabela de partida pesquisada em 2026-10-29.** Specs e boas práticas mudam: o lead-video revalida a
cada projeto e grava o que vale em `video/00-briefing.md`, com fonte e data.

### PV.1 Formatos e ferramentas

| Formato | Valor | Proporção | Resolução de entrega | Prioridade |
|---|---|---|---|---|
| Reels (Instagram) | `reels` | 9:16 | 1080×1920 | principal |
| Feed do Instagram | `feed` | 4:5 | 1080×1350 | principal |
| Stories (Instagram) | `stories` | 9:16 | 1080×1920 | principal |
| Shorts (YouTube) | `shorts` | 9:16 | 1080×1920 | secundária |
| YouTube | `youtube` | 16:9 | 1920×1080 (3840×2160 se o material for 4K) | secundária |

| Uso | Padrão | Observação |
|---|---|---|
| Render, encode, mix, medição | FFmpeg + ffprobe | build com libx264, libass (`subtitles`), freetype (`drawtext`) e zimg (`zscale`); no Windows, `winget install --id Gyan.FFmpeg -e` (com OK) |
| Captura de tela | Playwright (navegador sem interface) | screenshots com `deviceScaleFactor` 2–3; `recordVideo` limita o tamanho a 800×800 se não houver `size` e tem qualidade limitada; `page.clock` controla timers e `requestAnimationFrame` [P1] |
| Cenas e motion | HTML/CSS/SVG renderizado quadro a quadro com Playwright; ASS/libass; `drawtext` | Remotion opcional, com licença conferida [L6] |
| Transcrição (quando há fala) | faster-whisper ou whisper.cpp (MIT) [W1]; filtro `whisper` do FFmpeg 8+ (build com whisper.cpp) [F1] | o download de modelo conta como instalação |
| Narração (opcional) | Kokoro-82M (pesos Apache-2.0; PT-BR `pf_dora`, `pm_alex`, `pm_santa`) [T1] ou Piper (motor GPL-3.0; vozes `pt_BR` `cadu`, `faber`, `jeff` medium com CC0 no MODEL_CARD) [T2] | TTS em nuvem só com OK e chave do usuário |
| Scripts | Python 3, só biblioteca padrão | `render.py`, `verify.py` (CONTRATOS CV.8) |

Nada é instalado sem o OK do usuário (PROTOCOLO §10). Antes, verifique o que já existe.

### PV.2 Especificações por plataforma (tabela de partida, acesso em 2026-10-29)

| Item | Reels | Feed 4:5 | Stories | Shorts | YouTube 16:9 |
|---|---|---|---|---|---|
| Resolução | 1080×1920; anúncio: a Meta recomenda 1440×2560 [M1] | 1080×1350 [S4] | 1080×1920; anúncio: 1440×2560 [M2] | 1080×1920 [S5] | 1920×1080; 3840×2160 com material 4K [Y1] |
| Duração máxima | 3 min, desde jan/2025 [S1]; relatos de 15–20 min não oficiais, e acima de 3 min pode não ser recomendado a quem não segue [S2] | segue o Reels (vídeo no feed é publicado como Reel) | 60 s por story; mais longo é dividido [S3] | 3 min, vertical ou quadrado, enviado após 15/10/2024 [Y2][Y3] | 15 min sem verificação; até 12 h ou 256 GB [Y4] |
| Duração alvo do time | anúncio 15–30 s; demo orgânica 20–45 s | 15–30 s | cards de até 15 s | 20–45 s | conforme o roteiro |
| Anúncio (Meta) | 0 s a 15 min, até 4 GB, MP4/MOV, H.264, pixel quadrado, progressivo, fps fixo, AAC estéreo ≥ 128 kbps [M1] | o guia de vídeo no Feed do Instagram recomendava 1080×1920 9:16 em 2026-10-29 [M3] | 1 s a 60 min, até 4 GB [M2] | — | — |
| fps | constante; 30 no padrão, 60 se o material tiver e o movimento pedir | idem | idem | idem | o da gravação (24, 25, 30, 48, 50, 60) [Y1] |
| Vídeo | H.264 High, 4:2:0, progressivo, BT.709 | idem | idem | idem | H.264 High, 2 B-frames, GOP fechado de meio fps, CABAC, VBR, 4:2:0, BT.709; 1080p 8 Mbps (30 fps) ou 12 Mbps (60 fps); 4K 35–45 ou 53–68 Mbps [Y1] |
| Áudio | AAC-LC 48 kHz estéreo (o time usa 256 kbps) | idem | idem | AAC-LC 48 kHz estéreo 384 kbps [Y1] | idem |
| Contêiner | MP4 com `moov` no início, sem edit lists [M1][Y1] | idem | idem | idem | idem |
| Capa ou thumbnail | 1080×1920, essencial no recorte central 3:4 (1080×1440) da grade do perfil [S6] | 1080×1350, essencial no recorte 3:4 | — | 2160×3840 recomendado; só no YouTube Studio no computador, conta verificada [Y5] | 3840×2160 recomendado (mínimo 640 px de largura), JPG ou PNG, até 50 MB no computador e 2 MB no celular [Y5] |
| Texto do post | até 2.200 caracteres, ≈125 visíveis antes do "mais" [S8]; no máximo 5 hashtags desde dez/2025 [S7]; anúncio: texto principal de 125 caracteres [M1] | idem | — | — | — |

- Vídeo vertical com thumbnail 16:9 ganha thumbnail automática 4:5 na página inicial do YouTube [Y5].
- Tela final do YouTube: últimos 5–20 s, em vídeos de 25 s ou mais [Y6].
- Shorts acima de 1 min com qualquer reivindicação de Content ID ficam bloqueados no mundo todo [Y3].

### PV.3 Zonas seguras

| Formato | Margens sem texto, logo nem CTA | Área útil | Base |
|---|---|---|---|
| 9:16 (Reels, Stories, Shorts), 1080×1920 | topo 15% (288 px) · base 35% (672 px) · esquerda 6% (65 px) · direita 18% (195 px) | x 65–885, y 288–1248 | união das margens da Meta (14/35/6) [M1][M2] com as atribuídas ao Google para Shorts (15/35/4/18) [S9] |
| 4:5 (feed), 1080×1350 | fora do recorte central 3:4 (x 34–1046) e 60 px no topo e na base | x 34–1046, y 60–1290 | grade 3:4 [S6]; margens: decisão do time |
| 16:9 (YouTube), 1920×1080 | 5% (96 px nas laterais, 54 px no topo e na base); últimos 5–20 s livres para a tela final | 1728×972 | convenção de área de título; tela final [Y6] |

- Em 1440×2560, as mesmas porcentagens. O fundo pode ocupar a tela toda; a regra vale para o que precisa ser lido ou clicado.
- Legenda queimada no 9:16: base da linha em ~y 1220 (ASS `Alignment=2`, `MarginV=700`, `MarginL=80`, `MarginR=200`).
- Máscara de conferência 9:16 (FFmpeg):
  `drawbox=x=0:y=0:w=iw:h=ih*0.15:color=red@0.35:t=fill,drawbox=x=0:y=ih*0.65:w=iw:h=ih*0.35:color=red@0.35:t=fill,drawbox=x=0:y=0:w=iw*0.06:h=ih:color=red@0.35:t=fill,drawbox=x=iw*0.82:y=0:w=iw*0.18:h=ih:color=red@0.35:t=fill`

### PV.4 Criativo: estruturas, ganchos, CTA e variações

- **Meta, oficial [M4]**: campanhas com vídeo 9:16, áudio e mensagens principais na zona segura tiveram 2x mais entrega
  no Reels e 34,5% menos custo por resultado que anúncios de imagem (meta-análise da própria Meta, 15 testes); o Reels
  toca com som, salvo se o usuário desligar; a zona segura é o lugar do gancho e do CTA; use o estilo nativo do Reels.
- **Instagram**: menos alcance para Reels com marca d'água de outro app, baixa resolução, bordas ou quase só texto
  [S10]; prioridade para conteúdo original [S11].
- **Estrutura base**: gancho (0–3 s) → problema → solução com demo do produto real → benefício → prova → CTA.
- **Formatos para tecnologia** (fontes secundárias, direcional [S12]): resultado primeiro ("olha o que esse sistema
  faz"), antes e depois, tutorial rápido ("3 coisas que dá pra fazer no X"), lançamento (teaser → revelação → onde
  acessar), prova social (número real, depoimento autorizado), criador falando + tela, meme com demo. Para B2B, a
  interface real costuma convencer mais que imagem genérica.
- **Gancho**: resultado, dor ou número específico no primeiro frame, imagem forte e até ~7 palavras na tela. Sem logo,
  vinheta ou apresentação abrindo.
- **Ritmo**: troca visual a cada 2–3 s no 9:16 e no 4:5; demo sem tempo morto (acelere ou corte carregamento).
- **CTA único**: orgânico → link na bio, "comenta <PALAVRA>" (com automação de DM do usuário), salvar ou seguir;
  anúncio → botão para o site ou para a DM. Texto e voz pedem a mesma ação.
- **Variações A/B**: principal `a` + variações que mudam **uma** variável (gancho, CTA ou duração). O teste A/B da Meta
  compara de 2 a 5 versões com uma variável isolada [S13]. Hipótese e métrica (retenção em 3 s, CTR, custo por
  resultado) em `VARIANTES.md`. Formato (9:16 ou 4:5) é versão, não variação.
- **Proibido**: promessa falsa, resultado garantido, número ou depoimento inventado, marca de concorrente usada de forma enganosa.

### PV.5 Material de tela

- **Bruto típico**: gravação de tela do usuário (OBS, gravador do Windows, extensão do navegador) e vídeo de câmera.
  Peça 1080p ou mais, 60 fps, notificações desligadas, dados de demonstração e zoom do navegador em 110–125%.
- **Do zero**: captura com Playwright do site ou sistema (URL pública ou app local), nunca da tela do computador do
  usuário. Celular: viewport ~390×844 com `deviceScaleFactor: 3`; desktop: 1440×900 com `deviceScaleFactor: 2`.
- Screenshots em alta para zoom e destaque; clipes de `recordVideo` só quando o movimento importa mais que a nitidez.
- **Privacidade (LGPD)**: só dados de demonstração; mascare e-mail, nome, telefone, valores e tokens; login só com conta
  de demonstração lida de variável de ambiente, nunca escrita em arquivo ou log.
- **Mockups** de celular, notebook e navegador autorais e genéricos (sem logo nem forma registrada de fabricante); de
  terceiros, só com licença registrada.
- **Legibilidade**: em 1080 px de largura, o texto de interface que precisa ser lido fica com altura de maiúscula
  ≥ ~40 px. Zoom com easing de 0,4–0,8 s e pausa de 1–2 s no recurso; cursor animado com clique visível; destaque com
  spotlight, contorno ou seta.
- Intermediários de cena em PNG, ProRes 4444 ou H.264 CRF ≤ 12, para o texto da interface não borrar.

### PV.6 Texto na tela, legendas e copy do post

- **Texto na tela**: até ~7 palavras por tela, fonte grande com contorno ou caixa, contraste ≥ 4,5:1, dentro da zona
  segura, sem cobrir o recurso mostrado.
- **Legenda queimada** (9:16 e 4:5): 1 linha de 1–4 palavras, fonte da marca, sincronizada com a timeline final (início
  a até 0,25 s da fala; mediana ≤ 0,10 s). Sem fala, não há legenda: o texto na tela carrega a mensagem.
- **`.srt`** (entrega e acessibilidade; no YouTube 16:9, legenda fechada): UTF-8, até 2 linhas de até 42 caracteres,
  até 17 caracteres/s [N1], duração de 5/6 s a 7 s [N2].
- **Copy do post**: primeira linha com o gancho (≈125 caracteres), corpo curto, CTA, até 5 hashtags, texto alternativo.
  Anúncio: texto principal de até 125 caracteres, título, botão e URL com UTM
  (`utm_source=instagram&utm_medium=paid_social&utm_campaign=<slug>&utm_content=<variante>`).

### PV.7 Som (acabamento)

| Item | Alvo |
|---|---|
| Loudness integrado | −14 LUFS ±1 LU, medido no MP4 final (depois do AAC) |
| True peak | render com teto de −1,5 dBTP; aceite ≤ −1,0 dBTP medido |
| LRA | ≤ 11 LU |
| Pico de amostra | `max_volume` ≤ −1,0 dB; nenhum clipping em etapa alguma |
| Trilha sob voz | 12 a 20 LU abaixo da voz (ducking por sidechain) |
| Silêncio | só intencional e listado na EDL; som desde o primeiro frame |

Nenhuma plataforma publica alvo oficial. O YouTube normaliza perto de −14 LUFS e só abaixa o que está mais alto
(fontes secundárias [A1]); para Reels, −14 LUFS com −1 dBTP é o valor mais citado (secundárias [A2]); a EBU R 128 s1
usa −1 dBTP como teto de pico [A3]. O criativo sai com trilha licenciada e efeitos no ritmo; narração só se o roteiro
pedir; mudo, só com pedido explícito.

### PV.8 Presets FFmpeg

Conferidos no papel contra a documentação [F1]. O FFmpeg não estava instalado na máquina de referência em 2026-10-29:
o primeiro projeto roda, confirma e registra no relatório qualquer ajuste.

Encode de vídeo (todos os formatos; `-g` = metade do fps: 15 a 30 fps, 30 a 60 fps):

```
-c:v libx264 -preset slow -profile:v high -level:v <nível> -pix_fmt yuv420p -crf 18 -maxrate <MAX> -bufsize <2×MAX>
-g <fps/2> -bf 2 -flags +cgop -colorspace bt709 -color_primaries bt709 -color_trc bt709 -color_range tv
-c:a aac -b:a <áudio> -ar 48000 -ac 2 -movflags +faststart -map_metadata -1 -fflags +bitexact
```

| Preset | Filtro final de vídeo | Nível | MAX (30 / 60 fps) | Áudio |
|---|---|---|---|---|
| `reels`, `stories` | `scale=1080:1920:flags=lanczos,setsar=1,fps=30,format=yuv420p` | 4.2 | 12M / 18M | 256k |
| `shorts` | idem | 4.2 | 12M / 18M | 384k |
| `feed` | `scale=1080:1350:flags=lanczos,setsar=1,fps=30,format=yuv420p` | 4.2 | 12M / 18M | 256k |
| anúncio 1440×2560 | `scale=1440:2560:flags=lanczos,setsar=1,fps=30,format=yuv420p` | 5.1 | 24M / 24M | 256k |
| `youtube` 1080p | `scale=1920:1080:flags=lanczos,setsar=1,fps=<fps>,format=yuv420p` | 4.2 | 12M / 18M | 384k |
| `youtube` 4K | `scale=3840:2160:flags=lanczos,setsar=1,fps=<fps>,format=yuv420p` | 5.1 (5.2 em 60 fps) | 60M / 90M | 384k |

Reenquadramento (`<L>`×`<A>` = resolução do formato; `<x>` de 0 a 1 = posição do assunto):

```
# crop guiado (paisagem → 9:16; para 4:5 troque 9/16 por 4/5)
crop=w=trunc(ih*9/16/2)*2:h=ih:x=(iw-ow)*<x>:y=0,scale=<L>:<A>:flags=lanczos,setsar=1

# fundo desfocado do próprio plano (qualquer proporção → <L>×<A>)
[0:v]split=2[a][b];
[a]scale=<L>:<A>:force_original_aspect_ratio=increase,crop=<L>:<A>,gblur=sigma=40,eq=brightness=-0.08[fundo];
[b]scale=<L>:<A>:force_original_aspect_ratio=decrease:flags=lanczos[frente];
[fundo][frente]overlay=(W-w)/2:(H-h)/2,setsar=1[v]

# fit (só 16:9 → 16:9 de outra resolução)
scale=<L>:<A>:force_original_aspect_ratio=decrease:flags=lanczos,pad=<L>:<A>:(ow-iw)/2:(oh-ih)/2,setsar=1

# HDR (HLG/PQ de celular) → SDR BT.709
zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p
```

Mix com ducking (stems em ponto flutuante; o `amix` com `normalize=0` não baixa as entradas):

```
[1:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,highpass=f=80,acompressor=threshold=-20dB:ratio=3:attack=5:release=120:makeup=3dB,asplit=2[voz][chave];
[2:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,volume=-6dB,afade=t=in:d=0.3,afade=t=out:st=<dur-2>:d=2[trilha];
[trilha][chave]sidechaincompress=threshold=0.03:ratio=8:attack=20:release=400[trilha_duck];
[3:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,adelay=delays=<ms>:all=1,volume=-8dB[sfx1];
[voz][trilha_duck][sfx1]amix=inputs=3:duration=longest:normalize=0,atrim=0:<dur>[mix]
```

Loudness em duas passadas e medição:

```
ffmpeg -hide_banner -nostats -i mix-pre.wav -af loudnorm=I=-14:TP=-1.5:LRA=11:print_format=json -f null -
ffmpeg -i mix-pre.wav -af loudnorm=I=-14:TP=-1.5:LRA=11:measured_I=<input_i>:measured_TP=<input_tp>:measured_LRA=<input_lra>:measured_thresh=<input_thresh>:offset=<target_offset>:linear=true:print_format=json,aresample=48000 -c:a pcm_f32le mix.wav
ffmpeg -hide_banner -nostats -i final.mp4 -map 0:a:0 -af ebur128=peak=true -f null -
```

- Confira `normalization_type` = `linear` na segunda passada; o `loudnorm` trabalha em 192 kHz, por isso o `aresample`.
- Legenda queimada: `subtitles=filename=03-edicao/legendas/<arquivo>.ass:fontsdir=02-assets/fontes` (rodando de `video/`).
- Overlay: `overlay=x=<x>:y=<y>:enable='between(t,<início>,<fim>)'`.
- Imagem de conferência: `ffmpeg -ss <t> -i <arquivo> -frames:v 1 -vf "<máscara da PV.3>" 04-render/conferencia/<nome>.png`.
- Reprodutibilidade: `ffmpeg -v error -i <arquivo> -map 0 -c copy -f streamhash -hash sha256 -` (original = refeito).
- Grafo longo em arquivo: `-/filter_complex <arquivo>` no FFmpeg 7+; `-filter_complex_script <arquivo>` em versões antigas.

### PV.9 Licenças de assets

**Permitidas**: CC0 · CC BY 3.0/4.0 (atribuição no `CREDITOS.md` e na legenda do post quando exigida) · Pixabay Content
License · Pexels License · SIL OFL 1.1 e Apache-2.0 (fontes) · YouTube Audio Library (só `youtube` e `shorts`) ·
Incompetech com crédito · material do usuário · asset autoral do time · imagem gerada por IA só com ferramenta
autorizada no briefing e termos registrados.

**Proibidas**: NC (não comercial) em criativo de empresa ou anúncio · ND (sincronizar com vídeo é obra derivada) · SA
sem aceite do usuário (o vídeo herdaria a licença) · "uso pessoal" · licença desconhecida · música comercial · logo ou
marca de terceiro sem permissão.

| Fonte | Tipo | Licença e cuidados (conferido em 2026-10-29) |
|---|---|---|
| Pixabay | música, SFX, vídeo, imagem | uso grátis, sem atribuição, pode modificar; proibido revender sem alteração, marca ou logo reconhecível em uso comercial, uso enganoso [L1] |
| Freesound | SFX | por som: CC0, CC BY (atribuir) ou CC BY-NC (proibida aqui); baixar exige login, então o usuário baixa [L2] |
| Free Music Archive | música | licença CC por faixa, escolhida pelo artista; aceite só CC0 e CC BY [L3] |
| Incompetech (Kevin MacLeod) | música | grátis com crédito obrigatório; licença paga sem atribuição [L4] |
| YouTube Audio Library | música, SFX | segura contra Content ID dentro do YouTube; faixa CC exige crédito na descrição; o YouTube não garante o uso fora da plataforma [Y7] |
| Pexels | vídeo, foto | grátis, sem atribuição; proibido revender sem alteração, sugerir endosso ou mostrar pessoa identificável de forma negativa [L5] |
| Google Fonts | fontes | em geral OFL; confira o arquivo de licença de cada família |
| Kokoro / Piper | voz TTS | Kokoro: pesos Apache-2.0 [T1]; Piper: motor GPL-3.0, vozes `pt_BR` `cadu`, `faber`, `jeff` com CC0 [T2] |
| Remotion | ferramenta | grátis para pessoa física, empresa com até 3 funcionários e ONG; acima disso, licença de empresa [L6] |

Registro em `video/02-assets/creditos.json`, consolidado em `video/05-entrega/CREDITOS.md` (CONTRATOS CV.7).

### PV.10 Checklist técnico de entrega

- [ ] Formato(s) e ponto de partida definidos; specs e boas práticas do momento com fonte e data no `00-briefing.md`.
- [ ] Gancho até 3 s; estrutura e CTA do objetivo; produto real legível; variações com uma variável e `VARIANTES.md`.
- [ ] `ffprobe`: resolução do preset, SAR 1:1, fps constante, H.264 High, `yuv420p`, BT.709, 1 vídeo + 1 áudio AAC
  48 kHz estéreo, duração ≤ limite e no alvo; `moov` antes de `mdat`.
- [ ] Som presente; −14 LUFS ±1, true peak ≤ −1,0 dBTP, `max_volume` ≤ −1,0 dB, só silêncios intencionais.
- [ ] Zonas seguras conferidas em imagem; nenhum dado real visível na tela.
- [ ] Legendas sincronizadas e revisadas; `.srt` dentro das regras.
- [ ] Capa e thumbnail no tamanho e no peso certos, legíveis a 320 px de largura.
- [ ] Legenda do post com gancho, CTA e até 5 hashtags.
- [ ] `CREDITOS.md` completo, só licenças permitidas.
- [ ] `render.py` refaz tudo do zero; `streamhash` do refeito igual ao entregue.
- [ ] Pastas e nomes conforme CONTRATOS CV.1 e CV.2.

### PV.11 Fontes (acesso em 2026-10-29; O = oficial, S = secundária)

- [Y1] O — YouTube, configurações de codificação de upload recomendadas: https://support.google.com/youtube/answer/1722171
- [Y2] O — YouTube, enviar Shorts: https://support.google.com/youtube/answer/12779649
- [Y3] O — YouTube, Shorts de três minutos: https://support.google.com/youtube/answer/15424877
- [Y4] O — YouTube, vídeos com mais de 15 minutos: https://support.google.com/youtube/answer/71673
- [Y5] O — YouTube, thumbnails: https://support.google.com/youtube/answer/72431
- [Y6] O — YouTube, telas finais: https://support.google.com/youtube/answer/6388789
- [Y7] O — YouTube, Biblioteca de áudio: https://support.google.com/youtube/answer/3376882
- [M1] O — Meta, guia de anúncios, vídeo no Instagram Reels: https://www.facebook.com/business/ads-guide/update/video/instagram-reels
- [M2] O — Meta, guia de anúncios, vídeo no Instagram Stories: https://www.facebook.com/business/ads-guide/update/video/instagram-story
- [M3] O — Meta, guia de anúncios, vídeo no Feed do Instagram: https://www.facebook.com/business/ads-guide/update/video/instagram-feed
- [M4] O — Meta, anúncios no Reels: https://www.facebook.com/business/ads/facebook-instagram-reels-ads
- [S1] S — Social Media Today, Reels de 3 minutos: https://www.socialmediatoday.com/news/instagram-officially-expands-reels-length-3-minutes/737766/
- [S2] S — Inro, limite de tempo dos Reels: https://www.inro.social/blog/instagram-reels-can-now-be-20-minutes-long-new-time-limit-explained-2025
- [S3] S — Kapwing, duração dos Stories: https://www.kapwing.com/resources/how-to-post-60-second-instagram-story/
- [S4] S — Oktopost, tamanhos da grade do Instagram: https://www.oktopost.com/blog/instagram-grid-size-guide/
- [S5] S — SendShort, resolução de Shorts: https://sendshort.ai/guides/shorts-resolution/
- [S6] S — Planoly, grade vertical 3:4: https://planoly.com/blog/guide-to-instagrams-new-vertical-grid
- [S7] S — Social Media Today, limite de 5 hashtags: https://www.socialmediatoday.com/news/instagram-implements-new-limits-on-hashtag-use/808309/
- [S8] S — Sendible, limites de caracteres do Instagram: https://www.sendible.com/insights/instagram-character-limit
- [S9] S — margens de Shorts atribuídas ao Google: https://strikesocial.com/blog/maximize-ad-visibility-and-cut-through-the-noise-with-safe-zone-guides e https://www.revid.ai/youtube-shorts-safe-zone
- [S10] S — Tubefilter, Reels com marca d'água menos recomendados (fev/2021): https://tubefilter.com/2021/02/10/instagram-reels-with-tiktok-watermark-less-discoverable/
- [S11] S — Tubefilter, prioridade ao conteúdo original (abr/2024): https://www.tubefilter.com/2024/04/30/instagram-meta-threads-original-content-algorithm-bonus-program-monetization/
- [S12] S — análises de anúncios SaaS: https://www.flowjam.com/blog/best-saas-ads-2026-examples-teardowns e https://www.gethookd.ai/learn/instagram-ads-for-saas-examples-types-tips/
- [S13] S — teste A/B de criativos na Meta: https://tripledart.com/marketing-tutorials/how-to-run-creative-a-b-tests-in-meta-ads
- [N1] O — Netflix, guia de legendas em português do Brasil: https://partnerhelp.netflixstudios.com/hc/en-us/articles/215600497
- [N2] O — Netflix, requisitos gerais de legenda: https://partnerhelp.netflixstudios.com/hc/en-us/articles/215758617
- [A1] S — Frame.io, loudness para YouTube: https://workflow.frame.io/guide/loudness-for-youtube
- [A2] S — VloggingPro, loudness por plataforma: https://vloggingpro.com/tools/audio-loudness/
- [A3] O — EBU R 128 s1: https://tech.ebu.ch/docs/r/r128s1.pdf
- [F1] O — FFmpeg, filtros (`loudnorm`, `amix`, `sidechaincompress`, `silencedetect`, `whisper`): https://ffmpeg.org/ffmpeg-filters.html
- [P1] O — Playwright, vídeos e relógio: https://playwright.dev/docs/videos e https://playwright.dev/docs/clock
- [W1] O — faster-whisper: https://github.com/SYSTRAN/faster-whisper ; whisper.cpp: https://github.com/ggml-org/whisper.cpp
- [T1] O — Kokoro-82M: https://huggingface.co/hexgrad/Kokoro-82M
- [T2] O — vozes Piper: https://huggingface.co/rhasspy/piper-voices ; motor: https://github.com/OHF-Voice/piper1-gpl
- [L1] O — Pixabay: https://pixabay.com/service/license-summary/
- [L2] O — Freesound: https://freesound.org/help/faq/
- [L3] O — Free Music Archive: https://freemusicarchive.org/License_Guide
- [L4] O — Incompetech: https://incompetech.com/music/royalty-free/licenses/
- [L5] O — Pexels: https://www.pexels.com/license/
- [L6] O — Remotion: https://github.com/remotion-dev/remotion/blob/main/LICENSE.md

---

## 15. Mídia social — posts do Instagram

Padrões do setor de Mídia Social (`lead-social` e subs), citados pelos agentes como **PS.n**. Foco: posts estáticos do
Instagram (**feed, carrossel, stories e capa de Reels**) com cronograma, pautas, legendas e artes prontas numa pasta
`social/` (CONTRATOS CS). Reels e vídeos são do `lead-video` (PV); marca do zero é do `lead-design`.
**Tabela de partida pesquisada em 2026-10-29.** O Instagram muda: o time revalida a cada projeto e grava o que vale em
`social/00-briefing.md`, com fonte e data.

### PS.1 Princípios

- O entregável é a pasta `social/` pronta. **Nada é publicado, agendado ou impulsionado pelo time** e não há integração
  com conta do Instagram: o usuário publica.
- A arte é **reproduzível**: template HTML/CSS (ou SVG) + texto em JSON + script de render (PS.4 e PS.5). Nada de arte
  única feita à mão sem fonte editável.
- **Pesquisa a cada projeto** (`WebSearch`/`WebFetch`, fonte oficial primeiro): tamanhos, zonas seguras, limites de
  legenda e hashtags, boas práticas e referências do nicho. Mudou algo da PS.2 → use o valor novo e avise o techlead.
- Só imagens, fontes e ícones do usuário ou livres de direitos, com licença registrada (PS.7).
- Nada é instalado sem o OK do usuário (PROTOCOLO §10): winget, pip, npm global e download de navegador
  (`npx playwright install`) passam pelo techlead. Pacote local em `social/_fonte/` (npm sem `-g`) é permitido e vai no relatório.

### PS.2 Tamanhos e limites (tabela de partida, acesso em 2026-10-29)

| Formato | Exportar em | Proporção | Onde vai o essencial | Observações |
|---|---|---|---|---|
| Feed retrato (**padrão**) | 1080×1350 | 4:5 | x 80–1000, y 80–1270 | a grade do perfil mostra o recorte central 3:4 (x 34–1046) [SM1][SM3] |
| Feed quadrado | 1080×1080 | 1:1 | x 150–930, y 80–1000 | na grade vira o recorte central 810×1080: perde 135 px de cada lateral [SM3] |
| Feed 3:4 (opcional) | 1080×1440 | 3:4 | x 80–1000, y 80–1360 | nativo no app desde mai/2025; igual à grade, sem corte [SM4] |
| Carrossel | 2 a 20 artes, todas no tamanho da 1ª | a da 1ª (padrão 4:5) | como o feed do mesmo formato | até 20 itens desde ago/2024 [SM5][SM2]; a 1ª arte define o recorte das outras e é a que aparece na grade [SM1] |
| Stories | 1080×1920 | 9:16 | topo 270 px (14%), base 340 px, laterais 65 px (6%): x 65–1015, y 270–1580 | nome e barra de resposta cobrem topo e base [SM1]; figurinha (link, enquete, caixa de pergunta) ganha espaço vazio reservado na área útil; anúncio: base de 35% (672 px) [SM6] |
| Capa de Reels | 1080×1920 | 9:16 | título e rosto na faixa central y 285–1635, x 80–1000 | aba Reels mostra 9:16; grade, recorte central 3:4 (perde 240 px em cima e embaixo); feed, recorte central 4:5 (perde 285 px) [SM7][SM8] |
| Foto de perfil (se pedida) | 320×320 ou maior | 1:1 | círculo inscrito | exibida em círculo [SM1] |

| Limite | Valor de referência | Regra do time |
|---|---|---|
| Largura | exibida a 1080 px; aceita de 320 a 1440 px de largura [SM2] | exporte a 1080 px de largura |
| Arquivo | JPEG, até 8 MB, sRGB (publicação via API) [SM2]; o app aceita PNG e JPG [SM1] | PNG para arte com texto (nítido); JPG qualidade ≥ 90 só para foto; **≤ 8 MB**, alvo ≤ 3 MB; sRGB |
| Legenda | até 2.200 caracteres; ≈125 aparecem antes do "mais" [SM2][SM10] | gancho na 1ª linha, com até 125 caracteres |
| Hashtags | no máximo 5 por post ou Reels desde dez/2025 (@creators; Mosseri: hashtag ajuda a busca, não o alcance) [SM9]; a referência da API ainda cita 30 [SM2] | **até 5**, específicas do tema, no fim da legenda |
| Marcações | até 20 @ por legenda [SM2] | só quem tem relação real com o post |
| Carrossel | até 20 itens [SM5] | padrão de 5 a 10 artes; mais só se o conteúdo pedir |
| Texto alternativo | 1 por imagem, em "Configurações avançadas" > "Acessibilidade"; sem limite oficial publicado, guias citam 100 caracteres [SM11] | 1 a 2 frases, **até 100 caracteres** por imagem |

**Boas práticas do momento** (direcionais; confirme a cada projeto):
- Distribuição: Mosseri cita **tempo de exibição, curtidas e envios** (compartilhamento por DM) como os sinais que mais
  pesam [SM12]. Conteúdo que dá vontade de salvar e de mandar para alguém rende mais: carrossel útil, lista, passo a
  passo, antes e depois, bastidores.
- Conteúdo original, sem marca d'água de outro app [SM12]; perfil que só reposta conteúdo alheio perde espaço nas recomendações.
- Busca: palavras do tema na 1ª linha da legenda e no título da capa ajudam a busca do Instagram; hashtag organiza, não dá alcance [SM9].
- Horário: o melhor é o dos Insights da própria conta. Sem esse dado, o horário do cronograma é ponto de partida
  pesquisado para o nicho e fica marcado como "ajustar pelos Insights".

### PS.3 Legibilidade e contraste (arte de 1080 px de largura)

Conta base: no celular, a arte ocupa a largura da tela (~390 pt), então 1 px da arte ≈ 0,36 pt; na grade do perfil
(~130 pt por miniatura), ≈ 0,12 pt.

| Elemento | Mínimo | Equivale a |
|---|---|---|
| Título da capa ou da 1ª arte (lido na grade) | 96 px | ≈ 11,5 pt na miniatura |
| Títulos internos | 64 px | ≈ 23 pt no feed |
| Texto corrido | 36 px | ≈ 13 pt no feed |
| @, créditos, numeração, rodapé | 28 px (mínimo absoluto) | ≈ 10 pt no feed |

- Até ~30 palavras de texto corrido por arte e 1 ideia por arte; título de capa com até ~8 palavras.
- Até 2 famílias de fonte e 3 pesos por projeto; fonte com todos os acentos do PT-BR (á à â ã é ê í ó ô õ ú ü ç e as maiúsculas).
- **Contraste WCAG calculado**: texto ≥ 4,5:1; texto grande (≥ 66 px, ou ≥ 52 px em negrito, o equivalente a 18 pt ou
  14 pt em negrito na tela) ≥ 3:1. Tabela dos pares usados em `social/estilo.md`.
- Texto sobre foto: véu (cor sólida ou gradiente) atrás do texto; o contraste vale contra o ponto mais desfavorável da
  região do texto.
- Nada de texto sobre rosto ou sobre o produto; cor nunca é o único portador de significado.

### PS.4 Templates

Ficam em `social/_fonte/` (estrutura completa em CONTRATOS CS.2), um HTML por formato:

| Template | Tamanho | Modelos internos (sugestão) |
|---|---|---|
| `templates/feed-4x5.html` · `feed-1x1.html` · `feed-3x4.html` | 1080×1350 · 1080×1080 · 1080×1440 | `unico`, `oferta`, `aviso`, `citacao` |
| `templates/carrossel-4x5.html` (ou `carrossel-1x1.html`) | igual ao feed | `capa`, `miolo`, `lista`, `passo`, `fecho` |
| `templates/stories.html` | 1080×1920 | `chamada`, `enquete`, `bastidor`, `link` |
| `templates/capa-reels.html` | 1080×1920 | `capa` |

Regras:
- `html, body` com a largura e a altura exatas do formato, `margin: 0`, `overflow: hidden`; medidas e `font-size` em px
  do próprio canvas (é o que a conferência da PS.6 lê).
- `_fonte/estilo.css` compartilhado: variáveis da marca (`--cor-*`, `--margem`, zonas seguras) e `@font-face` com os
  arquivos de `_fonte/fontes/` (caminho relativo ao CSS, `font-display: block`). Nunca fonte do sistema nem link remoto
  (Google Fonts) no render. Sem fonte genérica de reserva na pilha (`font-family: 'Marca'`, sem `sans-serif`): se a
  fonte não carregar, a conferência mostra na hora.
- Cada template define `window.preencher(dados)`: põe o texto do JSON nos elementos (`textContent`, nunca `innerHTML`)
  e escolhe o layout por `dados.modelo`. Nenhum texto de post fixo no HTML. Com `dados.guias = true`, pinta de vermelho
  translúcido o que fica fora da área útil da PS.2 (e o recorte da grade): é a versão de conferência.
- Elementos fixos de marca: @ da conta (ou logo) sempre no mesmo lugar; numeração no carrossel (`2/7`, de `numero` e
  `total`); indicação de "arraste" na capa do carrossel; CTA no fecho.

Texto de cada post: `_fonte/conteudo/AAAA-MM-DD-<slug>.json`, escrito pelo redator (CONTRATOS CS.5):

```json
{
  "post": "2026-11-03-tres-erros-no-cafe",
  "formato": "carrossel-4x5",
  "artes": [
    { "modelo": "capa", "titulo": "3 erros que deixam seu café amargo", "apoio": "Arraste para o lado" },
    { "modelo": "miolo", "titulo": "1. Água fervendo", "texto": "Use a água entre 90 e 96 °C: fervendo, ela queima o pó." },
    { "modelo": "fecho", "titulo": "Salve para o próximo café", "apoio": "Manda para quem faz o café da casa" }
  ],
  "stories": [{ "modelo": "enquete", "texto": "Qual desses erros você já cometeu?" }],
  "capaReels": null
}
```

### PS.5 Render HTML → PNG

Ordem de preferência, sem instalação global:
1. **Playwright já disponível** no projeto (`npx --no-install playwright --version`).
2. **`playwright-core` local** em `social/_fonte/` (`npm init -y` e `npm i -D playwright-core`) com o **navegador já
   instalado**: `channel: 'msedge'` (todo Windows 11 tem o Edge) ou `'chrome'`. Sem `npx playwright install`.
3. **Sem Playwright:** o Edge sem interface pela linha de comando, chamado pelo próprio script (zero instalação).
4. **SVG:** `@resvg/resvg-js` local (ou o CLI `resvg`, se já existir), com as fontes por arquivo
   (`font: { fontFiles: [...], loadSystemFonts: false }`).

Script de referência `social/_fonte/render.mjs` (Node 18+, testado em 2026-10-29 com Edge e com Playwright 1.64 no
Windows 11: tamanhos exatos e PNG idêntico ao refazer pelo mesmo caminho). Adapte, sem mudar a interface:

```js
// social/_fonte/render.mjs: gera as artes a partir de conteudo/*.json e templates/<formato>.html.
// Uso: node social/_fonte/render.mjs [post] [pasta-de-saida]
// Sem argumentos: todos os posts em social/posts/, as versões com guias em _fonte/conferencia/ e social/previa-grade.png.
import { readdir, readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const FONTE = path.dirname(fileURLToPath(import.meta.url));
const SOCIAL = path.dirname(FONTE);
const CONFERENCIA = path.join(FONTE, 'conferencia');
const TMP = path.join(CONFERENCIA, 'tmp');
const TAMANHOS = {
  'feed-4x5': [1080, 1350], 'feed-1x1': [1080, 1080], 'feed-3x4': [1080, 1440],
  'carrossel-4x5': [1080, 1350], 'carrossel-1x1': [1080, 1080], stories: [1080, 1920], 'capa-reels': [1080, 1920],
};
const EDGE = process.env.NAVEGADOR ?? 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const [filtro, saida] = process.argv.slice(2);
const n2 = (i) => String(i + 1).padStart(2, '0');

// Playwright do projeto (ou playwright-core local) com o Edge instalado; sem ele, o Edge sem interface pela linha de comando.
let navegador = null;
for (const pacote of ['playwright', 'playwright-core']) {
  try {
    navegador = await (await import(pacote)).chromium.launch({ channel: process.env.CANAL ?? 'msedge' });
    break;
  } catch { /* tenta o próximo caminho */ }
}

async function montar(formato, dados) {
  if (!TAMANHOS[formato]) throw new Error(`formato desconhecido: ${formato}`);
  const modelo = await readFile(path.join(FONTE, 'templates', `${formato}.html`), 'utf8');
  const base = `<base href="${pathToFileURL(path.join(FONTE, 'templates')).href}/">`;
  const script = `<script>window.preencher(${JSON.stringify(dados).replace(/</g, '\\u003c')})</script>`;
  return modelo.replace(/<head[^>]*>/i, `$&${base}`).replace(/<\/body>/i, `${script}</body>`);
}

async function fotografar(html, [largura, altura], destino) {
  const arquivo = path.join(TMP, 'pagina.html');
  await writeFile(arquivo, html);
  if (navegador) {
    const pagina = await navegador.newPage({ viewport: { width: largura, height: altura }, deviceScaleFactor: 1 });
    await pagina.goto(pathToFileURL(arquivo).href);
    const falhas = await pagina.evaluate(async () => {
      await document.fonts.ready;
      return [...document.fonts].filter((f) => f.status === 'error').map((f) => f.family);
    });
    if (falhas.length) throw new Error(`fonte não carregou em ${destino}: ${falhas.join(', ')}`);
    await pagina.screenshot({ path: destino, clip: { x: 0, y: 0, width: largura, height: altura } });
    await pagina.close();
  } else {
    execFileSync(EDGE, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1',
      `--window-size=${largura},${altura}`, '--virtual-time-budget=5000', `--user-data-dir=${path.join(TMP, 'perfil')}`,
      `--screenshot=${destino}`, pathToFileURL(arquivo).href], { stdio: 'ignore', windowsHide: true });
  }
}

await mkdir(TMP, { recursive: true });
const capas = [];
for (const nome of (await readdir(path.join(FONTE, 'conteudo'))).filter((f) => f.endsWith('.json')).sort()) {
  const post = JSON.parse(await readFile(path.join(FONTE, 'conteudo', nome), 'utf8'));
  if (filtro && post.post !== filtro) continue;
  const pasta = path.join(saida ? path.resolve(saida) : path.join(SOCIAL, 'posts'), post.post);
  await mkdir(pasta, { recursive: true });
  const pecas = [
    ...(post.artes ?? []).map((a, i, todas) => ({ ...a, formato: post.formato, arquivo: `arte-${n2(i)}.png`, numero: i + 1, total: todas.length })),
    ...(post.stories ?? []).map((s, i) => ({ ...s, formato: 'stories', arquivo: `stories-${n2(i)}.png` })),
    ...(post.capaReels ? [{ ...post.capaReels, formato: 'capa-reels', arquivo: 'capa-reels.png' }] : []),
  ];
  for (const peca of pecas) {
    await fotografar(await montar(peca.formato, peca), TAMANHOS[peca.formato], path.join(pasta, peca.arquivo));
    if (!saida) {
      await fotografar(await montar(peca.formato, { ...peca, guias: true }), TAMANHOS[peca.formato],
        path.join(CONFERENCIA, `${post.post}-${peca.arquivo}`));
    }
  }
  const capa = pecas.find((p) => p.arquivo === 'arte-01.png' || p.arquivo === 'capa-reels.png');
  if (capa) capas.push(path.join(pasta, capa.arquivo));
}

// Prévia da grade do perfil: 3 colunas, recorte central 3:4, o post mais novo no canto de cima à esquerda.
if (!filtro && !saida && capas.length) {
  const imagens = capas.reverse().map((c) => `<img src="${pathToFileURL(c).href}">`).join('');
  const html = `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:#fff}
body{display:grid;grid-template-columns:repeat(3,1fr);gap:4px;width:1080px}
img{display:block;width:100%;aspect-ratio:3/4;object-fit:cover}</style>${imagens}`;
  await fotografar(html, [1080, Math.ceil(Math.ceil(capas.length / 3) * 480.5)], path.join(SOCIAL, 'previa-grade.png'));
}

await navegador?.close();
await rm(TMP, { recursive: true, force: true, maxRetries: 5 });
```

- O caminho do Edge pela linha de comando usa perfil próprio (`--user-data-dir`), nunca o navegador aberto do usuário.
- O PNG refeito pelo mesmo caminho (Playwright ou Edge) sai idêntico; entre os dois caminhos o hash muda, mas a imagem não.
- JPG (só foto): `pagina.screenshot({ type: 'jpeg', quality: 90 })` e nome `arte-01.jpg`.

### PS.6 Conferência por comando (PowerShell, na raiz do projeto)

Dimensões e peso de cada imagem (alternativa: `ffprobe -v error -show_entries stream=width,height -of csv=p=0 <arquivo>`):

```powershell
Add-Type -AssemblyName System.Drawing
Get-ChildItem social/posts -Recurse -Include *.png, *.jpg | ForEach-Object {
  $img = [System.Drawing.Image]::FromFile($_.FullName)
  '{0}/{1}  {2}x{3}  {4:N0} KB' -f $_.Directory.Name, $_.Name, $img.Width, $img.Height, ($_.Length / 1KB)
  $img.Dispose()
}
```

Legenda (caracteres, 1ª linha, hashtags e CTA presente):

```powershell
Get-ChildItem social/posts -Recurse -Filter legenda.md | ForEach-Object {
  $t = Get-Content $_.FullName -Raw -Encoding UTF8
  $leg = [regex]::Match($t, '(?ms)^## Legenda[ \t]*\r?\n(.*?)(?=^## |\z)').Groups[1].Value.Trim()
  $cta = [regex]::Match($t, '(?m)^- CTA:[ \t]*(.+?)[ \t]*\r?$').Groups[1].Value
  '{0}  caracteres={1}  linha1={2}  hashtags={3}  cta_na_legenda={4}' -f $_.Directory.Name, $leg.Length,
    ($leg -split '\r?\n')[0].Length, [regex]::Matches($leg, '(?<![\p{L}\p{N}_])#[\p{L}\p{N}_]+').Count,
    ([bool]$cta -and $leg.Contains($cta))
}
```

Cronograma × pastas × texto alternativo (saída vazia nas duas primeiras = tudo bate):

```powershell
$cron = Import-Csv social/cronograma.csv -Delimiter ';' -Encoding UTF8
Compare-Object @($cron | Where-Object pasta | ForEach-Object pasta) @(Get-ChildItem social/posts -Directory | ForEach-Object Name)
$cron | Where-Object { $_.pasta -and -not (Test-Path "social/posts/$($_.pasta)/legenda.md") } | ForEach-Object { "sem legenda: $($_.pasta)" }
Get-ChildItem social/posts -Directory | ForEach-Object {
  $imagens = @(Get-ChildItem (Join-Path $_.FullName '*') -File -Include *.png, *.jpg).Count
  $alt = Join-Path $_.FullName 'alt.txt'
  $linhas = if (Test-Path $alt) { @(Get-Content $alt -Encoding UTF8 | Where-Object { $_ -match '^(arte|stories|capa)[\w-]*:\s*\S' }).Count } else { 0 }
  '{0}  imagens={1}  alt={2}' -f $_.Name, $imagens, $linhas
}
```

Menor e maior `font-size` dos templates (mínimo ≥ 28):

```powershell
Select-String -Path social/_fonte/templates/*.html, social/_fonte/estilo.css -Pattern 'font-size:\s*(\d+(?:\.\d+)?)px' -AllMatches |
  ForEach-Object { $_.Matches } | ForEach-Object { [double]$_.Groups[1].Value } | Measure-Object -Minimum -Maximum
```

Contraste de um par de cores (HEX sem `#`), pela fórmula de luminância relativa da WCAG:

```powershell
node -e "const L=h=>h.match(/../g).map(x=>parseInt(x,16)/255).map(v=>v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4).reduce((s,v,i)=>s+v*[0.2126,0.7152,0.0722][i],0);const[a,b]=process.argv.slice(1).map(L).sort((x,y)=>y-x);console.log(((a+0.05)/(b+0.05)).toFixed(2)+':1')" FFFFFF 1F2937
```

Créditos (saída vazia = todo arquivo de terceiro está em `fontes-e-creditos.md`):

```powershell
$cred = Get-Content social/fontes-e-creditos.md -Raw -Encoding UTF8
Get-ChildItem (@('social/_fonte/fontes', 'social/_fonte/imagens', 'social/_fonte/marca') | Where-Object { Test-Path $_ }) -File |
  Where-Object { $_.Extension -notin '.txt', '.md' -and -not $cred.Contains($_.Name) } | ForEach-Object { "sem crédito: $($_.Name)" }
```

Reprodutibilidade: `node social/_fonte/render.mjs <post> social/_fonte/conferencia/repro` e compare
`(Get-FileHash <original>).Hash` com o do refeito: iguais.

Conferência visual: abra com `Read` a capa de cada post, artes internas por amostragem, os stories, as versões com guias
em `social/_fonte/conferencia/` e `social/previa-grade.png`.

### PS.7 Licenças

| Tipo | Aceito | Registro em `fontes-e-creditos.md` |
|---|---|---|
| Fontes | do usuário, com a licença dele · SIL OFL 1.1 · Apache-2.0 (Google Fonts: confira o arquivo de licença de cada família) | arquivo, família, licença, URL, data |
| Fotos e ilustrações | do usuário · Pexels License · Unsplash License · Pixabay Content License · CC0 · CC BY (crédito também na legenda) | arquivo, autor, URL da página, licença, data |
| Ícones | do usuário · Lucide (ISC) · Tabler Icons (MIT) · Phosphor (MIT) · Material Symbols (Apache-2.0) | conjunto, licença, URL, data |
| Gerada por IA | só com ferramenta autorizada no briefing (ex.: Canva ou Figma pelo MCP), nunca imitando pessoa real ou marca de terceiro | ferramenta, data e prompt; aviso em `legenda.md` para o usuário decidir sobre o rótulo de IA ao publicar |

**Proibido**: imagem de busca do Google, Pinterest ou perfil alheio; banco pago sem licença do usuário; NC, ND e "uso
pessoal" em post de empresa; logo, personagem ou produto de outra marca; foto de pessoa identificável fora da licença do
banco ou sem autorização. Pexels e Pixabay proíbem uso enganoso e endosso sugerido (detalhes na PV.9).

### PS.8 Checklist de entrega

- [ ] `00-briefing.md` com o pedido, as 5 respostas, as decisões do lead e a pesquisa do momento (URL e data).
- [ ] `cronograma.md` e `cronograma.csv` iguais entre si e com `posts/`; status final `pronto` (ou `pede-video`).
- [ ] Cada imagem no tamanho exato do formato, ≤ 8 MB (alvo ≤ 3 MB), sRGB.
- [ ] Legibilidade: tamanhos mínimos da PS.3 nos templates e na conferência visual; acentos inteiros; nada cortado.
- [ ] Zonas seguras: nada essencial nas áreas vermelhas das versões com guias; capa legível no recorte 3:4.
- [ ] Contraste calculado para cada par usado (tabela em `estilo.md`).
- [ ] Grade coerente em `previa-grade.png`: ritmo de cor e de layout, capas legíveis, sem duas capas iguais seguidas.
- [ ] Legenda: ≤ 2.200 caracteres, 1ª linha ≤ 125, ≤ 5 hashtags, CTA único presente, português revisado.
- [ ] `alt.txt` com uma linha por imagem.
- [ ] `fontes-e-creditos.md` completo, só licenças da PS.7.
- [ ] `node social/_fonte/render.mjs` refaz tudo; o refeito é idêntico.
- [ ] `social/referencias/` intacta; nada alterado fora de `social/` (e de `docs/techlead/**`).
- [ ] `LEIA-ME.md` diz como publicar cada post.

### PS.9 Fontes (acesso em 2026-10-29; O = oficial, S = secundária)

- [SM1] S — Buffer, tamanhos de imagem do Instagram 2026 (17/03/2026): https://buffer.com/resources/instagram-image-size/
- [SM2] O — Meta for Developers, referência IG User Media (v26.0): https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/media
- [SM3] S — Planoly, grade vertical 3:4 (recorte de 1013×1350 no post 4:5; atualizado em 31/10/2025): https://planoly.com/blog/guide-to-instagrams-new-vertical-grid
- [SM4] S — BetaNews, 3:4 nativo (30/05/2025): https://betanews.com/2025/05/30/instagram-announces-support-for-the-most-commonly-used-photo-aspect-ratio
- [SM5] S — PetaPixel, carrossel de até 20 itens (09/08/2024): https://petapixel.com/2024/08/09/instagram-users-can-now-share-20-photos-videos-in-a-post-carousel-photodump
- [SM6] O — Meta, guia de anúncios, imagem no Instagram Stories (14% topo, 35% base, 6% laterais): https://www.facebook.com/business/ads-guide/update/image/instagram-story
- [SM7] S — Hopper HQ, tamanho de Reels 2026 (18/09/2026): https://www.hopperhq.com/blog/instagram-reel-size/
- [SM8] S — socialk.it, recortes da capa de Reels (verificado em jun/2026): https://socialk.it/en/sizes/instagram-reel-size
- [SM9] S — MyMobileIndia, limite de 5 hashtags (21/12/2025): https://www.mymobileindia.com/instagram-limits-hashtags-to-five-per-post-and-reel-heres-key-changes-creators-should-know/ ; BetaNews (19/12/2025): https://betanews.com/2025/12/19/instagram-puts-a-limit-on-hashtag-usage/
- [SM10] S — Sendible, limites de caracteres do Instagram: https://www.sendible.com/insights/instagram-character-limit
- [SM11] S — Kapwing, texto alternativo no Instagram: https://www.kapwing.com/resources/alt-text-instagram/
- [SM12] S — Hootsuite, algoritmo do Instagram (15/07/2026): https://blog.hootsuite.com/instagram-algorithm/
