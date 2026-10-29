# R29-FE-A: lead-frontend #1. Escritório com o time inteiro, quem trabalha acordado e quem não trabalha dormindo, e a sala de Vídeo

Leia antes o `R29-_comum.md`.

**Seus caminhos:**
- `packages/office-engine/**`, `packages/brand-assets/**` e `packages/design-tokens/**`;
- `apps/web/src/components/office/**`, `apps/web/src/lib/engine/**` e `apps/web/src/lib/scene/**`;
- `scripts/pixel/**`, se existir: o gerador do layout.

**Não mexa** no resto do `apps/web` (é do R29-FE-B) nem em `apps/desktop` ou `packages/contracts|core|db|hooks` (são do R29-BE).
- O R29-FE-B mostra o painel com o personagem de cada agente e o "Claude Códigos". Combine pelo relatório se precisar de um dado novo da cena. Ele lê de `lib/scene`, que é seu.

## Pedido do usuário (palavras dele, resumidas)
> Mostrar SEMPRE todos os agentes do time nas mesas, com o nome em cima: o TechLead, os 8 leads mais o lead-video e todos os subs. Só quem está trabalhando fica "acordado": animado, clicável para interagir, com painel e mensagens. Quem está ocioso fica dormindo: pose de cochilo na mesa e "zzz" flutuando, sem interação (no máximo um tooltip com o nome). Manter o desempenho com todos visíveis e o "Esconder os nomes" funcionando. Incluir a sala de Vídeo. "Deixar as mesinhas cheias com o pessoal." Cada personagem trabalhado.

## Itens

### A1. Catálogo novo no visual (37 agentes)
- O `packages/contracts/src/agents.ts` já tem a área `video` e 4 agentes novos:
  - `lead-video`: "Lead de Vídeo";
  - `video-editor`: "Editor e Roteirista";
  - `video-finalizador`: "Finalizador (FFmpeg)";
  - `video-motion-designer`: "Motion Designer".
- Leve isso a:
  - `design-tokens`: `AREA_IDS` e uma cor de área `video` no `tokens.json`, regenerada, com os pares de contraste passando;
  - `brand-assets`: `AREA_IDS`, receitas de personagem para os 4 novos, com visual próprio (o editor com fone e claquete, o finalizador com fone de estúdio, o motion com tablet e caneta, o lead com boné de diretor ou algo assim; a escolha é sua) e os testes;
  - `office-engine` e `apps/web/src/lib/engine|scene`.
- Os testes que fixavam 33 passam a esperar 37, com o motivo registrado.

### A2. Sala de Vídeo
- Uma sala ou ala nova no layout (`office-default.json` e o gerador) com as 4 mesas do setor. Itens de cena: tela de edição, luz de estúdio, tripé ou câmera, mesa de som, um ou dois deles, no estilo do kit.
- O layout continua andável e válido (testes do schema e do layout). Ajuste a câmera e o zoom inicial para caber.

### A3. Todos sempre nas mesas, acordados ou dormindo
- No escritório de uma sessão, os 37 agentes do catálogo aparecem **sempre** na mesa deles, com o nome em cima.
- **Acordado** = o agente tem instância viva nessa sessão num estado ativo: trabalhando, pensando, precisa de você, pausado ou erro.
  - Fica animado como hoje e é clicável: abre o painel e as mensagens.
  - Quem anda pela sala para conversar ou entregar continua andando.
- **Dormindo** = sem instância viva na sessão, ou ocioso, entregue ou parado.
  - Pose de cochilo na mesa: cabeça baixa sobre os braços ou encostado, frames novos no kit de pixel.
  - "zzz" flutuando, com animação leve e desligada quando o usuário prefere movimento reduzido. Nesse caso, um "z" parado.
  - **Sem interação**: não abre painel, não mostra cursor de mão, não recebe foco de teclado como alvo de ação.
  - Hover mostra um tooltip só com o nome e "dormindo".
- **Visitantes** (fora do time: o "Claude Códigos", que é a thread principal de uma sessão iniciada no chat do Claude Code sem /techlead, e os ajudantes do Claude Code) continuam como visitantes, nos lugares de visitante e clicáveis quando acordados.
- **Acessibilidade:** o texto acessível da cena diz quantos estão acordados e quem são. Os que dormem não viram 37 itens de foco.
- **"Esconder os nomes"** é o botão do trilho de navegação (`nav.collapse`: "Esconder os nomes" / "Mostrar os nomes").
  - Ele continua funcionando, e o canvas se reajusta ao recolher e expandir o trilho.
  - Além de recolher o trilho, ele passa a esconder também os nomes em cima dos agentes. "Mostrar os nomes" volta os dois.
  - Se o estado do trilho estiver fora dos seus caminhos (`components/shell`), exponha na cena ou no engine uma opção `showNames` e escreva no relatório o ponto exato para o R29-FE-B ligar o botão. Não mexa no shell.

### A4. Desempenho
- Com os 37 visíveis mais os "zzz", o RNF-04 continua valendo: a medição anterior deu p50 de 144,9 fps com 33 agentes na Intel UHD.
- Os dormindo não podem custar como os acordados: animação de cochilo barata, partículas com teto e sem alocação por frame.
- Rode o teste de desempenho do engine que já existir, headless. O `perf:fps` com o app fica para o techlead depois do build.

### A5. Personagens
O texto do personagem de cada agente ("Eu sou…") é do R29-FE-B, no painel. O seu é o visual: cada agente com receita própria e coerente com a área, e os novos de vídeo com cara de vídeo.

## Evidência esperada
- Testes do `office-engine`, do `brand-assets`, do `design-tokens` e do web na sua parte.
- Imagens do teste visual headless ou do preview de pixel (`brand-assets/scripts/preview-pixel.ts`), com:
  - a sala de Vídeo;
  - um agente dormindo com "zzz";
  - o escritório cheio.

  Salve em `docs/qa/evidencias/r29/escritorio/`.
