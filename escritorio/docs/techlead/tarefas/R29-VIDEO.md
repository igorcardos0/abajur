# R29-VIDEO: setor de Vídeo no time de agentes (lead-video e 3 subs)

O usuário quer um setor novo no time global de agentes do Claude Code, focado em **Reels, Stories, Shorts e YouTube**.

O que ele pediu, nas palavras dele:
- "a ideia é o vídeo vir com som e organizado, então passa inteligência pra esses agentes, pesquisa na Internet etc.";
- nomes de cargo padronizados: "tipo videomaker, editor…";
- antes de começar, ele escolhe o formato e se o trabalho parte de **vídeo bruto** ou **do zero por prompt**.

## Onde fica o time (fonte da verdade)
- `C:\Users\igord\Desktop\AGENTES`, com `agents/`, `skills/techlead/`, `time-dev/`, `install.ps1` e `validar.ps1`. Leia o `README.md` da raiz.
- Modelo a seguir, lendo **inteiros** antes de escrever:
  - `agents/design/lead-design.md` e os 3 subs dele;
  - `agents/frontend/lead-frontend.md`;
  - `time-dev/PROTOCOLO.md`, `time-dev/PADROES-TECNICOS.md` e `time-dev/CONTRATOS.md`.
- Mesmo formato de frontmatter, mesmas seções, mesmo tom, mesmo placeholder `{{HOME_CLAUDE}}`. Os subs têm `disallowedTools: Agent`.

## Os 4 agentes (nomes fixos, já usados pelo app Abajur)

| Arquivo | `name` | Cargo | Foco |
|---|---|---|---|
| `agents/video/lead-video.md` | `lead-video` | Lead de Vídeo (o videomaker e diretor) | Recebe do techlead, decompõe, delega, revisa e corrige |
| `agents/video/video-editor.md` | `video-editor` | Editor e Roteirista | Roteiro, gancho, estrutura, decupagem do bruto, corte e montagem (timeline/EDL), ritmo, trilha e narração no lugar certo |
| `agents/video/video-finalizador.md` | `video-finalizador` | Finalizador (FFmpeg) | FFmpeg e render: encode por plataforma, conformação de proporção e fps, cor básica, **mixagem e loudness**, verificação técnica com ffprobe e ebur128, render reproduzível por script |
| `agents/video/video-motion-designer.md` | `video-motion-designer` | Motion Designer | Motion e textos animados, legendas (transcrição, SRT/ASS, legenda queimada com estilo), thumbnail e capa, zonas seguras, elementos de marca |

## O que os prompts precisam garantir ("inteligência")
1. **Pesquisa na internet antes de decidir.** Os agentes usam `WebSearch` e `WebFetch` para confirmar as especificações **do momento**, porque elas mudam:
   - duração máxima, resolução, proporção, fps, bitrate, codec e áudio de cada plataforma;
   - zonas seguras da interface;
   - tamanho da capa e da thumbnail;
   - legendas e boas práticas atuais de gancho e retenção.

   Registre a fonte e a data no projeto. **Você também pesquisa agora** e grava a tabela de partida com as fontes nos padrões (item 4). Os agentes revalidam em cada projeto.
2. **O vídeo sai com som.** Trilha, narração (TTS ou voz do usuário), efeitos sonoros e ambiência, com:
   - ducking da trilha sob a voz;
   - loudness normalizado para a plataforma, pesquisado (ex.: alvo integrado em LUFS e true peak), medido com `ffmpeg -af ebur128`/`loudnorm` em duas passadas;
   - nenhum clipping;
   - silêncio só quando for intencional.

   Vídeo mudo é reprovado na revisão, salvo pedido explícito.
3. **Licenças.** Toda música, efeito, fonte e imagem tem licença compatível, registrada em `CREDITOS.md`. Use fontes livres conhecidas (bibliotecas de áudio de uso livre, Creative Commons com atribuição) **pesquisadas e conferidas**. Nada de material protegido sem licença.
4. **Organizado.** Estrutura padrão de pasta do projeto de vídeo, definida nos CONTRATOS:
   - `video/00-briefing.md`;
   - `01-roteiro.md`, com tempo por cena;
   - `02-assets/{bruto,musica,sfx,narracao,imagens,fontes}`;
   - `03-edicao/`, com a timeline/EDL em JSON ou script;
   - `04-render/`;
   - `05-entrega/`, com o vídeo final por formato, a thumbnail ou capa, as legendas `.srt` e o `CREDITOS.md`;
   - nomes de arquivo padronizados;
   - render **reproduzível**: um script que refaz o vídeo final do zero a partir dos assets e da EDL.
5. **Os dois pontos de partida:**
   - **vídeo bruto**: decupagem (transcrição com tempos, melhores trechos), corte, legendas e trilha;
   - **do zero por prompt**: roteiro, assets gerados ou livres (imagens, b-roll livre, motion, texto animado), narração TTS, trilha e legendas.

   O lead-video **exige** do techlead o formato e o ponto de partida antes de começar. Se faltarem, devolve `BLOQUEADO` com as 2 perguntas.
6. **Ferramentas.** FFmpeg e ffprobe são a base. Opcionais, conforme o caso: Whisper (faster-whisper ou whisper.cpp) para transcrever, um TTS local para narração (ex.: Piper ou Kokoro) e Remotion ou ASS/drawtext para motion.
   - **Instalar qualquer coisa** (winget, pip, npm global, modelos) só com o OK do usuário: o lead pede ao techlead.
   - Serviço pago ou com chave (ex.: TTS em nuvem) só com o OK e a chave fornecida pelo usuário.
   - Antes de tudo, verifique o que já está instalado.
7. **Revisão do lead-video**, com checklist próprio e checado com comandos, sem confiar no relatório do sub:
   - `ffprobe` (resolução, proporção, fps, codec, duração dentro do limite);
   - loudness medido;
   - sincronia da legenda;
   - zonas seguras numa imagem de conferência;
   - thumbnail no tamanho certo;
   - créditos completos;
   - o script de render refaz o mesmo arquivo.
8. **Formatos.** Cada formato tem seu preset (9:16 para Reels, Stories e Shorts; 16:9 para YouTube). Um mesmo projeto pode sair em mais de um formato com reenquadramento.

## O que você entrega (só estes arquivos)
- `agents/video/lead-video.md`, `video-editor.md`, `video-finalizador.md` e `video-motion-designer.md`.
- Uma seção "Vídeo" nova no fim de `time-dev/PADROES-TECNICOS.md`, com:
  - a tabela de especificações por plataforma, com fonte e data;
  - os presets de FFmpeg testados no papel;
  - os alvos de loudness;
  - o checklist técnico.
- Uma seção "Vídeo" nova no fim de `time-dev/CONTRATOS.md`: a estrutura de pastas, a EDL ou timeline e o que o lead-video entrega ao techlead.

**Não mexa** no `agents/techlead.md`, no `skills/techlead/**`, no `time-dev/PROTOCOLO.md`, no `install.ps1`, no `validar.ps1` nem no `README.md`. O techlead faz essa integração.

- Rode `./validar.ps1 -Caminho agents` (PowerShell) no fim. Se ele reclamar só de contagem de agentes, registre no resumo: o techlead ajusta o validador.
- Não faça `git add`, `commit` ou `push`, e não rode o `install.ps1`.
- Devolva um resumo de até 30 linhas, com as fontes pesquisadas e as decisões.
