import { parseLocations, isAvailableAt } from '../src/utils/locationParser';

const KNOWN = ['GT', 'NW', 'VD', 'LG', 'NT'];

describe('parseLocations', () => {
  it('parses single location', () => {
    expect(parseLocations('GT', KNOWN)).toEqual(['GT']);
  });

  it('parses multiple comma-separated locations', () => {
    expect(parseLocations('GT, NW, LG', KNOWN)).toEqual(['GT', 'NW', 'LG']);
  });

  it('is case-insensitive', () => {
    expect(parseLocations('gt', KNOWN)).toEqual(['GT']);
    expect(parseLocations('nw', KNOWN)).toEqual(['NW']);
  });

  it('ignores unknown location codes', () => {
    expect(parseLocations('GT, NOTACODE, NW', KNOWN)).toEqual(['GT', 'NW']);
  });

  it('returns empty array for empty string', () => {
    expect(parseLocations('', KNOWN)).toEqual([]);
    expect(parseLocations(undefined, KNOWN)).toEqual([]);
  });

  it('does not partial-match (NW must not match NEW)', () => {
    expect(parseLocations('NEW', KNOWN)).toEqual([]);
    expect(parseLocations('NW', KNOWN)).toEqual(['NW']);
  });

  it('trims whitespace', () => {
    expect(parseLocations('  GT  ,  LG  ', KNOWN)).toEqual(['GT', 'LG']);
  });
});

describe('isAvailableAt', () => {
  it('returns true when item has no location restriction', () => {
    expect(isAvailableAt([], 'GT')).toBe(true);
  });

  it('returns true when location matches', () => {
    expect(isAvailableAt(['GT', 'NW'], 'GT')).toBe(true);
  });

  it('returns false when location does not match', () => {
    expect(isAvailableAt(['GT', 'NW'], 'LG')).toBe(false);
  });
});
