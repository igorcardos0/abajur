# Identidade sonora — Abajur

| Versão | Data | Autor | Status |
|---|---|---|---|
| 1.0 | 2026-10-27 | design-marca-artes (O0-DS-01.1) | Contrato com o frontend (O1-FE-01) |

## Changelog

- **1.0 (2026-10-27):** versão inicial. Inclui:
  - 8 sons;
  - 3 barramentos;
  - regras de vozes, multidão, repetição e ducking;
  - render offline de referência.

**Contrato:** `packages/brand-assets/sounds/sounds.json`, validado por `sounds/sounds.schema.json` (JSON Schema 2020-12).
Este documento explica as regras; o JSON é a fonte da verdade dos números.

**WAVs de escuta** (48 kHz, 16 bits, mono): `docs/design/previews/sons/<som>.wav`. São gerados por
`pnpm --filter @escritorio/brand-assets sounds` e servem só para ouvir: o app sintetiza em tempo real.
**Formas de onda:** `docs/design/previews/sons/formas-de-onda.png`.

---

## 1. Princípios

1. **Madeira, papel e sino macio.** O som nasce do mesmo escritório aconchegante da cena: teclado, piso de madeira,
   folhas, um carrilhão discreto. Nada de bipe eletrônico, sirene ou som de jogo.
2. **Hierarquia clara.** `precisa-de-voce` é o mais audível e o único que abaixa a cena. Os avisos de UI vêm depois. Os
   sons de cena (teclado, passos, entrega) ficam de fundo.
3. **Nunca repetitivo.** Variações por tecla e por pé, com randomização de afinação, volume e tempo. Assim, 30 agentes
   digitando não viram um loop.
4. **Erro sem alarme.** Graves, macios e curtos. O usuário fica informado, não assustado.
5. **Respeito ao silêncio.** Mudo global e mudo por barramento. A cena se cala com a janela fora de foco, e o ambiente vem
   desligado. Repetição tem limite: depois dele, só o alerta visual.

## 2. Barramentos e volumes padrão

A cadeia é: `fonte → filtro → envelope → ganho da camada → ganho do som → barramento → master → limitador →
destino`.

| Barramento | Ganho padrão | Mudo de fábrica | Fora de foco | Vozes máx. | Sons |
|---|---:|---|---|---:|---|
| `ui` | 0 dB | não | **continua tocando** | 4 | erro, precisa-de-voce, onda-concluida, projeto-entregue |
| `cena` | −4 dB | não | **silencia** | 12 | teclado, passos, entrega |
| `ambiente` | −6 dB | **sim** (desligado por padrão) | silencia | 1 | ambiente |
| master | 0 dB, volume do usuário **0,7** (linear) | — | — | — | limitador `DynamicsCompressorNode`: threshold −6 dB, knee 6, ratio 12, attack 3 ms, release 150 ms |

### Configurações do usuário (para o `design-ux-ui`)

| Controle | Padrão | Notas |
|---|---|---|
| Volume geral | 70 % | Mexe no ganho do master |
| Mudo geral | desligado | Atalho sugerido: `M` com foco na cena. Persistente entre sessões |
| Sons da cena | ligado | Teclado, passos e entrega |
| Avisos | ligado | Erro, precisa de você, onda e projeto |
| Ambiente noturno | **desligado** | Liga o loop `ambiente` |

- A **notificação do Windows** tem som próprio do sistema; o app não toca `precisa-de-voce` em cima dela quando o
  Windows já tocou. Regra: se a notificação nativa foi exibida com som, o app pula o próprio som desse evento.
- **Replay:** acima de 2× de velocidade, só os sons de `ui` tocam, e com o cooldown normal. Teclado e passos ficam mudos.
- **`AudioContext`:** só é criado/retomado depois do primeiro gesto do usuário (regra de autoplay do Chromium).

## 3. Os sons

Todos os tempos em ms, ganhos em dB. As medições são do render de referência (seção 6).

### 3.1 `teclado`

- **Gatilho:** `agent.typing`. O agente está em `working` com ferramenta de edição (`Edit`, `Write`, `NotebookEdit`) e o
  personagem está sentado à mesa, no escritório aberto.
  - A **cena** dispara uma tecla por evento da animação de digitar: ritmo de 6–11 teclas/s em rajadas de 4–18 teclas,
    com pausas de 250–900 ms.
  - Não toca com replay acima de 2×, com a janela fora de foco ou com o agente fora da área visível.
