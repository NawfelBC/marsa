import { describe, expect, it } from 'vitest';
import {
  displayOrganizationName,
  emailDomain,
  isFreeMailDomain,
  normalizeEmail,
  normalizeOrganizationName,
  shortOrganizationName,
} from './names';

describe('normalizeOrganizationName (03 §3.2)', () => {
  it.each([
    ['Gulf Steel Works LLC', 'gulf steel works'],
    ['GULF STEEL WORKS L.L.C.', 'gulf steel works'],
    ['Mundra Pipe Traders Pvt Ltd', 'mundra pipe traders'],
    ['Mundra Pipe Traders Private Limited', 'mundra pipe traders'],
    ['Ningbo Hengda Export Co., Ltd.', 'ningbo hengda export'],
    ['Al Noor Trading L.L.C', 'al noor trading'],
    ['Sino Bridge Logistics FZE', 'sino bridge logistics'],
    ['Desert Rose Cosmetics FZCO', 'desert rose cosmetics'],
    ['  Kanzara   Cargo  Services ', 'kanzara cargo services'],
    ['Zenith Electronics & Co', 'zenith electronics'],
    ['', ''],
  ])('%s → %s', (input, expected) => {
    expect(normalizeOrganizationName(input)).toBe(expected);
  });

  it('keeps Arabic script, removing diacritics and tatweel', () => {
    expect(normalizeOrganizationName('شركة الخليج للشحن ذ.م.م')).toBe('شركة الخليج للشحن');
    expect(normalizeOrganizationName('الخـــليج')).toBe('الخليج');
  });
});

describe('email helpers', () => {
  it('normalises case and whitespace and extracts the domain', () => {
    expect(normalizeEmail('  Faisal@KanzaraCargo.AE ')).toBe('faisal@kanzaracargo.ae');
    expect(emailDomain('Hassan@AlMajid.com')).toBe('almajid.com');
    expect(emailDomain('not-an-email')).toBeNull();
  });

  it('recognises free-mail domains (02 §3.1 step 3)', () => {
    expect(isFreeMailDomain('gmail.com')).toBe(true);
    expect(isFreeMailDomain('Hotmail.com')).toBe(true);
    expect(isFreeMailDomain('almajid.com')).toBe(false);
  });
});

describe('displayOrganizationName', () => {
  it.each([
    ['Al Noor Trading LLC', 'Al Noor Trading'],
    ['Gulf Steel Works L.L.C.', 'Gulf Steel Works'],
    ['Ningbo Hengda Export Co.', 'Ningbo Hengda Export'],
    ['Mundra Pipe Traders Pvt Ltd', 'Mundra Pipe Traders'],
    ['Hanse Forwarding GmbH', 'Hanse Forwarding'],
    ['MSC', 'MSC'],
    ['LLC', 'LLC'],
  ])('%s → %s', (input, expected) => {
    expect(displayOrganizationName(input)).toBe(expected);
  });
});

describe("shortOrganizationName (Home's Coming up)", () => {
  it.each([
    ['Al Majid Trading LLC', 'Al Majid'],
    ['Al Majid Trading', 'Al Majid'],
    ['Horizon General Trading FZE', 'Horizon General Trading'],
    ['Bluewave Textiles', 'Bluewave Textiles'],
    ['Desert Logistics', 'Desert Logistics'],
    ['Zenith Group', 'Zenith Group'],
    ['Gulf Star International Group', 'Gulf Star International'],
  ])('%s → %s', (name, short) => expect(shortOrganizationName(name)).toBe(short));
});
