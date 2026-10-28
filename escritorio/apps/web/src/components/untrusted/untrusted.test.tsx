import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { seriousViolations } from '@/test/axe';

import { CommandBlock } from './command-block';
import { parseMarkdown, safeHttpsLink } from './markdown-parse';
import { MarkdownView } from './markdown-view';
import {
  MAX_FIELD_BYTES,
  byteLength,
  displayText,
  formatBytes,
  segmentText,
  stripAnsi,
  truncateToBytes,
} from './sanitize';
import { SecretChip } from './secret-chip';
import { UntrustedContent } from './untrusted-content';

describe('sanitize', () => {
  it('strips CSI, OSC and 2-char escapes', () => {
    expect(stripAnsi('\u001b[31mred\u001b[0m ok')).toBe('red ok');
    expect(stripAnsi('a\u001b]0;evil title\u0007b')).toBe('ab');
    expect(stripAnsi('a\u001b]8;;https://x\u001b\\link\u001b]8;;\u001b\\')).toBe('alink');
    expect(stripAnsi('x\u009b2Jy')).toBe('xy');
    expect(stripAnsi('\u001bcreset')).toBe('reset');
  });

  it('turns bidi, zero-width and control characters into visible escapes', () => {
    const segments = segmentText('a‮b​c\u0007d﻿');
    const escapes = segments.filter((s) => s.kind === 'escape').map((s) => s.value);
    expect(escapes).toEqual(['⟨U+202E⟩', '⟨U+200B⟩', '⟨U+0007⟩', '⟨U+FEFF⟩']);
    expect(displayText('a‮b')).toBe('a⟨U+202E⟩b');
  });

  it('keeps tab and newline, normalizes CRLF and escapes a lone CR', () => {
    expect(displayText('a\tb\nc\r\nd')).toBe('a\tb\nc\nd');
    expect(displayText('over\rwrite')).toBe('over⟨U+000D⟩write');
  });

  it('finds secret markers and rejects look-alikes', () => {
    const segments = segmentText('key=[REDACTED:aws] and [REDACTED:BAD] and [REDACTED:]');
    expect(segments.filter((s) => s.kind === 'secret')).toEqual([
      { kind: 'secret', value: '[REDACTED:aws]', type: 'aws' },
    ]);
  });

  it('truncates on a code point boundary', () => {
    const text = 'é'.repeat(100); // 2 bytes each
    const cut = truncateToBytes(text, 51);
    expect(byteLength(cut)).toBeLessThanOrEqual(51);
    expect(cut).toBe('é'.repeat(25));
    expect(truncateToBytes('😀'.repeat(10), 6)).toBe('😀');
  });

  it('formats sizes in pt-BR', () => {
    expect(formatBytes(64 * 1024)).toBe('64 KB');
    expect(formatBytes(1.2 * 1024 * 1024)).toBe('1,2 MB');
  });
});

describe('SecretChip', () => {
  it('shows "segredo mascarado · tipo" and is read as "segredo mascarado, tipo aws"', async () => {
    const { container } = render(<SecretChip type="aws" />);
    expect(screen.getByRole('img', { name: 'segredo mascarado, tipo aws' })).toBeInTheDocument();
    expect(container).toHaveTextContent('segredo mascarado · aws');
    // Copying the surrounding text copies the original marker (SR-115).
    expect(container.textContent).toContain('[REDACTED:aws]');
    expect(screen.queryByRole('button')).toBeNull();
    expect(await seriousViolations(container)).toEqual([]);
  });
  it('refuses a type outside the marker alphabet', () => {
    render(<SecretChip type={'x"><script>'} />);
    expect(
      screen.getByRole('img', { name: 'segredo mascarado, tipo unknown' }),
    ).toBeInTheDocument();
  });
});

