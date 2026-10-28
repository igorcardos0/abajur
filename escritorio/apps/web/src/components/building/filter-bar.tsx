'use client';

import { ListFilter } from 'lucide-react';
import type { ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import { LabeledSelect } from '@/components/ui/labeled-select';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { toSafeLabel } from '@/components/untrusted/sanitize';
import { t } from '@/lib/i18n';
import type { UiPrefs } from '@/lib/prefs';

import { activeFilterCount, type BuildingFilters } from './building-model';

// FilterBar (docs/design/ux/componentes.md section 2; predio.md sections 2 and 5): Origem, Status and Projeto filters
// plus the sort order. In the compact band the three filters fold into a "Filtros (N)" popover (N = active filters).
// Every select has a visible label. The values are preferences (saved locally by the screen).
export interface FilterBarProps {
  readonly filters: BuildingFilters;
  readonly sort: UiPrefs['buildingSort'];
  readonly projects: readonly { readonly projectId: string; readonly name: string }[];
  readonly compact: boolean;
  readonly onFilters: (patch: Partial<BuildingFilters>) => void;
  readonly onSort: (sort: UiPrefs['buildingSort']) => void;
  readonly trailing?: ReactNode;
}

export function FilterBar({
  filters,
  sort,
  projects,
  compact,
  onFilters,
  onSort,
  trailing,
}: FilterBarProps) {
  const count = activeFilterCount(filters);

  const filterFields = (
    <>
      <LabeledSelect
        label={t('predio.filter.origin')}
        value={filters.origin}
        onValueChange={(origin) => {
          onFilters({ origin });
        }}
        options={[
          { value: 'all', label: t('predio.filter.origin.all') },
          { value: 'external', label: t('predio.filter.origin.external') },
          { value: 'hosted', label: t('predio.filter.origin.hosted') },
        ]}
      />
      <LabeledSelect
        label={t('predio.filter.status')}
        value={filters.status}
        onValueChange={(status) => {
          onFilters({ status });
        }}
        options={[
          { value: 'all', label: t('predio.filter.status.all') },
          { value: 'active', label: t('predio.filter.status.active') },
          { value: 'needs-you', label: t('predio.filter.status.needs-you') },
          { value: 'ended', label: t('predio.filter.status.ended') },
        ]}
      />
      <LabeledSelect
        label={t('predio.filter.project')}
        value={filters.project}
        onValueChange={(project) => {
          onFilters({ project });
        }}
        options={[
          { value: 'all', label: t('predio.filter.project.all') },
          ...projects.map((p) => ({ value: p.projectId, label: toSafeLabel(p.name, 60) })),
        ]}
      />
    </>
  );

  return (
    <div role="group" aria-label={t('predio.filters')} className="flex flex-wrap items-end gap-3">
      {compact ? (
        <Popover>
          <PopoverTrigger asChild>
            <Button type="button" variant="secondary">
              <ListFilter aria-hidden="true" />
              {count > 0 ? t('predio.filters.count', { n: count }) : t('predio.filters')}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="flex w-64 flex-col gap-3">
            {filterFields}
            {count > 0 ? (
              <Button
                type="button"
                variant="link"
                size="sm"
                onClick={() => {
                  onFilters({ origin: 'all', status: 'all', project: 'all' });
                }}
              >
                {t('predio.filter.clear')}
              </Button>
            ) : null}
          </PopoverContent>
        </Popover>
      ) : (
        filterFields
      )}
      <LabeledSelect
        label={t('predio.sort')}
        value={sort}
        triggerClassName="min-w-44"
        onValueChange={onSort}
        options={[
          { value: 'status', label: t('predio.sort.needs-you') },
          { value: 'recent', label: t('predio.sort.recent') },
          { value: 'project', label: t('predio.sort.project') },
        ]}
      />
      {trailing ? <div className="ml-auto">{trailing}</div> : null}
    </div>
  );
}
