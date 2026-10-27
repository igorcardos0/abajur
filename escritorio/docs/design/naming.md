# Nome do app — propostas

| Versão | Data | Autor | Status |
|---|---|---|---|
| 1.0 | 2026-10-27 | design-marca-artes (O0-DS-01.1) | Proposta. O usuário decide no fim da onda 0 |

**Recomendado (provisório em todo o material): Abajur.**

"Escritório" continua sendo o nome de código. A marca é só o **nome de exibição** (menu Iniciar, instalador, título da
janela, notificações). Os identificadores técnicos **não mudam** com o nome:

| Identificador | Valor fixo |
|---|---|
| Escopo npm | `@escritorio/*` |
| Pasta de dados | `%LOCALAPPDATA%\Escritorio` |
| `userData` do Electron | `Escritorio` |
| Protocolo do renderer | `app://escritorio` |

Trocar o nome depois custa pouco: o símbolo não depende do nome. Cada proposta já tem o próprio wordmark em
`packages/brand-assets/logos/wordmark-<id>.svg`. Os lockups horizontais são gerados pelo `scripts/build-logos.ts` a partir
da constante `RECOMMENDED` em `scripts/lib/brand.ts`.

Preview: `docs/design/previews/marca/naming-comparativo.png`. Mostra as 3 propostas escritas no lettering do logo, ao lado
do símbolo, em fundo escuro.

---

## 1. Território semântico

O app mostra um escritório aconchegante **à noite**. Abajures e janelas acesas, um time trabalhando enquanto você
acompanha. O nome deve nascer desse lugar, não do vocabulário de observabilidade. Palavras como *monitor*, *trace*,
*ops*, *agent*, *hub*, *pilot*, *lens* e *dash* estão gastas e já são marcas de produtos conhecidos do setor.

São três eixos possíveis:

- **a luz:** o que fica aceso enquanto o time trabalha;
- **o tempo:** o turno da noite, o trabalho que avança fora do horário;
- **o lugar e o ofício:** a porta por onde os agentes entram, o trabalho em si.

## 2. Critérios

| # | Critério | Como avaliamos |
|---|---|---|
| C1 | Curto | ≤ 7 letras, 2–3 sílabas |
| C2 | Pronunciável em PT-BR, sem ambiguidade de leitura | Uma leitura só, sem sílaba estrangeira |
| C3 | Funciona como nome de app | Menu Iniciar, título de janela, "Desinstalar X", notificação "X — …" |
| C4 | Evoca o escritório aconchegante e o time trabalhando | Ligação direta com a cena |
| C5 | Distinto de produtos de observabilidade e de agentes | Busca na web (seção 4) |
| C6 | Tem variante ASCII limpa | Para arquivos, sem acento |
| C7 | Funciona em frases do produto | "Abrir o X", "O X precisa de você" |
| C8 | Soa bem para quem assiste ao vídeo | Inclusive quem não fala português |

## 3. Propostas

### 3.1 Abajur — recomendada

- **Significado:** a luminária de mesa com cúpula. A palavra vem do francês *abat-jour*.
- **Justificativa:**
  - É o objeto que define o clima da cena: a luz quente sobre a mesa à noite.
  - É também a metáfora do produto. O abajur fica aceso enquanto o time trabalha e ilumina o que antes estava no escuro.
  - O próprio plano descreve o problema: o time trabalha "no escuro".
  - É curto, concreto e simpático, e o desenho do símbolo já o mostra.
- **Nas frases do produto:**
  - "Abrir o Abajur"
  - "O Abajur precisa de você" → nas notificações, o título é "Abajur" e o corpo é "O TechLead precisa de você"
  - "Desinstalar o Abajur"
  - "Abajur — 3 sessões ativas"
- **Variante ASCII:** `Abajur` (o nome já é ASCII, sem acento nenhum, o que é raro em português).
- **Riscos:**
  - Na busca na web, o nome se confunde com lojas de iluminação, porque "abajur" é uma palavra comum.
  - Existe um app de iOS pequeno chamado "Luz de Leitura - Abajur", que transforma a tela numa luminária. É outra
    categoria.
  - Para quem não fala português, a palavra pode soar exótica. O lado bom é que ela é memorável.
- **Nota:** 8 critérios atendidos. O C5 tem ressalva: não há conflito no setor, mas a busca genérica é poluída.

### 3.2 Serão

- **Significado:** o trabalho feito à noite, além do expediente ("fazer serão"). Também quer dizer o próprio período da
  noite.
- **Justificativa:**
  - Descreve exatamente o que a cena mostra: um time trabalhando à noite, com luz acesa.
  - Tem um tom afetivo, de dedicação e não de pressa.
- **Nas frases do produto:**
  - "Abrir o Serão"
  - "O Serão precisa de você"
  - "Desinstalar o Serão"
