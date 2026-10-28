import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { seriousViolations } from '@/test/axe';

import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from './accordion';
import { Badge } from './badge';
import { BrandIcon } from './brand-icon';
import { Button } from './button';
import { Checkbox } from './checkbox';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from './dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from './dropdown-menu';
import { Input } from './input';
import { Kbd } from './kbd';
import { LabeledSelect } from './labeled-select';
import { PasswordInput } from './password-input';
import { Popover, PopoverContent, PopoverTrigger } from './popover';
import { Progress } from './progress';
import { RadioGroup, RadioGroupItem } from './radio-group';
import { SegmentedControl } from './segmented-control';
import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from './sheet';
import { Skeleton } from './skeleton';
import { Slider } from './slider';
import { Switch } from './switch';
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from './table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './tabs';
import { Textarea } from './textarea';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from './tooltip';

describe('Button', () => {
  it('maps variants and sizes to the button.* tokens', () => {
    const { rerender } = render(<Button>Salvar</Button>);
    const button = screen.getByRole('button', { name: 'Salvar' });
    expect(button.className).toContain('bg-button-primary-bg');
    expect(button.className).toContain('h-button-height-md');
    rerender(
      <Button variant="destructive" size="lg">
        Apagar
      </Button>,
    );
    expect(screen.getByRole('button').className).toContain('bg-button-danger-bg');
    expect(screen.getByRole('button').className).toContain('text-button-danger-text');
    expect(screen.getByRole('button').className).toContain('h-button-height-lg');
    rerender(
      <Button variant="secondary" size="sm">
        Cancelar
      </Button>,
    );
    expect(screen.getByRole('button').className).toContain('border-button-secondary-border');
    rerender(<Button variant="ghost" size="icon" aria-label="Fechar" />);
    expect(screen.getByRole('button', { name: 'Fechar' }).className).toContain(
      'bg-button-ghost-bg',
    );
  });

  it('renders a link as a button with asChild and is inert when disabled', () => {
    const onClick = vi.fn();
    const { rerender } = render(
      <Button asChild>
        <a href="/x">Abrir</a>
      </Button>,
    );
    expect(screen.getByRole('link', { name: 'Abrir' })).toHaveAttribute('data-slot', 'button');
    rerender(
      <Button disabled onClick={onClick}>
        Salvar
      </Button>,
    );
    fireEvent.click(screen.getByRole('button'));
    expect(onClick).not.toHaveBeenCalled();
  });
});

