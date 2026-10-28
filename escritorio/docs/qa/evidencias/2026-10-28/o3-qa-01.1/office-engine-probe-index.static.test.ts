// Probe (scratchpad): PROPOSED shape of src/index.test.ts (static import: the load of the engine graph is the file import
// phase, which testTimeout does not cap; the test body is only the assertions).
import { describe, expect, it } from 'vitest';

import * as mod from 'C:/Users/igord/Desktop/AGENTES/escritorio/packages/office-engine/src/index.ts';

describe('probe: index static import', () => {
  it('exposes the public entry points of API.md (static import)', () => {
    expect(typeof mod.createOffice).toBe('function');
    expect(mod.OFFICE_API_VERSION).toBe('1.1.0');
  });
});
