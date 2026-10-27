# ADR-006: Cena isométrica com PixiJS e sprites gerados do kit de pixel art

- Status: Proposto · Data: 2026-10-27

## Contexto
A cena tem 33 personagens únicos animados, pathfinding, iluminação e sons. Precisa rodar a pelo menos 55 fps, ter arte original sem assets de terceiros e ser determinística para os testes visuais.

## Decisão
- **Motor:** `packages/office-engine` com PixiJS (WebGL), grid isométrico 2:1 e ordenação por profundidade.
- **Arte:** o lead-design entrega o kit de pixel art como **dados** (camadas, paleta, frames e receita por agente). O motor compõe as texturas em runtime, com cache em atlas.
- **Movimento:** pathfinding A* no grid.
- **Estado:** vem do reducer puro `office-state` (`packages/core`), o mesmo para o ao vivo e para o replay.
- **Sons:** WebAudio procedural.

## Alternativas
- **SVG/DOM.** Perde desempenho com 33 agentes e muitas animações.
- **Canvas 2D puro.** Viável, mas sem batching na GPU.
- **Phaser.** É um framework de jogo inteiro, mais do que o necessário.
- **PNGs desenhados à mão.** Exigem um artista e limitam a geração de 33 personagens únicos.

## Consequências
- Visual consistente e escalável.
- Testes visuais com relógio fixo.
- O kit de dados vira um contrato entre design e frontend, com schema.
