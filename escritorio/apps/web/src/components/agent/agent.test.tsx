import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { seriousViolations } from '@/test/axe';

import { AgentPortrait } from './agent-portrait';
import { AreaChip } from './area-chip';
import { PortraitStack } from './portrait-stack';
import { StateCountChip } from './state-count-chip';
import { StatusChip } from './status-chip';
import { STATUS_ORDER, areaLabel, statusLabel } from './status-meta';

describe('StatusChip', () => {
  it('always renders icon and text for every state', () => {
    for (const status of STATUS_ORDER) {
      const { container, unmount } = render(<StatusChip status={status} />);
      expect(container.querySelector(`[data-icon="status-${status}"]`)).not.toBeNull();
      expect(screen.getByText(statusLabel(status))).toBeInTheDocument();
      unmount();
    }
  });
  it('appends the time and supports the dense variant', () => {
    render(<StatusChip status="working" since="3 min" variant="dot" />);
    expect(screen.getByText('trabalhando · 3 min')).toBeInTheDocument();
  });
  it('allows a custom label (session status)', () => {
    render(<StatusChip status="delivered" label="Encerrada" neutral />);
    expect(screen.getByText('Encerrada')).toBeInTheDocument();
  });
});

describe('AreaChip', () => {
  it('shows the area icon and name', () => {
    const { container } = render(<AreaChip area="frontend" />);
    expect(container.querySelector('[data-icon="area-frontend"]')).not.toBeNull();
    expect(screen.getByText(areaLabel('frontend'))).toBeInTheDocument();
  });
});

describe('AgentPortrait', () => {
  it('draws a pixel portrait with an accessible name', () => {
    const { container } = render(<AgentPortrait agentName="frontend-ui" label="UI" />);
    expect(screen.getByRole('img', { name: 'UI' })).toBeInTheDocument();
    expect(container.querySelectorAll('path').length).toBeGreaterThan(2);
  });
  it('gives visitors a look too and can be decorative', () => {
    const { container } = render(
      <AgentPortrait agentName="general-purpose" label="Visitante" decorative />,
    );
    expect(screen.queryByRole('img')).toBeNull();
    expect(container.querySelectorAll('path').length).toBeGreaterThan(2);
  });
});

describe('PortraitStack', () => {
  it('caps at 6 and shows +N', () => {
    const items = Array.from({ length: 8 }, (_, i) => ({
      key: String(i),
      agentName: 'frontend-ui',
      label: `Agente ${String(i)}`,
    }));
    render(<PortraitStack items={items} />);
    expect(screen.getAllByRole('img')).toHaveLength(6);
    expect(screen.getByText('+2')).toBeInTheDocument();
  });
});

describe('StateCountChip', () => {
  it('has the full accessible name and filters on click', async () => {
    const onClick = vi.fn();
    const { container } = render(<StateCountChip status="working" count={5} onClick={onClick} />);
    const button = screen.getByRole('button', { name: '5 trabalhando' });
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledOnce();
    expect(await seriousViolations(container)).toEqual([]);
  });
});

describe('axe', () => {
  it('chips have no serious violations', async () => {
    const { container } = render(
      <div>
        <StatusChip status="needs-you" />
        <AreaChip area="qa" variant="solid" />
        <AgentPortrait agentName="techlead" label="TechLead" />
      </div>,
    );
    expect(await seriousViolations(container)).toEqual([]);
  });
});
