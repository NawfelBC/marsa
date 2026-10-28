// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Select } from './select';

const MODES = [
  { value: 'sea_fcl', label: 'Sea FCL' },
  { value: 'sea_lcl', label: 'Sea LCL', disabled: true },
  { value: 'air', label: 'Air' },
  { value: 'road', label: 'Road' },
];

beforeAll(() => {
  // jsdom has neither layout nor scrolling.
  Element.prototype.scrollIntoView = function scrollIntoView() {};
});
afterEach(() => cleanup());

const box = () => screen.getByRole('combobox', { name: 'Mode' }) as HTMLSelectElement;
const list = () => document.querySelector('.m-select-list') as HTMLElement;
const isOpen = () => list().hasAttribute('data-open');

describe('Select', () => {
  it('keeps a native select with the label, name and options for forms and no-JS', () => {
    render(
      <label>
        Mode
        <Select name="mode" options={MODES} placeholder="Any" defaultValue="air" />
      </label>,
    );
    expect(box().name).toBe('mode');
    expect(box().value).toBe('air');
    expect([...box().options].map((o) => o.value)).toEqual(['', 'sea_fcl', 'sea_lcl', 'air', 'road']);
  });

  it('opens its own list on press instead of the browser popup, and picks an option', () => {
    const onChange = vi.fn();
    render(
      <label>
        Mode
        <Select
          name="mode"
          options={MODES}
          defaultValue="sea_fcl"
          onChange={(e) => onChange(e.target.value)}
        />
      </label>,
    );
    const wrap = box().parentElement!;
    const press = fireEvent.mouseDown(wrap);
    expect(press).toBe(false); // default prevented: no native popup
    expect(isOpen()).toBe(true);
    expect(box().getAttribute('aria-expanded')).toBe('true');
    expect(within(list()).getByRole('option', { name: 'Sea FCL' }).getAttribute('aria-selected')).toBe(
      'true',
    );

    fireEvent.click(within(list()).getByRole('option', { name: 'Air' }));
    expect(box().value).toBe('air');
    expect(onChange).toHaveBeenCalledWith('air');
    expect(isOpen()).toBe(false);
    expect(document.activeElement).toBe(box());
  });

  it('ignores disabled options and the select when disabled', () => {
    const { rerender } = render(
      <label>
        Mode
        <Select options={MODES} defaultValue="sea_fcl" />
      </label>,
    );
    fireEvent.mouseDown(box().parentElement!);
    fireEvent.click(within(list()).getByRole('option', { name: 'Sea LCL' }));
    expect(box().value).toBe('sea_fcl');

    rerender(
      <label>
        Mode
        <Select options={MODES} defaultValue="sea_fcl" disabled />
      </label>,
    );
    fireEvent.mouseDown(document.body);
    fireEvent.mouseDown(box().parentElement!);
    expect(isOpen()).toBe(false);
  });

  it('works from the keyboard: arrows skip disabled, Enter picks, Escape closes, letters jump', () => {
    const onChange = vi.fn();
    render(
      <label>
        Mode
        <Select options={MODES} defaultValue="sea_fcl" onChange={(e) => onChange(e.target.value)} />
      </label>,
    );
    box().focus();
    fireEvent.keyDown(box(), { key: 'ArrowDown' });
    expect(isOpen()).toBe(true);
    fireEvent.keyDown(box(), { key: 'ArrowDown' });
    const active = box().getAttribute('aria-activedescendant')!;
    expect(document.getElementById(active)?.textContent).toBe('Air');
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(onChange).toHaveBeenLastCalledWith('air');
    expect(isOpen()).toBe(false);

    fireEvent.keyDown(box(), { key: ' ' });
    fireEvent.keyDown(box(), { key: 'r' });
    expect(document.getElementById(box().getAttribute('aria-activedescendant')!)?.textContent).toBe('Road');
    fireEvent.keyDown(box(), { key: 'Escape' });
    expect(isOpen()).toBe(false);
    expect(box().value).toBe('air');
  });

  it('closes on a press outside without changing the value', () => {
    render(
      <label>
        Mode
        <Select options={MODES} defaultValue="road" />
      </label>,
    );
    fireEvent.mouseDown(box().parentElement!);
    expect(isOpen()).toBe(true);
    fireEvent.pointerDown(document.body);
    expect(isOpen()).toBe(false);
    expect(box().value).toBe('road');
  });

  it('stays controlled: the parent owns the value', () => {
    function Controlled() {
      const [mode, setMode] = useState('sea_fcl');
      return (
        <>
          <label>
            Mode
            <Select options={MODES} value={mode} onChange={(e) => setMode(e.target.value)} />
          </label>
          <output>{mode}</output>
        </>
      );
    }
    render(<Controlled />);
    fireEvent.mouseDown(box().parentElement!);
    fireEvent.click(within(list()).getByRole('option', { name: 'Road' }));
    expect(screen.getByRole('status').textContent).toBe('road');
    expect(box().value).toBe('road');
  });

  it('submits the picked value with the form', () => {
    const onSubmit = vi.fn();
    render(
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit(new FormData(e.currentTarget).get('mode'));
        }}
      >
        <label>
          Mode
          <Select name="mode" options={MODES} placeholder="Choose" defaultValue="" />
        </label>
        <button type="submit">Save</button>
      </form>,
    );
    fireEvent.mouseDown(box().parentElement!);
    fireEvent.click(within(list()).getByRole('option', { name: 'Air' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSubmit).toHaveBeenCalledWith('air');
  });

  it('leaves touch devices on the native picker, so only one list opens', () => {
    const matchMedia = vi.fn((query: string) => ({ matches: false, media: query }));
    vi.stubGlobal('matchMedia', matchMedia);
    try {
      render(
        <label>
          Mode
          <Select options={MODES} defaultValue="air" />
        </label>,
      );
      expect(matchMedia).toHaveBeenCalledWith('(hover: hover) and (pointer: fine)');
      expect(box().parentElement!.hasAttribute('data-enhanced')).toBe(false);
      fireEvent.mouseDown(box().parentElement!);
      expect(document.querySelector('.m-select-list')).toBeNull();
      expect(box().getAttribute('aria-expanded')).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
