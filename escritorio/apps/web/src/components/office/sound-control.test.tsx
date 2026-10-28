import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { t } from '@/lib/i18n';

import { SoundControl, type SoundSettings } from './sound-control';

describe('SoundControl (HUD)', () => {
  it('muting keeps the per-bus settings of Configurações > Sons (contract v1.2, L-04)', () => {
    const settings: SoundSettings = {
      muted: false,
      volume: 0.6,
      buses: {
        ui: { enabled: true, volume: 0.5 },
        cena: { enabled: false, volume: 0.3 },
        ambiente: { enabled: true, volume: 0.2 },
      },
    };
    const onChange = vi.fn();
    render(<SoundControl settings={settings} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: t('escritorio.hud.mute') }));
    expect(onChange).toHaveBeenCalledWith({ ...settings, muted: true });
  });
});
