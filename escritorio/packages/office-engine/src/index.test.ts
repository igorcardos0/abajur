import { describe, expect, it } from 'vitest';

// Static import (QA-107): loading the whole engine (PixiJS, about 1.8 s) happens while the file is collected, outside the
// 5 s budget of the test, instead of inside it, where a busy machine made it time out.
import * as mod from './index.ts';

describe('@escritorio/office-engine', () => {
  it('exposes the public entry points of API.md', () => {
    expect(typeof mod.createOffice).toBe('function');
    expect(mod.OFFICE_API_VERSION).toBe('1.2.0');
    expect(typeof mod.exposePerfHook).toBe('function');
    expect(new mod.OfficeError('webgl-unavailable').code).toBe('webgl-unavailable');
  });
});
