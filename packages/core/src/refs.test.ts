import { describe, expect, it } from 'vitest';
import { containerCheckDigit, isValidAwbNumber, isValidContainerNumber } from './refs';

describe('reference check digits', () => {
  it.each([
    ['MSCU6612083', true],
    ['MSKU4821930', true],
    ['MSCU 661208-3', true],
    ['MSCU6612084', false], // D27: the mockup number fails the check digit
    ['MSKU4821937', false],
    ['MSCX6612083', false],
    ['MSCU661208', false],
  ])('container %s → %s', (value, expected) => {
    expect(isValidContainerNumber(value)).toBe(expected);
  });

  it('computes the ISO 6346 digit', () => {
    expect(containerCheckDigit('CSQU305438')).toBe(3);
  });

  it.each([
    ['17612345675', true],
    ['176-1234567-5', true],
    ['17612345676', false],
    ['1761234567', false],
  ])('AWB %s → %s', (value, expected) => {
    expect(isValidAwbNumber(value)).toBe(expected);
  });
});
