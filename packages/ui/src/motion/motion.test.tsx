// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CountUp, GrowBar, LivePulse, RingChart, Ticker } from './motion';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function reducedMotion(matches: boolean) {
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: matches && q.includes('reduce'),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
}

describe('CountUp', () => {
  it('announces only the final value and lays it out from the first render (no layout shift)', () => {
    reducedMotion(false);
    const { container } = render(
      <CountUp value={541000} from={0} format={{ kind: 'money', currency: 'AED' }} />,
    );
    expect(screen.getByText('AED 5,410', { selector: '.sr-only' })).toBeTruthy();
    expect(container.querySelector('.count-up-final')?.textContent).toBe('AED 5,410');
  });

  it('shows the final value at once under reduced motion', async () => {
    reducedMotion(true);
    const { container } = render(<CountUp value={138} from={0} />);
    await act(async () => undefined);
    expect(container.querySelector('.count-up-now')?.textContent).toBe('138');
  });
});

describe('the rest of the kit', () => {
  it('labels a live pulse only when it means something', () => {
    render(<LivePulse label="Crew working" />);
    expect(screen.getByRole('img', { name: 'Crew working' })).toBeTruthy();
  });

  it('grows a bar by scaling, clamped to 0–1', () => {
    const { container } = render(<GrowBar value={1.4} label="Under 15 min: 62%" />);
    expect((container.querySelector('.grow-bar b') as HTMLElement).style.transform).toBe('scaleX(1)');
    expect(screen.getByRole('img', { name: 'Under 15 min: 62%' })).toBeTruthy();
  });

  it('draws one segment per value and nothing for an empty ring', () => {
    const { container, rerender } = render(
      <RingChart
        label="Work by crew member"
        segments={[
          { value: 3, tone: 'accent', label: 'Operations Coordinator' },
          { value: 1, tone: 'info', label: 'Pricing Officer' },
        ]}
      />,
    );
    expect(container.querySelectorAll('.ring-seg')).toHaveLength(2);
    rerender(<RingChart label="Nothing yet" segments={[]} />);
    expect(container.querySelectorAll('.ring-seg')).toHaveLength(0);
  });

  it('hides the ticker copy from assistive tech', () => {
    const { container } = render(<Ticker label="Just finished">{[<span key="a">One</span>]}</Ticker>);
    expect(container.querySelector('.ticker-copy')?.getAttribute('aria-hidden')).toBe('true');
    expect(screen.getByRole('region', { name: 'Just finished' })).toBeTruthy();
  });
});