- **Receita:** é um clique de ruído branco num passa-banda, mais uma batida grave em triângulo com queda de afinação.
  Há 4 variantes:

  | Variante | Peso | Passa-banda | Batida | Decaimento |
  |---|---:|---|---|---:|
  | `tecla` | 0,78 | 3400 Hz, Q 1,4 | triângulo 240 → 140 Hz | 18 ms |
  | `tecla-grave` | 0,12 | 2600 Hz, Q 1,2 | 200 → 120 Hz | 22 ms |
  | `espaco` | 0,07 | 1500 Hz, Q 0,9 | 150 → 90 Hz | 40 ms |
  | `enter` | 0,03 | 2200 Hz + segundo toque em 45 ms | 170 → 100 Hz | 26 ms |

- **Volume:** −18 dB.
- **Randomização:** afinação ±120 cents, volume −3…0 dB, atraso 0–12 ms.
- **Vozes:** 6, roubando a mais antiga. Prioridade 2.
- **Multidão:**
  - Só os **4 agentes digitando mais perto do centro da câmera** soam.
  - O teclado cai **3 dB a cada vez que o número de fontes audíveis dobra**: 1 fonte = 0 dB, 2 = −3 dB, 4 = −6 dB.
  - Assim, um escritório cheio soa como um murmúrio de teclas, não como chuva de granizo.

### 3.2 `passos`

- **Gatilho:** `agent.footstep`. Dispara em cada quadro de apoio do pé na animação de andar (chegar pela porta, ir
  entregar o relatório, voltar à mesa). Esquerdo e direito alternam.
- **Receita:** ruído marrom com passa-baixa de 520 Hz (corpo, 70 ms), seno de 110 → 55 Hz (baque, 60 ms) e ruído rosa
  com passa-alta de 2,5 kHz (raspada do sapato, −20 dB). O `direito` é um pouco mais grave.
- **Volume:** −16 dB.
- **Randomização:** ±80 cents, −2…0 dB, atraso 0–8 ms.
- **Vozes:** 4. Prioridade 3.

### 3.3 `entrega`

- **Gatilho:** `agent.delivered`. O personagem chega a quem o chamou e entrega o relatório (`SubagentStop` com
  relatório).
- **Receita:**
  - duas folhas de papel: ruído rosa em passa-banda de 2,8 → 5,2 kHz (linear, 160 ms) e uma segunda folha em 3,6 kHz;
  - depois, dois toques de sino em seno: Mi5 (659,25 Hz) em 200 ms e Si5 (987,77 Hz) em 290 ms, com oitava a −22 dB.
- **Volume:** −12 dB. Duração ≈ 820 ms.
- **Randomização:** ±30 cents.
- **Vozes:** 2. Cooldown de 300 ms. Prioridade 5.

### 3.4 `erro`

- **Gatilho:** `agent.error` (`PostToolUseFailure` ou agente entrando em `error`). Os erros se agrupam: não toca se outro
  erro tocou há menos de **1,5 s**.
- **Receita:** duas notas descendentes, Lá3 (220 Hz) e Fá3 (174,61 Hz) a 170 ms, em triângulo com passa-baixa de
  900 Hz, mais um seno uma oitava abaixo. Ataque de 10 ms (macio) e decaimento de 320 ms.
- **Volume:** −14 dB. Duração ≈ 660 ms.
- **Vozes:** 1 (rejeita novos). Prioridade 7.
- **Por que não alarma:** é grave e curto, sem onda quadrada, sem agudo e sem repetição.

### 3.5 `precisa-de-voce`

- **Gatilho:** `session.needs-you`. Pode ser um pedido de permissão (`PermissionRequest`), uma pergunta do TechLead
  (`AskUserQuestion`) ou uma aprovação de plano pendente, em qualquer sessão.
- **Receita:**
  - carrilhão de duas notas subindo uma quarta: Lá5 (880 Hz) e Ré6 (1174,66 Hz) a 180 ms;
  - parcial de sino inarmônico a 2,76× (−21 dB);
  - fundamental suave em triângulo, uma oitava abaixo;
  - decaimento de 700 ms.