describe('CommandBlock', () => {
  it('removes ANSI, escapes bidi and masks secrets', async () => {
    const { container } = render(
      <CommandBlock
        label="Comando do Bash"
        kind="command"
        text={'\u001b[31mrm\u001b[0m ‮-rf TOKEN=[REDACTED:generic]'}
      />,
    );
    const block = screen.getByRole('group', { name: 'Comando do Bash' });
    expect(block).toHaveTextContent('rm ⟨U+202E⟩-rf TOKEN=');
    expect(block.textContent).not.toContain('\u001b');
    expect(within(block).getByRole('img', { name: /tipo generic/ })).toBeInTheDocument();
    expect(await seriousViolations(container)).toEqual([]);
  });

  it('collapses long text with "+N caracteres" and expands', () => {
    render(<CommandBlock text={'x'.repeat(300)} collapsedChars={100} />);
    fireEvent.click(screen.getByRole('button', { name: '+200 caracteres' }));
    expect(screen.queryByRole('button', { name: /caracteres/ })).toBeNull();
  });

  it('pages text above 64 KB', () => {
    const big = 'linha de texto\n'.repeat(10_000); // ~150 KB
    render(<CommandBlock text={big} />);
    expect(screen.getByText(/^Mostrando 6\d(,\d)? KB de 146,\d KB$/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Mostrar mais' }));
    expect(screen.getByText(/^Mostrando 1[23]\d(,\d)? KB de 146,\d KB$/)).toBeInTheDocument();
  });

  it('copies the displayed text, escapes included', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    render(<CommandBlock text={'a‮b'} />);
    fireEvent.click(screen.getByRole('button', { name: 'Copiar' }));
    expect(writeText).toHaveBeenCalledWith('a⟨U+202E⟩b');
    expect(await screen.findByRole('button', { name: 'Copiado.' })).toBeInTheDocument();
  });

  it('colours diff lines but keeps the sign', () => {
    const { container } = render(<CommandBlock kind="diff" text={'+added\n-removed\n same'} />);
    expect(container.querySelector('.text-feedback-success-text')).toHaveTextContent('+added');
    expect(container.querySelector('.text-feedback-danger-text')).toHaveTextContent('-removed');
  });
});

describe('UntrustedContent', () => {
  it('labels the origin from structural fields and frames the text', async () => {
    const { container } = render(
      <UntrustedContent
        origin={{ kind: 'tool-output', tool: 'Bash', agent: 'backend-api' }}
        text="resultado"
      />,
    );
    const figure = screen.getByRole('figure', {
      name: 'Saída do Bash · backend-api, conteúdo de fora do app',
    });
    expect(figure).toHaveTextContent('resultado');
    expect(figure.className).toContain('border-dashed');
    expect(await seriousViolations(container)).toEqual([]);
  });

  it('escapes hostile structural fields', () => {
    render(
      <UntrustedContent origin={{ kind: 'tool-input', tool: 'Ba‮sh', agent: 'x' }} text="y" />,
    );
    expect(screen.getByText('Entrada do Ba⟨U+202E⟩sh · x')).toBeInTheDocument();
  });

  it('renders the other origins', () => {
    const { rerender } = render(
      <UntrustedContent origin={{ kind: 'report', agent: 'UI' }} text="a" />,
    );
    expect(screen.getByText('Relatório de UI')).toBeInTheDocument();
    rerender(<UntrustedContent origin={{ kind: 'board' }} text="a" />);
    expect(screen.getByText('Quadro (status.md)')).toBeInTheDocument();
    rerender(
      <UntrustedContent
        origin={{ kind: 'question', agent: 'TechLead' }}
        text="a"
        variant="bubble"
      />,
    );
    expect(screen.getByText('Pergunta do TechLead')).toBeInTheDocument();
  });
});

describe('markdown parser', () => {
  it('accepts only https links without credentials', () => {
    expect(safeHttpsLink('https://exemplo.com/a?b=1')?.host).toBe('exemplo.com');
    expect(safeHttpsLink('http://exemplo.com')).toBeNull();
    expect(safeHttpsLink('javascript:alert(1)')).toBeNull();
    expect(safeHttpsLink('data:text/html,<script>1</script>')).toBeNull();
    expect(safeHttpsLink('file:///etc/passwd')).toBeNull();
    expect(safeHttpsLink('//evil.com')).toBeNull();
    expect(safeHttpsLink('https://good.com@evil.com/')).toBeNull();
    expect(safeHttpsLink('https://bücher.example/')?.host).toBe('xn--bcher-kva.example');
  });

  it('lowers headings by two levels', () => {
    const blocks = parseMarkdown('# um\n## dois\n#### quatro');
    expect(blocks.map((b) => (b.t === 'h' ? b.level : 0))).toEqual([3, 4, 6]);
  });

  it('parses lists, nested lists, quotes, code and tables', () => {
    const blocks = parseMarkdown(
      [
        '- a',
        '  - b',
        '- c',
        '',
        '1. um',
        '2. dois',
        '',
        '> citação',
        '',
        '```ts',
        'x',
        '```',
        '',
        '| h1 | h2 |',
        '|---|:-:|',
        '| 1 | 2 |',
      ].join('\n'),
    );
    expect(blocks.map((b) => b.t)).toEqual(['list', 'list', 'quote', 'code', 'table']);
    const first = blocks[0];
    expect(first?.t === 'list' && first.items).toHaveLength(2);
  });

  it('never throws on pathological input', () => {
    const nasty = [
      '[',
      '[[[[[[[[',
      '*'.repeat(500),
      '`'.repeat(99),
      '>'.repeat(200),
      '- '.repeat(300),
      '| a |\n|---|\n' + '| b |\n'.repeat(50),
      '![](',
      '<https://',
    ];
    for (const input of nasty) expect(() => parseMarkdown(input)).not.toThrow();
  });
});

describe('MarkdownView', () => {
  it('renders structure with an allowlist of elements', async () => {
    const { container } = render(
      <MarkdownView
        source={[
          '# Título',
          '',
          'Texto com **forte**, *ênfase* e `código`.',
          '',
          '- item 1',
          '- item 2',
          '',
          '> cite',
        ].join('\n')}
      />,
    );
    expect(screen.getByRole('heading', { level: 3, name: 'Título' })).toBeInTheDocument();
    expect(container.querySelector('strong')).toHaveTextContent('forte');
    expect(container.querySelector('em')).toHaveTextContent('ênfase');
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(container.querySelector('blockquote')).toHaveTextContent('cite');
    expect(await seriousViolations(container)).toEqual([]);
  });

  it('shows raw HTML as text, never as elements', () => {
    const { container } = render(
      <MarkdownView
        source={
          '<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\n<iframe src="https://evil"></iframe>'
        }
      />,
    );
    expect(container.querySelector('script, img, iframe, object, embed')).toBeNull();
    expect(container).toHaveTextContent('<script>alert(1)</script>');
    expect(container).toHaveTextContent('<img src=x onerror=alert(1)>');
  });

  it('turns javascript: and data: links into plain text', () => {
    const { container } = render(
      <MarkdownView
        onOpenExternal={vi.fn()}
        source={
          '[clique](javascript:alert(1)) e [html](data:text/html;base64,PHNjcmlwdD4=) e [ftp](ftp://x/y)'
        }
      />,
    );
    expect(container.querySelector('a')).toBeNull();
    expect(container.innerHTML).not.toContain('javascript:');
    expect(container).toHaveTextContent('clique');
  });

  it('opens https links through the callback only, with the domain next to the text', () => {
    const onOpenExternal = vi.fn();
    render(
      <MarkdownView
        onOpenExternal={onOpenExternal}
        source="Veja [a doc](https://exemplo.com/guia?x=1)."
      />,
    );
    const link = screen.getByRole('link', { name: 'a doc (exemplo.com)' });
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    const notPrevented = fireEvent.click(link);
    expect(notPrevented).toBe(false);
    expect(onOpenExternal).toHaveBeenCalledWith('https://exemplo.com/guia?x=1');
  });

  it('shows the real domain when the link text pretends to be another site', () => {
    render(
      <MarkdownView
        onOpenExternal={vi.fn()}
        source="[https://banco.com](https://evil.example/login)"
      />,
    );
    expect(screen.getByRole('link')).toHaveTextContent('https://banco.com (evil.example)');
  });

  it('renders no link at all without an opener', () => {
    const { container } = render(<MarkdownView source="[x](https://exemplo.com)" />);
    expect(container.querySelector('a')).toBeNull();
    expect(container).toHaveTextContent('x (exemplo.com)');
  });

  it('turns remote and data: images into text links', () => {
    const onOpenExternal = vi.fn();
    const { container } = render(
      <MarkdownView
        onOpenExternal={onOpenExternal}
        source={
          '![logo](https://exemplo.com/a/b.png) ![x](data:image/png;base64,AAAA) ![y](http://t.example/p.png)'
        }
      />,
    );
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByRole('link', { name: 'imagem: exemplo.com/…' })).toBeInTheDocument();
    expect(container).toHaveTextContent('imagem: data:image/png;base64,AAAA');
    expect(screen.getAllByRole('link')).toHaveLength(1);
  });

  it('masks secrets and escapes bidi inside paragraphs and code', () => {
    render(
      <MarkdownView
        source={
          'A chave é [REDACTED:aws] e o texto ‮invertido\n\n```\nTOKEN=[REDACTED:github]\n```'
        }
      />,
    );
    expect(screen.getByRole('img', { name: 'segredo mascarado, tipo aws' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'segredo mascarado, tipo github' })).toBeInTheDocument();
    expect(screen.getByText(/⟨U\+202E⟩/)).toBeInTheDocument();
  });

  it('caps at 64 KB and pages with "Mostrar mais"', () => {
    const para = 'Parágrafo de teste com texto repetido para pesar.\n\n';
    const source = para.repeat(Math.ceil((MAX_FIELD_BYTES * 2.5) / para.length));
    render(<MarkdownView source={source} />);
    expect(screen.getByText(/Mostrando 6\d KB de/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Mostrar mais' }));
    expect(screen.getByText(/Mostrando 1\d\d KB de/)).toBeInTheDocument();
  });

  it('shows plain text with a notice above 1 MiB', () => {
    const source = '# não formatar\n' + 'x'.repeat(1024 * 1024 + 10);
    const { container } = render(<MarkdownView source={source} />);
    expect(screen.getByText(/grande demais para formatar/)).toBeInTheDocument();
    expect(container.querySelector('h3')).toBeNull();
    expect(container).toHaveTextContent('# não formatar');
  });

  it('renders tables with header scope', async () => {
    const { container } = render(<MarkdownView source={'| a | b |\n|---|---|\n| 1 | 2 |'} />);
    expect(screen.getAllByRole('columnheader')).toHaveLength(2);
    expect(await seriousViolations(container)).toEqual([]);
  });
});
