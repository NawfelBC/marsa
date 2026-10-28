// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ConfirmButton } from './confirm';
import { Dialog } from './dialog';
import { FileDrop } from './file-drop';
import { Segmented } from './segmented';
import { Switch } from './switch';
import { TabPanel, Tabs } from './tabs';
import { ToastProvider, useToast } from './toast';

beforeAll(() => {
  // jsdom does not implement <dialog> modality.
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
  };
});
afterEach(() => cleanup());

describe('Switch', () => {
  it('toggles uncontrolled state and reports changes', () => {
    const onChange = vi.fn();
    render(<Switch label="Require supplier TRN" onChange={onChange} name="trn" />);
    const control = screen.getByRole('switch', { name: 'Require supplier TRN' });
    expect(control.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(control);
    expect(control.getAttribute('aria-checked')).toBe('true');
    expect(onChange).toHaveBeenCalledWith(true);
    expect((document.querySelector('input[name=trn]') as HTMLInputElement).value).toBe('on');
  });

  it('stays put when controlled and does nothing when disabled', () => {
    const onChange = vi.fn();
    const { rerender } = render(<Switch label="x" checked={false} onChange={onChange} />);
    fireEvent.click(screen.getByRole('switch'));
    expect(onChange).toHaveBeenCalledWith(true);
    expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('false');
    rerender(<Switch label="x" checked disabled onChange={onChange} />);
    fireEvent.click(screen.getByRole('switch'));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('switch').hasAttribute('disabled')).toBe(true);
  });

  it('with a reason, stays focusable, announces why, and ignores clicks', () => {
    const onChange = vi.fn();
    render(
      <Switch
        label="Auto-post clean invoices"
        disabled
        disabledReason="Locked by your operator"
        onChange={onChange}
      />,
    );
    const control = screen.getByRole('switch', { name: 'Auto-post clean invoices' });
    expect(control.hasAttribute('disabled')).toBe(false);
    expect(control.getAttribute('aria-disabled')).toBe('true');
    expect(document.getElementById(control.getAttribute('aria-describedby')!)?.textContent).toBe(
      'Locked by your operator',
    );
    fireEvent.click(control);
    expect(onChange).not.toHaveBeenCalled();
    expect(control.getAttribute('aria-checked')).toBe('false');
  });

  it('uses the visible label as its name', () => {
    render(<Switch label="Active" showLabel defaultChecked />);
    expect(screen.getByRole('switch', { name: 'Active' })).toBeTruthy();
  });
});