- **Variante ASCII:** `Serao`. A forma perde o til e pode ser lida "Se-ra-o".
- **Riscos:**
  - No Brasil o uso é mais antigo ou regional. Muita gente fala "virar a noite" ou "hora extra", e parte do público pode
    não reconhecer a palavra.
  - O "ão" é difícil para quem não fala português (vídeos para fora).
  - O nome lembra "Serato" (software de DJ) e "Serpro" (empresa pública) só de longe. A busca não achou produto com o mesmo
    nome.
  - Pode sugerir hora extra e cansaço, o oposto do conforto pretendido.
- **Nota:** 6 critérios atendidos (C2 e C8 com ressalva; C6 fraco).

### 3.3 Batente

- **Significado:** é o batente da porta, por onde os agentes entram na cena. "Pegar no batente" também quer dizer
  trabalhar, no coloquial brasileiro.
- **Justificativa:**
  - Tem duplo sentido literal: a porta do escritório e o trabalho em si.
  - É brasileiro, com personalidade, e descreve a vida do time.
- **Nas frases do produto:**
  - "Abrir o Batente"
  - "O Batente precisa de você"
  - "Desinstalar o Batente"
- **Variante ASCII:** `Batente`.
- **Riscos:**
  - É gíria: soa informal e pesado ("bate").
  - Fora do Brasil não tem significado nenhum.
  - Evoca mais obrigação do que aconchego.
  - É o nome mais longo dos três (7 letras).
  - A busca não achou produto com o mesmo nome. A semelhança com "Batify" e "The Bat!" é só na grafia.
- **Nota:** 6 critérios atendidos (C4 parcial, C8 fraco).

## 4. Checagem básica de conflito

Busca feita em 2026-10-27 com a ferramenta `WebSearch`, nome + "app"/"software". **Não é parecer jurídico**: serve só para
sinalizar risco. Antes de uma publicação comercial, vale uma busca no INPI (classe 9, software) e nas lojas de apps.

| Nome | Consulta | O que apareceu | Risco |
|---|---|---|---|
| Abajur | `"Abajur" app software` | Lojas de iluminação (Telhanorte, Worten) e um app de iOS "Luz de Leitura - Abajur" (luminária na tela, outra categoria) | Baixo no setor de software de dev e de agentes; busca genérica poluída |
| Abajur | `Abajur AI agents dashboard developer tool` | Nenhum produto com esse nome; só artigos genéricos sobre dashboards de agentes | Baixo |
| Serão | `"Serão" app software` | Serato (DJ), Serpro (empresa pública), Sero, Sera Tech | Baixo (só nomes parecidos) |
| Batente | `"Batente" app software` | Batify (gestão de obras), The Bat! (e-mail) | Baixo (só nomes parecidos) |

Fontes consultadas pela busca:
- [Luz de Leitura - Abajur (App Store)](https://apps.apple.com/us/app/%D1%81%D0%B2%D0%B5%D1%82-%D0%B4%D0%BB%D1%8F-%D1%87%D1%82%D0%B5%D0%BD%D0%B8%D1%8F-%D0%BD%D0%BE%D1%87%D0%BD%D0%B8%D0%BA/id6753646047?l=pt-BR)
- [Serato (Wikipedia)](https://en.wikipedia.org/wiki/Serato)
- [Batify (App Store)](https://apps.apple.com/bz/app/batify/id1631561497)
- [The Bat! (Wikipedia)](https://en.wikipedia.org/wiki/The_Bat!)

## 5. Recomendação: Abajur

Os quatro motivos, em ordem de peso:

1. **É a única proposta que é ao mesmo tempo objeto da cena e metáfora do produto.** A luz que fica acesa ajuda a
   entender, controlar e mostrar o time. O símbolo da sala com o abajur aceso conta a mesma história sem precisar de texto.
2. **Funciona em toda superfície técnica sem adaptação.** O nome já é ASCII, então arquivo, instalador, menu Iniciar e
   notificação usam a mesma grafia.
3. **É o mais caloroso dos três e o mais fácil para quem assiste.** São 3 sílabas abertas (a-ba-JUR), e quem não fala
   português lê sem tropeçar. Isso pesa para o objetivo de mostrar o time em vídeo.
4. **Não tem conflito no setor.** O ruído de busca, por ser palavra comum, é aceitável para um app local de uso próprio.

Se o usuário preferir outra proposta, a troca muda três coisas:
- a constante `RECOMMENDED`;
- o `PROVISIONAL_NAME` em `src/index.ts`;
- o nome de exibição no guia (§1 e exemplos de microcopy).

Depois disso, basta rodar `pnpm --filter @escritorio/brand-assets logos && pnpm --filter @escritorio/brand-assets previews`.
