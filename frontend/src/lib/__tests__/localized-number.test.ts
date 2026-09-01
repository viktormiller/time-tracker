import { describe, expect, it } from 'vitest';
import { parseLocalizedNumber } from '../localized-number';

describe('parseLocalizedNumber', () => {
  it('accepts a dot as a decimal separator', () => {
    expect(parseLocalizedNumber('25978.8')).toBe(25978.8);
  });

  it('accepts a comma as a decimal separator', () => {
    expect(parseLocalizedNumber('25978,8')).toBe(25978.8);
  });

  it('accepts German grouped values', () => {
    expect(parseLocalizedNumber('25.978,8')).toBe(25978.8);
    expect(parseLocalizedNumber('25.978')).toBe(25978);
  });

  it('accepts English grouped values when a decimal part is present', () => {
    expect(parseLocalizedNumber('25,978.8')).toBe(25978.8);
  });

  it('rejects empty or malformed values', () => {
    expect(parseLocalizedNumber('')).toBeNull();
    expect(parseLocalizedNumber('25.97.8')).toBeNull();
    expect(parseLocalizedNumber('abc')).toBeNull();
  });
});