- **Volume:** **−6 dB**, o mais alto do sistema. Duração ≈ 1,25 s.
- **Ducking:** enquanto toca, o barramento `cena` desce **−10 dB** (ataque 40 ms, sustenta 900 ms, solta 400 ms).
- **Repetição e silêncio:**
  - Se o pedido continuar pendente, repete a cada **30 s**, no máximo **2 vezes** (até 60 s).
  - Depois disso, fica em **silêncio**: continuam só o alerta visual (pulso rosa) e a notificação do Windows.
  - Para de repetir quando o pedido é respondido, a sessão é aberta no app ou o usuário silencia o alerta.
  - Vários pedidos em até **2 s** tocam uma vez só (coalescência). Cooldown global de 10 s entre chamados novos.
- **Vozes:** 1. Prioridade 10, a mais alta.

### 3.6 `onda-concluida`

- **Gatilho:** `wave.completed`. O `status.md` da sessão marca a onda como concluída, ou o TechLead fecha a onda.
- **Receita:** acorde de Sol maior arpejado em 70 ms: Sol4 (392), Si4 (493,88) e Ré5 (587,33). Triângulo com passa-baixa
  de 2,5 kHz, mais seno, com decaimento de 520–600 ms. É curto e caloroso.
- **Volume:** −12 dB. Duração ≈ 860 ms. Cooldown de 2 s. Prioridade 6.

### 3.7 `projeto-entregue`

- **Gatilho:** `project.delivered`. O TechLead entrega o relatório final da sessão.
- **Receita:**
  - arpejo ascendente de Dó maior: Dó5, Mi5, Sol5 e Dó6 a cada 110 ms, em seno + triângulo;
  - abre num acorde sustentado Dó4–Mi4–Sol4 em triângulo com passa-baixa de 1,8 kHz (ataque 150, decaimento 300 até
    0,5, sustenta 400, solta 800, linear);
  - um brilho de ruído branco com passa-alta de 7 kHz (−36 dB).
- **Volume:** −7 dB. Duração ≈ **2,05 s**. Prioridade 9. Cooldown de 10 s.

### 3.8 `ambiente` (opcional, **desligado por padrão**)

- **Gatilho:** `scene.ambient`. Toca com o escritório aberto e o ambiente ligado em Configurações > Sons, e entra com fade
  de 4 s. Não toca com a janela fora de foco, com o app em segundo plano nem em replay.
- **Receita:** tom de sala em ruído marrom com passa-baixa de 320 Hz, mais um bordão de seno em Lá2 (110 Hz) e Mi3
  (164,81 Hz, +3 cents), muito baixo. É um loop procedural de 16 s, com crossfade de 4 s: o app gera um buffer novo de
  ruído a cada ciclo, então nunca repete igual.
- **Volume:** −20 dB, e o barramento ainda desce −6 dB. Prioridade 0.

## 4. Como cada receita vira nós da Web Audio API (mapa 1:1)

| Campo do JSON | Nó / chamada |
|---|---|
| `source.type: "oscillator"`, `waveform`, `frequencyHz`, `detuneCents` | `new OscillatorNode(ctx, { type: waveform, frequency, detune })` |
| `source.frequencyRamp` | `osc.frequency.setValueAtTime(f0, t)` + `exponentialRampToValueAtTime(toHz, t + d)` ou `linearRamp…` |
| `notes[]` | Um `OscillatorNode` por nota, `start(t + startMs)`, cada um com o próprio `GainNode` de envelope |
| `source.type: "noise"`, `color` | `AudioBufferSourceNode` com buffer de ruído (seção 5), `start(t)` / `stop(t + duração)` |
| `filter` | `new BiquadFilterNode(ctx, { type, frequency, Q: q, gain: gainDb })`. **Q segue a Web Audio:** em lowpass/highpass é ressonância **em dB** (0 = sem pico); nos demais é Q linear |
| `filter.frequencyRamp` | `filter.frequency.setValueAtTime` + rampa |
| `envelope` (ADSR + hold) | `GainNode.gain`: veja o bloco abaixo |
| `gainDb` da camada e do som | `GainNode` com `10 ** (dB / 20)` |
| `randomize.pitchCents` | Soma ao `detune` dos osciladores; no ruído, multiplica a frequência do filtro por `2 ** (cents / 1200)` |
| `randomize.gainDb`, `startJitterMs` | Ganho extra do disparo e atraso do `start` |
| `bus` | `GainNode` do barramento (`ui`/`cena`/`ambiente`) → master → `DynamicsCompressorNode` → `destination` |
| `duck` | Rampas lineares no `gain` do barramento alvo |
| `maxVoices`, `voiceSteal`, `priority`, `cooldownMs`, `crowd`, `repeat` | Lógica do gerenciador de vozes do app (não são nós) |