describe('fields', () => {
  it('Input and Textarea use the input.* tokens and report errors through aria-invalid', () => {
    render(
      <div>
        <label htmlFor="a">Nome</label>
        <Input id="a" aria-invalid="true" aria-describedby="e" />
        <p id="e">Obrigatório</p>
        <label htmlFor="b">Texto</label>
        <Textarea id="b" />
      </div>,
    );
    const input = screen.getByLabelText('Nome');
    expect(input.className).toContain('bg-input-bg');
    expect(input.className).toContain('border-input-border');
    expect(input).toBeInvalid();
    expect(input).toHaveAccessibleDescription('Obrigatório');
    expect(screen.getByLabelText('Texto').className).toContain('min-h-input-textarea-min-height');
  });

  it('PasswordInput hides by default and the toggle is a pressed button with a name', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <div>
        <label htmlFor="k">Chave</label>
        <PasswordInput id="k" showLabel="Mostrar chave" hideLabel="Ocultar chave" />
      </div>,
    );
    const field = screen.getByLabelText('Chave');
    expect(field).toHaveAttribute('type', 'password');
    expect(field).toHaveAttribute('autocomplete', 'off');
    await user.click(screen.getByRole('button', { name: 'Mostrar chave' }));
    expect(field).toHaveAttribute('type', 'text');
    expect(screen.getByRole('button', { name: 'Ocultar chave' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await user.type(field, 'cola-aqui');
    expect(field).toHaveValue('cola-aqui');
    expect(await seriousViolations(container)).toEqual([]);
  });

  it('LabeledSelect names the combobox by its visible label and picks an option', async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(
      <LabeledSelect
        label="Origem"
        value="all"
        onValueChange={onValueChange}
        options={[
          { value: 'all', label: 'Todas' },
          { value: 'hosted', label: 'Hospedadas' },
        ]}
      />,
    );
    await user.selectOptions(screen.getByRole('combobox', { name: 'Origem' }), 'Hospedadas');
    expect(onValueChange).toHaveBeenCalledWith('hosted');
  });

  it('LabeledSelect is a native select: label click focuses it, no inline style, no axe violations', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <LabeledSelect
        label="Período"
        value="all"
        onValueChange={vi.fn()}
        options={[
          { value: 'all', label: 'Tudo' },
          { value: 'week', label: 'Semana' },
        ]}
      />,
    );
    const select = screen.getByRole('combobox', { name: 'Período' });
    expect(select.tagName).toBe('SELECT');
    await user.click(screen.getByText('Período'));
    expect(select).toHaveFocus();
    expect(container.querySelector('[style]')).toBeNull();
    expect(await seriousViolations(container)).toEqual([]);
  });

  it('Switch, Checkbox, RadioGroup and Slider have roles, names and state', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <div>
        <label htmlFor="s">Som</label>
        <Switch id="s" />
        <label htmlFor="c">Lembrar</label>
        <Checkbox id="c" />
        <RadioGroup aria-label="Modo" defaultValue="a">
          <label htmlFor="ra">A</label>
          <RadioGroupItem id="ra" value="a" />
          <label htmlFor="rb">B</label>
          <RadioGroupItem id="rb" value="b" />
        </RadioGroup>
        <Slider defaultValue={[60]} thumbLabel="Volume" valueText={(v) => `${String(v)} %`} />
      </div>,
    );
    const toggle = screen.getByRole('switch', { name: 'Som' });
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    await user.click(screen.getByRole('checkbox', { name: 'Lembrar' }));
    expect(screen.getByRole('checkbox', { name: 'Lembrar' })).toBeChecked();
    await user.click(screen.getByRole('radio', { name: 'B' }));
    expect(screen.getByRole('radio', { name: 'B' })).toBeChecked();
    const slider = screen.getByRole('slider', { name: 'Volume' });
    expect(slider).toHaveAttribute('aria-valuetext', '60 %');
    expect(await seriousViolations(container)).toEqual([]);
  });

  // QA-219 (WCAG 2.5.8): the radio is a 24 x 24 px target around the 16 px circle, with the layout of a 16 px control.
  it('the radio button is a 24 px target whose circle stays the 16 px control', () => {
    render(
      <RadioGroup aria-label="Modo" defaultValue="a">
        <RadioGroupItem value="a" aria-label="A" />
      </RadioGroup>,
    );
    const radio = screen.getByRole('radio', { name: 'A' });
    expect(radio.className.split(/\s+/u)).toEqual(expect.arrayContaining(['size-6', '-m-1']));
    const circle = radio.querySelector('span[aria-hidden="true"]');
    expect(circle?.className.split(/\s+/u)).toContain('size-control-size');
  });
});

describe('SegmentedControl', () => {
  function Harness() {
    const [value, setValue] = useState<'chart' | 'table'>('chart');
    return (
      <SegmentedControl
        aria-label="Visão"
        value={value}
        onValueChange={setValue}
        options={[
          { value: 'chart', label: 'Gráfico' },
          { value: 'table', label: 'Tabela' },
        ]}
      />
    );
  }

  it('is a radiogroup with one tab stop; arrows change and move the focus', async () => {
    const user = userEvent.setup();
    const { container } = render(<Harness />);
    expect(screen.getByRole('radiogroup', { name: 'Visão' })).toBeInTheDocument();
    const chart = screen.getByRole('radio', { name: 'Gráfico' });
    const table = screen.getByRole('radio', { name: 'Tabela' });
    expect(chart).toHaveAttribute('aria-checked', 'true');
    expect(chart).toHaveAttribute('tabindex', '0');
    expect(table).toHaveAttribute('tabindex', '-1');
    chart.focus();
    await user.keyboard('{ArrowRight}');
    expect(table).toHaveAttribute('aria-checked', 'true');
    expect(table).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    expect(chart).toHaveAttribute('aria-checked', 'true');
    await user.click(table);
    expect(table).toHaveAttribute('aria-checked', 'true');
    expect(await seriousViolations(container)).toEqual([]);
  });
});