describe('Tabs', () => {
  function Harness() {
    const [tab, setTab] = useState('overview');
    const items = [
      { id: 'overview', label: 'Overview' },
      { id: 'rules', label: 'Rules' },
      { id: 'learned', label: 'Learned' },
    ];
    return (
      <>
        <Tabs label="Crew member" items={items} value={tab} onChange={setTab} idBase="crew" />
        {items.map((item) => (
          <TabPanel key={item.id} idBase="crew" id={item.id} active={tab === item.id}>
            Panel {item.label}
          </TabPanel>
        ))}
      </>
    );
  }

  it('moves with arrow keys, wraps, and supports Home/End', () => {
    render(<Harness />);
    const overview = screen.getByRole('tab', { name: 'Overview' });
    overview.focus();
    fireEvent.keyDown(overview, { key: 'ArrowRight' });
    expect(screen.getByRole('tab', { name: 'Rules' }).getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Rules' }));
    expect(screen.getByRole('tabpanel').textContent).toBe('Panel Rules');
    fireEvent.keyDown(document.activeElement!, { key: 'End' });
    expect(screen.getByRole('tab', { name: 'Learned' }).getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    expect(screen.getByRole('tab', { name: 'Overview' }).getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft' });
    expect(screen.getByRole('tab', { name: 'Learned' }).getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(document.activeElement!, { key: 'Home' });
    expect(screen.getByRole('tab', { name: 'Overview' }).getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(document.activeElement!, { key: 'a' });
    expect(screen.getByRole('tab', { name: 'Overview' }).getAttribute('aria-selected')).toBe('true');
  });
});

describe('Segmented', () => {
  it('calls onChange with the clicked value', () => {
    const onChange = vi.fn();
    render(
      <Segmented
        label="Period"
        value="today"
        onChange={onChange}
        options={[
          { value: 'today', label: 'Today' },
          { value: 'week', label: 'Week' },
        ]}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Week' }));
    expect(onChange).toHaveBeenCalledWith('week');
  });
});

describe('Dialog', () => {
  it('opens, closes on Escape (cancel) and on backdrop click', () => {
    const onClose = vi.fn();
    const { rerender } = render(<Dialog open={false} onClose={onClose} title="Approve anyway?" />);
    expect(screen.queryByRole('heading', { name: 'Approve anyway?' })).toBeNull();
    rerender(
      <Dialog
        open
        onClose={onClose}
        title="Approve anyway?"
        description="This quote is below the 10% minimum margin."
      />,
    );
    const dialog = document.querySelector('dialog')!;
    expect(dialog.hasAttribute('open')).toBe(true);
    expect(dialog.getAttribute('aria-labelledby')).toBeTruthy();
    fireEvent(dialog, new Event('cancel', { cancelable: true }));
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(dialog);
    expect(onClose).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole('heading', { name: 'Approve anyway?' }));
    expect(onClose).toHaveBeenCalledTimes(2);
    rerender(<Dialog open={false} onClose={onClose} title="Approve anyway?" />);
    expect(dialog.hasAttribute('open')).toBe(false);
  });
});

describe('ConfirmButton', () => {
  function Harness({ onSubmit, required = false }: { onSubmit: (fd: FormData) => void; required?: boolean }) {
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit(new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter));
        }}
      >
        <input type="hidden" name="id" value="r1" />
        {required ? <input name="reason" aria-label="Reason" required /> : null}
        <ConfirmButton title="Delete this rule?" description="It cannot be undone." name="op" value="delete">
          Delete
        </ConfirmButton>
      </form>
    );
  }

  it('submits only after Confirm, with the form fields and its own value', () => {
    const onSubmit = vi.fn();
    render(<Harness onSubmit={onSubmit} />);
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: 'Delete this rule?' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.queryByRole('heading', { name: 'Delete this rule?' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    const confirm = screen.getAllByRole('button', { name: 'Delete' }).at(-1)!;
    fireEvent.click(confirm);
    expect(onSubmit).toHaveBeenCalledTimes(1);
    const fd = onSubmit.mock.calls[0]![0] as FormData;
    expect(fd.get('id')).toBe('r1');
    expect(fd.get('op')).toBe('delete');
    expect(screen.queryByRole('heading', { name: 'Delete this rule?' })).toBeNull();
  });

  it('does not ask while the form is invalid', () => {
    const onSubmit = vi.fn();
    render(<Harness onSubmit={onSubmit} required />);
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(screen.queryByRole('heading', { name: 'Delete this rule?' })).toBeNull();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

describe('Toast', () => {
  function Trigger({ tone }: { tone: 'ok' | 'crit' }) {
    const { toast } = useToast();
    return (
      <button
        type="button"
        onClick={() =>
          toast({
            tone,
            title: tone === 'ok' ? 'Sent 09:44' : 'Something went wrong',
            traceCode: 'MR-7K2Q-9XH4',
          })
        }
      >
        fire
      </button>
    );
  }

  it('auto-dismisses success toasts after 5 s', () => {
    vi.useFakeTimers();
    render(
      <ToastProvider>
        <Trigger tone="ok" />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'fire' }));
    expect(screen.getByRole('status').textContent).toContain('Sent 09:44');
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.queryByText('Sent 09:44')).toBeNull();
    vi.useRealTimers();
  });

  it('a new toast does not restart the timers of the others', () => {
    vi.useFakeTimers();
    function Two() {
      const { toast } = useToast();
      return (
        <>
          <button type="button" onClick={() => toast({ tone: 'ok', title: 'First' })}>
            first
          </button>
          <button type="button" onClick={() => toast({ tone: 'ok', title: 'Second' })}>
            second
          </button>
        </>
      );
    }
    render(
      <ToastProvider>
        <Two />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'first' }));
    act(() => {
      vi.advanceTimersByTime(4000);
    });
    fireEvent.click(screen.getByRole('button', { name: 'second' }));
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.queryByText('First')).toBeNull();
    expect(screen.getByText('Second')).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(4000);
    });
    expect(screen.queryByText('Second')).toBeNull();
    vi.useRealTimers();
  });

  it('keeps errors until dismissed and shows the trace reference', () => {
    vi.useFakeTimers();
    render(
      <ToastProvider>
        <Trigger tone="crit" />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'fire' }));
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(screen.getByRole('alert').textContent).toContain('MR-7K2Q-9XH4');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('alert')).toBeNull();
    vi.useRealTimers();
  });

  it('throws a clear error outside the provider', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() => render(<Trigger tone="ok" />)).toThrow(/ToastProvider/);
    spy.mockRestore();
  });
});

describe('FileDrop', () => {
  const file = (name: string, size: number, type: string) => {
    const f = new File(['x'], name, { type });
    Object.defineProperty(f, 'size', { value: size });
    return f;
  };

  it('accepts matching files and rejects too large or wrong types', () => {
    const onFiles = vi.fn();
    const onReject = vi.fn();
    render(
      <FileDrop
        label="Upload a rate sheet"
        accept=".xlsx,.csv"
        maxBytes={1000}
        onFiles={onFiles}
        onReject={onReject}
      />,
    );
    const input = document.querySelector('input[type=file]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [file('rates.xlsx', 10, '')] } });
    expect(onFiles).toHaveBeenCalledTimes(1);
    fireEvent.change(input, { target: { files: [file('big.xlsx', 5000, '')] } });
    expect(onReject).toHaveBeenLastCalledWith(expect.stringContaining('larger than'));
    fireEvent.change(input, { target: { files: [file('photo.png', 10, 'image/png')] } });
    expect(onReject).toHaveBeenLastCalledWith(expect.stringContaining('not a supported'));
  });

  it('handles drops and MIME wildcards; ignores drops when disabled', () => {
    const onFiles = vi.fn();
    const { container, rerender } = render(<FileDrop label="Drop" accept="image/*" onFiles={onFiles} />);
    const zone = container.querySelector('.m-filedrop')!;
    fireEvent.dragOver(zone);
    expect(zone.className).toContain('is-over');
    fireEvent.drop(zone, { dataTransfer: { files: [file('a.png', 10, 'image/png')] } });
    expect(onFiles).toHaveBeenCalledTimes(1);
    expect(zone.className).not.toContain('is-over');
    rerender(<FileDrop label="Drop" accept="image/*" onFiles={onFiles} disabled />);
    fireEvent.drop(zone, { dataTransfer: { files: [file('a.png', 10, 'image/png')] } });
    expect(onFiles).toHaveBeenCalledTimes(1);
  });
});
