# Acessibilidade — WCAG 2.2 AA (RNF-10)

| Versão | Data | Autor |
|---|---|---|
| 1.0 | 2026-10-27 | design-ux-ui (O0-DS-01.3) |

Vale para todas as telas. A cena isométrica tem alternativa completa em texto (lista acessível, RF-22). Verificação
na O1/O3: axe sem violações nos painéis, revisão manual com **NVDA** e **Narrador do Windows**, teclado sem mouse em todos
os fluxos de `fluxos.md`.

## 1. Contraste (1.4.3, 1.4.6 parcial, 1.4.11)

- Todos os pares de cor dos tokens estão em `docs/design/contraste.md` (gerado; **513 pares, 0 abaixo do alvo**):
  texto 4,5:1; texto grande 3:1; componente e foco 3:1; desabilitado 3:1 por política do app.
- Regras de uso que garantem os números:
  - `color.fg.tertiary` só sobre `color.surface.app`, `color.surface.base`, `color.surface.raised` e `color.surface.inset`;
  - sobre `color.surface.selected` só `color.fg.strong`, `color.fg.primary`, `color.fg.secondary`, `color.fg.link` e
    chips (que têm fundo próprio); nunca texto de área/estado solto;
  - texto vermelho de menu em hover usa `menu.item-danger-hover`;
  - os marcadores da linha do tempo ficam só sobre `timeline.track-bg`, nunca sobre `timeline.progress-fill`;
  - divisórias (`color.line.subtle`) são decorativas: nenhum componente depende só delas.
- O anel de seleção e o halo da cena contra o piso são verificados no kit de pixel art (`docs/design/pixel-art.md`).

## 2. Foco (2.4.3, 2.4.7, 2.4.11)

- Anel de foco em todos os interativos: `color.focus.ring`, `focus.ring.width` (2 px) com `focus.ring.offset` (2 px) na
  cor do fundo; só com `:focus-visible`. Sobre o botão primário o afastamento garante o contraste (o anel nunca encosta
  no âmbar).
- **Foco não encoberto (2.4.11):** barra de título, HUD, rodapés fixos (Novo projeto) e gavetas nunca cobrem o elemento
  focado: rolagem com `scroll-padding` igual à altura do que é fixo; ao focar um agente atrás do painel, a câmera desloca.
- Ordem de foco = ordem visual (cada spec tem a sua). `F6`/`Shift+F6` saltam entre regiões.
- Foco inicial: título da tela ao navegar; título do painel ao abrir; título do cartão de permissão (nunca um botão de
  aprovar); **Cancelar** nos diálogos nativos.
- Ao fechar painel, gaveta, popover ou diálogo, o foco volta para quem abriu.

## 3. Teclado (2.1.1, 2.1.2, 2.1.4)

- Tudo funciona sem mouse, inclusive a cena (Tab/setas/Enter, `escritorio.md` §4.3) e a lista acessível (`grid`).
- Nenhuma armadilha de foco (as gavetas não modais deixam sair com `Esc`/`F6`).
- Atalhos de uma tecla (`M`, `L`, `F`, `+`, `-`, `0`, `[`, `]`, `,`, `.`, `Espaço`) só valem com o foco na cena, no
  HUD ou na linha do tempo (2.1.4); os globais usam `Ctrl`. Mapa em `README.md` §6.
- Nenhum atalho aprova permissão, para agente ou apaga.

## 4. Alvos e gestos (2.5.7, 2.5.8)

- Alvo mínimo `size.target.min` (24 × 24 px), recomendado `size.target.default` (32 px); botões da UI de 28 a 40 px
  (`button.height.*`); itens de lista com `scene-list.row-height`.
- Personagens na cena com zoom 1× podem ter menos de 24 px: a exceção de **equivalente** vale (a lista acessível faz o
  mesmo), e o zoom padrão é ≥ 2×.
- **Arrastar (2.5.7):** mover a câmera tem alternativa (`Shift+setas`, "Mostrar o escritório inteiro", seguir agente);
  o seek do replay tem clique e teclado; sliders têm setas.

## 5. Leitor de tela (1.3.1, 4.1.2, 4.1.3)

- Landmarks em toda tela: `banner` (barra de título), `navigation`, `main`, `complementary` (painel do agente),
  `region` (faixas, toasts).
- Nomes acessíveis completos e montados pelo app (nunca com texto não confiável no lugar do rótulo).
- Ícones decorativos com `aria-hidden`; ícones com significado (estado, área, origem) sempre acompanhados de texto.
- Conteúdo não confiável é lido com a origem antes ("Saída do Bash, conteúdo de fora do app").
- Retratos: `alt` = rótulo do agente; a fachada do prédio: `role="img"` com resumo.
- Gráficos: `figure` + resumo + tabela equivalente (`metricas.md` §9).
- Segredo mascarado: "segredo mascarado, tipo aws".

## 6. Regiões vivas (4.1.3)

| Região | Politeness | O que anuncia | Limite |
|---|---|---|---|
| Faixas globais | assertiva (G1, G2, G8) / polida (demais) | Mudança de estado global | 1 por mudança |
| Toasts | polida (assertiva para precisa de você e erro de ação) | Resultado de ação | — |
| Prédio | polida | Sessão nova, sessão precisa de você | 1 a cada 10 s, agrupado |
| Cena | polida | Agente selecionado | a cada seleção |
| Lista acessível | polida | Mudanças de estado (Só importantes / Todas / Nenhuma) | 1 a cada 5 s, agrupado |
| Painel | polida (assertiva no aviso de pausa) | Status da mensagem, pausa, liberação | por evento |
| Console | polida (`log`) | Fala nova do TechLead (resumo), pedido novo | por item |
| Replay | polida | Salto para marcador | por salto; desligada enquanto toca |