Esta é a sequência do envelope no `GainNode`. Com `curve: "exponential"`, os alvos 0 viram 0,0001:

```
g.setValueAtTime(0, t0)
g.linearRampToValueAtTime(1, t0 + A)
g.[exponential|linear]RampToValueAtTime(S, t0 + A + D)     // S = sustain
g.setValueAtTime(S, t0 + A + D + H)                        // H = hold
g.[exponential|linear]RampToValueAtTime(0.0001 | 0, t0 + A + D + H + R)
g.setValueAtTime(0, t0 + A + D + H + R)
```

A duração de uma voz é `A + D + H + R`. O `stop()` do oscilador ou do buffer vai nesse instante.

## 5. Buffers de ruído

O app preenche um `AudioBuffer` mono, com 1–2 s, gerado uma vez e reaproveitado com offset aleatório. Usa exatamente
estes algoritmos, os mesmos do render offline (`scripts/lib/synth.ts`):

- **Branco:** `x = random() * 2 − 1`.
- **Rosa** (filtro econômico de Paul Kellet):
  - `b0 = 0,99765·b0 + w·0,099046`;
  - `b1 = 0,963·b1 + w·0,2965164`;
  - `b2 = 0,57·b2 + w·1,0526913`;
  - `x = (b0 + b1 + b2 + w·0,1848) · 0,25`.
- **Marrom** (integração com vazamento): `last = (last + 0,02·w) / 1,02`, `x = last · 3,5`.

## 6. Render de referência e medição

`node scripts/render-sounds.ts` sintetiza cada receita offline em Node puro e grava o WAV. Ele usa a mesma matemática dos
nós:
- oscilador por acumulador de fase, com quadrada e dente de serra limitadas em banda (PolyBLEP);
- coeficientes de biquad da especificação da Web Audio;
- rampas lineares e exponenciais.

O script falha se algum pico passar de −1 dBFS. Cada WAV é a sequência `preview` do som: teclado e passos tocam uma
rajada; os outros, um disparo.

| Som | Barramento | Duração | Pico (dBFS) | RMS (dBFS) | Arquivo |
|---|---|---:|---:|---:|---|
| teclado | cena | 3977 ms | −23,5 | −48,7 | `docs/design/previews/sons/teclado.wav` |
| passos | cena | 2300 ms | −21,2 | −45,5 | `docs/design/previews/sons/passos.wav` |
| entrega | cena | 1100 ms | −19,8 | −37,6 | `docs/design/previews/sons/entrega.wav` |
| erro | ui | 1000 ms | −13,9 | −33,2 | `docs/design/previews/sons/erro.wav` |
| precisa-de-voce | ui | 1600 ms | −5,8 | −24,7 | `docs/design/previews/sons/precisa-de-voce.wav` |
| onda-concluida | ui | 1200 ms | −10,1 | −26,7 | `docs/design/previews/sons/onda-concluida.wav` |
| projeto-entregue | ui | 2500 ms | −11,1 | −26,6 | `docs/design/previews/sons/projeto-entregue.wav` |
| ambiente | ambiente | 16000 ms | −22,0 | −34,6 | `docs/design/previews/sons/ambiente.wav` |

- Os WAVs saem no nível da receita, sem o ganho do barramento e do master. Eles mostram como cada som soa no app com o
  volume no máximo.
- A duração do WAV inclui a folga da sequência `preview`, por isso é maior que o `durationMs` do som.

## 7. Acessibilidade

- O som **nunca é o único aviso**. Todo evento sonoro tem um equivalente visual (estado, balão, alerta, notificação) e
  um texto na lista acessível (RF-22).
- O `prefers-reduced-motion` não desliga o som. O mudo é uma preferência separada e persistente.
- Não há frequência acima de 7 kHz em nível relevante nem rajada repetitiva acima de 3 por segundo nos avisos.
