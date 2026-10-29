// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Logo, LogoAvatar, LogoMark, LogoTile } from './logo';

afterEach(() => cleanup());

describe('logo', () => {
  it('draws the master mark: the wall in the text colour, the dot in the accent', () => {
    const { container } = render(<LogoMark size={24} />);
    const svg = container.querySelector('svg')!;
    expect(svg.getAttribute('viewBox')).toBe('0 0 48 48');
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.querySelector('path')!.getAttribute('d')).toBe('M28.45 36.22A13 13 0 1 1 37 24');
    expect(svg.querySelector('path')!.getAttribute('stroke')).toBe('currentColor');
    // A style, not a fill="var(...)" attribute, which browsers do not resolve reliably.
    expect(svg.querySelector('circle')!.getAttribute('style')).toContain('var(--accent)');
    expect(svg.querySelector('circle')!.hasAttribute('fill')).toBe(false);
  });

  it('names the mark only when given a title', () => {
    render(<LogoMark title="Marsa" />);
    expect(screen.getByRole('img', { name: 'Marsa' }).getAttribute('aria-hidden')).toBeNull();
  });

  it('sizes the lockup from the font size and names it "Marsa"', () => {
    render(<Logo size={20} />);
    const logo = screen.getByRole('img', { name: 'Marsa' });
    expect(logo.style.fontSize).toBe('20px');
    expect(logo.style.gap).toBe('5.4px');
    expect(logo.style.getPropertyValue('--logo-tracking')).toBe('-0.04em');
    expect(logo.querySelector('svg')!.getAttribute('width')).toBe('20');
    expect(logo.querySelector('.logo-word')!.textContent).toBe('marsa');
    expect(logo.querySelector('.logo-ar')).toBeNull();
  });

  it('tightens the wordmark from 32 px and adds the Arabic name when bilingual', () => {
    render(<Logo size={32} bilingual />);
    const logo = screen.getByRole('img', { name: 'Marsa' });
    expect(logo.style.getPropertyValue('--logo-tracking')).toBe('-0.05em');
    const ar = logo.querySelector('.logo-ar')!;
    expect(ar.textContent).toBe('مرسى');
    expect(ar.getAttribute('lang')).toBe('ar');
    expect(ar.getAttribute('dir')).toBe('rtl');
    expect(logo.querySelector('.logo-sep')).not.toBeNull();
  });

  it('puts the mark at 2/3 of a rounded tile, and of a circle for the avatar', () => {
    const { container } = render(
      <>
        <LogoTile size={24} />
        <LogoAvatar size={36} />
      </>,
    );
    const [tile, avatar] = Array.from(container.querySelectorAll<HTMLElement>('.logo-tile'));
    expect(tile!.style.borderRadius).toBe('5.52px');
    expect(tile!.querySelector('svg')!.getAttribute('width')).toBe('16');
    expect(avatar!.style.borderRadius).toBe('50%');
    expect(avatar!.querySelector('svg')!.getAttribute('width')).toBe('24');
  });
});