describe('Kbd', () => {
  it('reads the keys in full and hides the key caps from screen readers', () => {
    const { container } = render(
      <Kbd keys={['Ctrl', 'Shift', 'L']} spoken="Control mais Shift mais L" />,
    );
    expect(screen.getByText('Control mais Shift mais L')).toBeInTheDocument();
    expect(container.querySelectorAll('kbd')).toHaveLength(3);
    for (const key of container.querySelectorAll('kbd'))
      expect(key).toHaveAttribute('aria-hidden', 'true');
  });
});

describe('BrandIcon', () => {
  it('draws every status and area icon, decorative unless titled', () => {
    const names = [
      'status-working',
      'status-thinking',
      'status-idle',
      'status-paused',
      'status-stopped',
      'status-error',
      'status-delivered',
      'status-needs-you',
      'area-techlead',
      'area-frontend',
      'area-backend',
      'area-dados',
      'area-infra',
      'area-design',
      'area-qa',
      'area-seguranca',
      'area-mobile',
    ] as const;
    for (const name of names) {
      const { container, unmount } = render(<BrandIcon name={name} />);
      const svg = container.querySelector('svg');
      expect(svg).toHaveAttribute('aria-hidden', 'true');
      expect(svg?.children.length).toBeGreaterThan(0);
      unmount();
    }
    render(<BrandIcon name="status-error" title="Erro" size={24} />);
    expect(screen.getByRole('img', { name: 'Erro' }).getAttribute('class')).toContain(
      'size-icon-lg',
    );
  });

  it('uses the thinner stroke at 16 px', () => {
    const { container } = render(<BrandIcon name="status-idle" size={16} />);
    expect(container.querySelector('svg')).toHaveAttribute('stroke-width', '2.25');
  });
});

describe('Tabs', () => {
  it('is a tablist with roving focus and arrow keys', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <Tabs defaultValue="a">
        <TabsList aria-label="Abas">
          <TabsTrigger value="a">Escritório</TabsTrigger>
          <TabsTrigger value="b">Métricas</TabsTrigger>
        </TabsList>
        <TabsContent value="a">Conteúdo A</TabsContent>
        <TabsContent value="b">Conteúdo B</TabsContent>
      </Tabs>,
    );
    screen.getByRole('tab', { name: 'Escritório' }).focus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'Métricas' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel')).toHaveTextContent('Conteúdo B');
    expect(await seriousViolations(container)).toEqual([]);
  });
});

