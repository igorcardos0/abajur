'use client';

import { LabeledSelect } from '@/components/ui/labeled-select';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { tpc } from '@/components/confirm/pending-texts';
import { t } from '@/lib/i18n';
import { usePrefs, type UiPrefs } from '@/lib/prefs';

import { SectionCard } from './section-card';

// "Aparência" (configuracoes.md section 7): day/night of the scene, the default zoom, motion, the interface size and the
// theme note. Everything is a UI preference kept by `usePrefs` (the only module allowed to touch the browser storage); the choice
// takes effect at once (`data-motion` and the root `font-size` are set by the preferences module).
const SIZES = [100, 112.5, 125, 150] as const;
const ZOOMS = [0, 1, 2, 3, 4] as const;

function sizeLabel(size: UiPrefs['uiScale']): string {
  switch (size) {
    case 100:
      return t('config.appearance.size.100');
    case 112.5:
      return t('config.appearance.size.112');
    case 125:
      return t('config.appearance.size.125');
    case 150:
      return t('config.appearance.size.150');
  }
}

function zoomLabel(zoom: number): string {
  return zoom === 0
    ? t('config.appearance.zoom.auto')
    : t('config.appearance.zoom.value', { n: zoom });
}

export function AppearanceSection() {
  const [prefs, setPrefs] = usePrefs();
  return (
    <SectionCard title={t('config.section.appearance')}>
      <div className="flex flex-col gap-stack-lg">
        <div className="flex flex-col gap-1">
          <span className="text-small font-medium text-fg-strong">
            {t('config.appearance.daynight')}
          </span>
          <SegmentedControl
            aria-label={t('config.appearance.daynight')}
            value={prefs.dayNight}
            onValueChange={(dayNight) => {
              setPrefs({ dayNight });
            }}
            options={[
              { value: 'auto', label: t('config.appearance.daynight.auto') },
              { value: 'night', label: t('config.appearance.daynight.night') },
              { value: 'day', label: t('config.appearance.daynight.day') },
            ]}
          />
        </div>

        <div className="flex flex-col gap-1">
          <LabeledSelect
            label={t('config.appearance.zoom')}
            value={String(prefs.defaultZoom)}
            onValueChange={(value) => {
              setPrefs({ defaultZoom: Number(value) });
            }}
            options={ZOOMS.map((zoom) => ({ value: String(zoom), label: zoomLabel(zoom) }))}
          />
          <p className="text-caption text-fg-secondary">
            {prefs.defaultZoom === 0
              ? t('config.appearance.zoom.auto.help')
              : tpc('config.appearance.zoom.help')}
          </p>
        </div>

        <div className="flex flex-col gap-1">
          <span className="text-small font-medium text-fg-strong">
            {t('config.appearance.motion')}
          </span>
          <SegmentedControl
            aria-label={t('config.appearance.motion')}
            value={prefs.motion}
            onValueChange={(motion) => {
              setPrefs({ motion });
            }}
            options={[
              { value: 'system', label: t('config.appearance.motion.system') },
              { value: 'reduce', label: t('config.appearance.motion.reduce') },
              { value: 'full', label: t('config.appearance.motion.full') },
            ]}
          />
          <p className="text-caption text-fg-secondary">{t('config.appearance.motion.help')}</p>
        </div>

        <div className="flex flex-col gap-1">
          <LabeledSelect
            label={t('config.appearance.size')}
            value={String(prefs.uiScale)}
            onValueChange={(value) => {
              const size = SIZES.find((s) => String(s) === value);
              if (size !== undefined) setPrefs({ uiScale: size });
            }}
            options={SIZES.map((size) => ({ value: String(size), label: sizeLabel(size) }))}
          />
          <p className="text-caption text-fg-secondary">{tpc('config.appearance.size.help')}</p>
        </div>

        <div className="flex flex-col gap-1">
          <span className="text-small font-medium text-fg-strong">
            {t('config.appearance.theme')}
          </span>
          <p className="text-small text-fg-secondary">{t('config.appearance.theme.only-dark')}</p>
        </div>
      </div>
    </SectionCard>
  );
}
