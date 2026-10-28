// Regressão visual do canvas da cena isométrica (PixiJS): BLOQUEADA pelo achado QA-220.
//
// O motor oferece o modo determinístico (`createOffice({ deterministic: { seed, minuteOfDay, manualTicker: true } })`,
// packages/office-engine/API.md §7), mas o app não o liga: `apps/web/src/lib/engine/office-canvas.tsx` cria o escritório com
// ticker por rAF, luz pelo relógio de parede e sorteios sem semente, e não há variável de ambiente, parâmetro de URL nem
// gancho de teste que o congele (o `window.__escritorioPerf` só mede fps). Sem isso dois quadros nunca são iguais e uma
// baseline seria ruído; tolerância maior que 0,1 % para "fazer passar" é proibida. Pedido GT-07/GT-08 (frontend):
// `?deterministic=1` ou `ESCRITORIO_TEST_DETERMINISTIC=1` repassado ao `createOffice` e um `window.__escritorioTest.advance(ms)`.
//
// As telas com cena têm a moldura em DOM coberta em `screens.visual.spec.ts` (o canvas, mascarado).
import { test } from '../../helpers/fixtures.ts';

const BLOCKED_BY_QA_220 = {
  annotation: {
    type: 'fixme',
    description:
      'QA-220: o app não liga o modo determinístico do motor (sem ticker manual, sem semente, luz pelo relógio); ver docs/techlead/pedidos/O3-QA-01.md',
  },
} as const;

test.describe('visual: cena (canvas)', () => {
  for (const name of [
    'escritório vazio num relógio fixo',
    'só o TechLead',
    'nove agentes',
    'trinta e três agentes',
    'balão de fala depois de um evento externo',
    'erro, pausado e parado',
    'dia e noite',
  ]) {
    test.fixme(name, BLOCKED_BY_QA_220, async () => {
      // Bloqueado por QA-220: sem congelar a cena não há baseline estável.
    });
  }
});
