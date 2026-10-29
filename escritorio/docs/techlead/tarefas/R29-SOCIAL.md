# R29-SOCIAL: setor de Mídia Social no time e o "Como me usar" em todos os agentes

## Pedido do usuário (palavras dele, resumidas)
> Criar um setor novo de mídia social. Ele faz as publicações e deixa tudo pronto numa pasta; é só isso. Fazer publicação é: me pediu o conteúdo, o cronograma, o que vamos falar. Eu passo por escrito, ele faz a arte me fazendo umas 5 perguntinhas básicas: estilo de arte, referência de arte… Eu mando a referência, ou deixo a referência numa pasta já organizada. E as instruções de como operar o agente têm que estar no agente: quando eu clicar no bonequinho dele no Abajur, quero ver como usar ele, de forma intuitiva e organizada.

## Onde fica o time (fonte da verdade)
- `C:\Users\igord\Desktop\AGENTES`, com `agents/`, `skills/techlead/`, `time-dev/`, `install.ps1` e `validar.ps1`.
- Modelo a seguir, lendo **inteiros**:
  - `agents/design/lead-design.md` e os 3 subs dele;
  - `time-dev/PROTOCOLO.md`, `PADROES-TECNICOS.md` e `CONTRATOS.md`.
- Mesmo frontmatter, mesmas seções, mesmo tom, mesmo `{{HOME_CLAUDE}}`. Os subs têm `disallowedTools: Agent`.
- Um outro agente está escrevendo agora `agents/video/*` e as seções "Vídeo" dos padrões e contratos. **Não mexa nesses arquivos.**

## Parte 1: os 4 agentes do setor (nomes fixos, já no app Abajur)

| Arquivo | `name` | Cargo | Foco |
|---|---|---|---|
| `agents/social/lead-social.md` | `lead-social` | Lead de Mídia Social | Recebe do techlead, decompõe, delega, revisa, corrige e entrega a pasta pronta |
| `agents/social/social-estrategista.md` | `social-estrategista` | Estrategista de Conteúdo | Cronograma e calendário editorial, pilares e pautas, objetivo de cada post, frequência, melhores formatos (post, carrossel, stories), hashtags e pesquisa de tendências e referências do nicho |
| `agents/social/social-redator.md` | `social-redator` | Redator de Posts | Legenda (gancho, corpo, CTA), textos dos slides do carrossel, textos de stories, tom de voz, variações para teste |
| `agents/social/social-designer.md` | `social-designer` | Designer de Posts | Artes prontas: feed (4:5 e 1:1), carrossel, stories e capa de Reels, no estilo e nas referências do usuário, exportadas em PNG/JPG no tamanho certo, com fonte e marca consistentes |

O que os prompts precisam garantir:
1. **Entrada.** O techlead passa o briefing escrito do usuário e as **5 perguntas básicas**, já respondidas:
   1. objetivo e público;
   2. estilo de arte;
   3. referências (links, ou a pasta `social/referencias/`);
   4. marca (cores, fontes, logo, ou "criar um estilo simples");
   5. período e frequência, com os formatos.

   Faltou resposta essencial? O lead devolve `BLOQUEADO` com as perguntas que faltam, no máximo 5. Ele não inventa a marca.
2. **Referências.** Se existir `social/referencias/` na pasta do projeto, o designer olha as imagens antes de criar e registra o que tirou de cada uma.
3. **Pasta pronta, que é o entregável.** A estrutura padrão vai nos CONTRATOS (Parte 3). Por exemplo:
   - `social/00-briefing.md`;
   - `social/cronograma.md`, também em `.csv`: data, horário sugerido, formato, pilar, tema e status;
   - `social/referencias/`;
   - `social/posts/AAAA-MM-DD-<slug>/`, com:
     - `arte-01.png`… (carrossel numerado);
     - `stories-01.png`, se houver;
     - `legenda.md` (legenda, hashtags e CTA);
     - `alt.txt` (texto alternativo);
   - `social/fontes-e-creditos.md`, com as licenças.

   Nada é publicado: o usuário publica. Nenhuma integração com conta do Instagram.