Nada anuncia a cada segundo (o contador de pausa é `role="timer"` com `aria-live="off"`).

## 7. Tempo (2.2.1, 2.2.2)

- **Pedidos com validade** (`expiresAt`, negação automática em 30 min, SR-095): o cartão mostra "expira em N min";
  com 5 min restantes, aviso no cartão e anúncio único (o prazo é um controle de segurança; não dá para estender, mas
  você é avisado antes).
- **Pausa com limite** (timeout do hook): contador sempre visível, aviso com 1 min e anúncio na liberação.
- **Toasts informativos** somem em `motion.duration.toast-hold`, mas os de "precisa de você" e de erro ficam até você
  dispensar; passar o mouse ou focar um toast segura o tempo.
- **Movimento automático (2.2.2):** a cena se mexe sozinha e por mais de 5 s. O menu ⋯ do HUD tem **Pausar as
  animações da cena** (congela todas as animações; o estado continua atualizando por balões de estado, ícones e lista),
  além do movimento reduzido.

## 8. Movimento (2.3.1, 2.3.3 parcial)

- `prefers-reduced-motion: reduce` **ou** Aparência > Movimento > Reduzido (`data-motion="reduce"`), com "Completo"
  (`data-motion="full"`) para quem quer o movimento mesmo com o sistema em reduzido.
- Reduzido: sem pulso (halo fixo, `motion-reduced.pulse.opacity-min`); personagens com 2 quadros ou teletransporte; CRT
  sem rolar; transições de UI ≤ 80 ms (`motion-reduced.duration.*`); câmera em corte seco.
- Nada pisca mais de 1 vez por segundo; o pulso de 1,6 s é suave (100 → 60 %); nenhum flash (2.3.1).
- O som é independente do movimento.

## 9. Cor e som nunca sozinhos (1.4.1, 1.3.3)

- Área = ícone `area-<id>` + nome; estado = ícone `status-<id>` + rótulo; na cena, também balão e pose.
- Marcadores do replay: forma + cor + texto; erros nos gráficos: hachura + rótulo.
- Todo som tem equivalente visual (balão, pose, chip, faixa, notificação) e texto na lista acessível.

## 10. Texto (1.4.4, 1.4.10, 1.4.12, 1.4.13)

- Tamanhos em rem: **Tamanho da interface** 100 / 112,5 / 125 / 150 % (Aparência) e o zoom da janela
  (`Ctrl+=`/`Ctrl+-`/`Ctrl+0`, fator do Electron até 200 %, dependência da casca). A partir de 150 % a faixa vira
  compacta e as gavetas assumem.
- Sem altura fixa em caixas de texto (espaçamento de texto 1.4.12 não corta nada).
- Tooltips e popovers (1.4.13): ficam enquanto o mouse está neles, fecham com `Esc` e não cobrem o elemento que os abriu.

## 11. Formulários e erros (3.3.1–3.3.4, 3.3.7, 3.3.8)

- Rótulo visível em todo campo; obrigatórios marcados em texto ("obrigatório").
- Erro diz o que aconteceu e como resolver, associado ao campo (`aria-invalid` + `aria-describedby`); ao enviar com
  erro, o foco vai ao primeiro campo com problema.
- Ações críticas com confirmação nativa e **Cancelar** como padrão (3.3.4).
- **Entrada redundante (3.3.7):** configurar a chave a partir do Novo projeto abre um `Sheet` e o formulário não se perde.
- **Autenticação acessível (3.3.8):** a chave da API aceita colar; nenhum teste cognitivo.

## 12. Ajuda consistente (3.2.6)

`Ctrl+/` (Atalhos) e o item "Atalhos" no menu ⋯ do cabeçalho ficam sempre no mesmo lugar; a ajuda de cada controle
crítico (pausa, modo, hooks) fica no tooltip do próprio controle.

## 13. Checklist por tela (para o QA)

| Tela | Teclado | Leitor de tela | Foco visível | Contraste | Movimento reduzido | Região viva |
|---|---|---|---|---|---|---|
| Prédio | cartões, filtros, menus | `article` + `h3`, fachada `img` | sim | tokens | pulso → halo | polida, 10 s |
| Escritório | cena, HUD, lista (`grid`) | lista completa, seleção anunciada | anel + contêiner | tokens + kit | 2 quadros, sem pulso, câmera em corte | polida, 5 s |
| Painel | barra, composer, seções | `complementary`, status por texto | sim | tokens | corte | polida/assertiva (pausa) |
| Replay | transporte, `slider`, lista de marcadores | `aria-valuetext` | sim | tokens | teletransporte ≥ 4× | por salto |
| Métricas | tabelas, seletores | `figure` + tabela | sim | tokens | sem animação | — |
| Console | formulário, cartões, composer | `log`, `fieldset` | sim | tokens | corte | polida |
| Novo projeto | formulário | `fieldset`/`legend` | sim | tokens | corte | resultado do seletor |
| Configurações | seções, switches, sliders | `h2` por seção | sim | tokens | — | toasts |
| Diálogos nativos | do Windows | do Windows | do Windows | do Windows | — | — |

## 14. Tokens

`color.focus.ring`, `focus.ring.width`, `focus.ring.offset`, `size.target.min`, `size.target.default`,
`button.height.sm`, `button.height.md`, `button.height.lg`, `scene-list.row-height`, `motion-reduced.duration.ui`,
`motion-reduced.pulse.opacity-min`, `motion.duration.toast-hold`, `timeline.track-bg`, `timeline.progress-fill`,
`menu.item-danger-hover`.
