// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ThemeToggle } from './theme-toggle';

beforeEach(() => {
  document.documentElement.dataset.theme = 'dark';
  document.cookie = 'marsa-theme=; max-age=0; path=/';
});
afterEach(() => cleanup());

describe('ThemeToggle', () => {
  it('switches the page, the cookie and reports the choice', async () => {
    const onChange = vi.fn();
    render(<ThemeToggle initial="dark" onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Switch to light mode' }));
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(document.documentElement.style.colorScheme).toBe('light');
    expect(document.cookie).toContain('marsa-theme=light');
    expect(onChange).toHaveBeenCalledWith('light');
    expect(await screen.findByRole('button', { name: 'Switch to dark mode' })).toBeTruthy();
  });

  it('keeps every toggle on the page in step', async () => {
    render(
      <>
        <ThemeToggle initial="dark" />
        <ThemeToggle initial="dark" variant="segmented" />
      </>,
    );
    fireEvent.click(screen.getByRole('radio', { name: 'Light' }));
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(await screen.findByRole('button', { name: 'Switch to dark mode' })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Light' }).getAttribute('aria-checked')).toBe('true');
  });

  it('does nothing when the chosen theme is already on', () => {
    const onChange = vi.fn();
    render(<ThemeToggle initial="dark" variant="segmented" onChange={onChange} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Dark' }));
    expect(onChange).not.toHaveBeenCalled();
    expect(document.cookie).not.toContain('marsa-theme=dark');
  });

  it('writes no cookie when the caller keeps the choice itself (the Outlook pane)', () => {
    const onChange = vi.fn();
    render(<ThemeToggle initial="dark" onChange={onChange} persist={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Switch to light mode' }));
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(document.cookie).not.toContain('marsa-theme=');
    expect(onChange).toHaveBeenCalledWith('light');
  });
});