4. **Como gerar a arte com qualidade.** O caminho preferido é HTML/CSS ou SVG renderizado para PNG: Playwright headless (`page.screenshot`) ou `resvg`. Assim fica reproduzível e com texto nítido, com template por formato e a fonte da marca embutida.
   - Imagens só livres de direitos ou do usuário, com a licença registrada.
   - Conferir o tamanho e o peso do arquivo.
   - Ferramentas que precisem de instalação nova (winget, pip, npm global) só com o OK do usuário: o lead pede ao techlead.
5. **Pesquisa na internet** (`WebSearch`/`WebFetch`) a cada projeto: tamanhos e proporções atuais do Instagram (feed, carrossel, stories, capa de Reels, zona segura da grade do perfil), limites de legenda e hashtags, boas práticas atuais e referências do nicho. Registre fonte e data. **Pesquise agora** e grave a tabela de partida nos PADROES (Parte 3).
6. **Revisão do lead-social,** checada com comando, sem confiar no relatório:
   - dimensões e peso de cada PNG;
   - texto legível no celular (tamanho mínimo);
   - contraste;
   - grade do perfil coerente;
   - legenda dentro do limite, com CTA;
   - cronograma batendo com as pastas;
   - créditos completos.
7. **Relação com outros setores:** Reels e vídeos são do `lead-video`, e a marca do zero é do `lead-design`. Quem combina os setores é o techlead. O lead-social só aponta: "este post pede um Reels".

## Parte 2: "Como me usar" em TODOS os agentes
Acrescente a seção abaixo, **exatamente nesse formato**, com os marcadores, no fim de cada arquivo:
- os 4 do social;
- os 33 existentes: `agents/techlead.md` e `agents/<área>/*.md` de frontend, backend, dados, infra, design, qa, seguranca e mobile.

Os 4 de vídeo ficam com o outro agente. O app Abajur gera o painel "Como usar" de cada boneco a partir desse bloco.

```markdown
## Como me usar

<!-- abajur:guia -->
- **Pra que eu sirvo:** <1 frase, em linguagem de usuário>
- **Como pedir:** <como o usuário aciona; quase sempre "/techlead <pedido>" e o TechLead me chama; dê 1 exemplo de pedido entre aspas>
- **O que eu preciso de você:** <o que ter em mãos ou deixar na pasta>
- **O que eu entrego e onde:** <arquivos e pastas>
- **Dica:** <1 dica prática>
<!-- /abajur:guia -->
```

Regras do bloco:
- PT-BR, para o usuário final e não para o agente;
- de 5 a 8 linhas, até 700 caracteres;
- sem links, HTML ou código além dos marcadores;
- sem `{{HOME_CLAUDE}}`.

Para o **techlead**, o bloco explica:
- o `/techlead <pedido>`;
- o modo rápido (padrão) e o completo ("modo completo");
- os tipos de projeto do Abajur;
- a retomada.

Para os **subs**: eles são chamados pelo lead deles. O "Como pedir" diz qual lead os chama e com que tipo de pedido ao techlead isso acontece.

## Parte 3: padrões e contratos
- Uma seção "Mídia social" nova no fim de `time-dev/PADROES-TECNICOS.md`:
  - a tabela de tamanhos atuais, com fonte e data;
  - os templates;
  - o render HTML→PNG;
  - o checklist.
- Uma seção "Mídia social" nova no fim de `time-dev/CONTRATOS.md`: a estrutura da pasta `social/` e o que o lead-social entrega ao techlead.
- Atenção: o outro agente está acrescentando a seção "Vídeo" no fim desses mesmos 2 arquivos. Para não sobrescrever:
  - leia o arquivo logo antes de editar;
  - acrescente a sua seção com edição pontual (Edit), sem reescrever o arquivo inteiro;
  - se o Edit falhar porque o arquivo mudou, leia de novo e repita.

## Regras
- **Não mexa** no `agents/techlead.md`, a não ser para acrescentar o bloco "Como me usar".
- **Não mexa** em `skills/techlead/**`, `time-dev/PROTOCOLO.md`, `install.ps1`, `validar.ps1`, `README.md` nem em `agents/video/*`. O techlead integra.
- Rode `./validar.ps1 -Caminho agents` no PowerShell no fim. Reclamações de agentes "não previstos" do social e do vídeo são esperadas, porque o techlead ainda vai ajustar o validador: registre-as.
- Não faça `git add`, `commit` ou `push`, não rode o `install.ps1` e não instale nada.
- Devolva um resumo de até 30 linhas, com as fontes pesquisadas.