describe('overlays', () => {
  it('Dialog traps the focus, closes with Esc and returns the focus to the trigger', async () => {
    const user = userEvent.setup();
    render(
      <Dialog>
        <DialogTrigger asChild>
          <Button>Abrir</Button>
        </DialogTrigger>
        <DialogContent>
          <DialogTitle>Atalhos</DialogTitle>
          <DialogDescription>Lista</DialogDescription>
          <Button>Dentro</Button>
        </DialogContent>
      </Dialog>,
    );
    const trigger = screen.getByRole('button', { name: 'Abrir' });
    await user.click(trigger);
    const dialog = await screen.findByRole('dialog', { name: 'Atalhos' });
    expect(await seriousViolations(dialog)).toEqual([]);
    await user.tab();
    await user.tab();
    await user.tab();
    expect(dialog.contains(document.activeElement)).toBe(true);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(trigger).toHaveFocus();
  });

  it('Dialog close button has a name from the microcopy', async () => {
    const user = userEvent.setup();
    render(
      <Dialog defaultOpen>
        <DialogContent>
          <DialogTitle>Título</DialogTitle>
          <DialogDescription>Texto</DialogDescription>
        </DialogContent>
      </Dialog>,
    );
    await user.click(await screen.findByRole('button', { name: 'Fechar' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('Sheet opens as a dialog and a non-modal one has no scrim', async () => {
    const user = userEvent.setup();
    render(
      <Sheet modal={false}>
        <SheetTrigger asChild>
          <Button>Painel</Button>
        </SheetTrigger>
        <SheetContent side="right" overlay={false}>
          <SheetTitle>UI</SheetTitle>
          <SheetDescription>Painel do agente</SheetDescription>
        </SheetContent>
      </Sheet>,
    );
    await user.click(screen.getByRole('button', { name: 'Painel' }));
    expect(await screen.findByRole('dialog', { name: 'UI' })).toBeInTheDocument();
    expect(document.querySelector('[data-slot="sheet-overlay"]')).toBeNull();
    expect(screen.getByRole('button', { name: 'Fechar' })).toBeInTheDocument();
  });

  it('Popover closes with Esc and returns the focus', async () => {
    const user = userEvent.setup();
    render(
      <Popover>
        <PopoverTrigger asChild>
          <Button>Filtros</Button>
        </PopoverTrigger>
        <PopoverContent>Conteúdo</PopoverContent>
      </Popover>,
    );
    await user.click(screen.getByRole('button', { name: 'Filtros' }));
    expect(await screen.findByText('Conteúdo')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByText('Conteúdo')).toBeNull();
    expect(screen.getByRole('button', { name: 'Filtros' })).toHaveFocus();
  });

  it('Tooltip shows on focus, is described by the trigger and closes with Esc', async () => {
    const user = userEvent.setup();
    render(
      <TooltipProvider delayDuration={0}>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon" aria-label="Aproximar">
              +
            </Button>
          </TooltipTrigger>
          <TooltipContent>Aproximar</TooltipContent>
        </Tooltip>
      </TooltipProvider>,
    );
    await user.tab();
    const tip = await screen.findByRole('tooltip');
    expect(tip).toHaveTextContent('Aproximar');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('DropdownMenu opens with the keyboard, runs an item and closes', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button>Mais</Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem onSelect={onSelect}>Abrir</DropdownMenuItem>
          <DropdownMenuItem variant="destructive">Apagar</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>,
    );
    screen.getByRole('button', { name: 'Mais' }).focus();
    await user.keyboard('{Enter}');
    const menu = await screen.findByRole('menu');
    expect(within(menu).getByRole('menuitem', { name: 'Apagar' }).className).toContain(
      'text-menu-item-danger',
    );
    // Opened by keyboard, the first item already has the focus.
    await user.keyboard('{Enter}');
    expect(onSelect).toHaveBeenCalled();
    expect(screen.queryByRole('menu')).toBeNull();
  });
});

describe('display', () => {
  it('Skeleton is decorative, Progress has determinate and indeterminate forms', () => {
    const { container } = render(
      <div>
        <Skeleton className="h-4" />
        <Progress value={40} aria-label="A" />
        <Progress aria-label="B" />
      </div>,
    );
    expect(container.querySelector('[data-slot="skeleton"]')).toHaveAttribute(
      'aria-hidden',
      'true',
    );
    expect(screen.getByRole('progressbar', { name: 'A' })).toHaveAttribute('aria-valuenow', '40');
    expect(screen.getByRole('progressbar', { name: 'B' })).not.toHaveAttribute('aria-valuenow');
  });

  it('Table keeps scope, caption and aria-sort for the caller', async () => {
    const { container } = render(
      <Table>
        <TableCaption>Execuções</TableCaption>
        <TableHeader>
          <TableRow>
            <TableHead scope="col" aria-sort="descending">
              Sessão
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow>
            <TableCell>hoje</TableCell>
          </TableRow>
        </TableBody>
      </Table>,
    );
    expect(screen.getByRole('table', { name: 'Execuções' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Sessão' })).toHaveAttribute(
      'aria-sort',
      'descending',
    );
    expect(await seriousViolations(container)).toEqual([]);
  });

  it('Accordion headers are buttons with aria-expanded', async () => {
    const user = userEvent.setup();
    render(
      <Accordion type="single" collapsible>
        <AccordionItem value="a">
          <AccordionTrigger>Tarefa</AccordionTrigger>
          <AccordionContent>Detalhe</AccordionContent>
        </AccordionItem>
      </Accordion>,
    );
    const header = screen.getByRole('button', { name: 'Tarefa' });
    expect(header).toHaveAttribute('aria-expanded', 'false');
    await user.click(header);
    expect(header).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Detalhe')).toBeVisible();
  });

  it('Badge variants use chip tokens', () => {
    render(
      <div>
        <Badge>Novo</Badge>
        <Badge variant="secondary">Neutro</Badge>
      </div>,
    );
    expect(screen.getByText('Neutro').className).toContain('bg-chip-neutral-bg');
  });
});
