import { describe, expect, it } from 'vitest';
import { addressAppearsIn, businessNameAppearsIn, maskAddress, verifyResultSignals } from './normalize.js';

describe('addressAppearsIn (own street address verification)', () => {
  it('matches across suffix spellings, punctuation and case', () => {
    expect(addressAppearsIn('412 Oak Hollow Dr', '412 OAK HOLLOW DRIVE, Austin TX')).toBe(true);
    expect(addressAppearsIn('412 Oak Hollow Drive', 'Owner of 412 Oak Hollow Dr.')).toBe(true);
    expect(addressAppearsIn('9 N. Main Street', 'at 9 North Main St in Springfield')).toBe(true);
  });

  it('does not match a different house number or a longer one', () => {
    expect(addressAppearsIn('12 Oak St', '112 Oak St, Austin')).toBe(false);
    expect(addressAppearsIn('12 Oak St', '12 Oak Stream Rd')).toBe(false);
    expect(addressAppearsIn('412 Oak Hollow Dr', 'Oak Hollow Dr homes for sale')).toBe(false);
  });

  it('ignores the unit designator on the user side', () => {
    expect(addressAppearsIn('500 Elm Ave Apt 4B', '500 Elm Avenue, Springfield')).toBe(true);
  });
});

describe('maskAddress', () => {
  it('hides the house number and unit', () => {
    expect(maskAddress('412 Oak Hollow Dr')).toBe('••• Oak Hollow Dr');
    expect(maskAddress('500 Elm Ave Apt 4B')).toBe('••• Elm Ave');
    expect(maskAddress('12-14 5th Ave #3')).toBe('••• 5th Ave');
    expect(maskAddress('412 Oak Hollow Dr')).not.toMatch(/412/);
  });
});

describe('businessNameAppearsIn', () => {
  it('normalises entity suffixes and punctuation', () => {
    expect(businessNameAppearsIn('Rivera Analytics LLC', 'RIVERA ANALYTICS, L.L.C. — Texas filing')).toBe(true);
    expect(businessNameAppearsIn('Acme Widgets Inc.', 'Acme Widgets Incorporated')).toBe(true);
    expect(businessNameAppearsIn('Rivera Analytics LLC', 'Rivera Analytics is a data studio')).toBe(true);
  });

  it('does not accept a one-word core or a partial name', () => {
    expect(businessNameAppearsIn('Acme LLC', 'Acme hardware store')).toBe(false);
    expect(businessNameAppearsIn('Rivera Analytics LLC', 'Rivera Analytical Partners')).toBe(false);
  });
});

describe('verifyResultSignals keeps only address/business signals present in the text', () => {
  it('drops an address that is not on the page', () => {
    const kept = verifyResultSignals(
      [
        { type: 'address_exact', value: '412 Oak Hollow Dr' },
        { type: 'business_name', value: 'Rivera Analytics LLC' },
        { type: 'name_full', value: 'Dana Rivera' },
      ],
      'Rivera Analytics LLC — officers: Dana Rivera',
    );
    expect(kept.map((s) => s.type)).toEqual(['business_name', 'name_full']);
  });
});

describe('maskOwnAddresses', () => {
  it('hides the house number of the user\'s own address in free text only', async () => {
    const { maskOwnAddresses } = await import('./normalize.js');
    expect(maskOwnAddresses('412 Oak Hollow Dr, Austin — owner and sale history', ['412 Oak Hollow Drive'])).toBe(
      '••• Oak Hollow Dr, Austin — owner and sale history',
    );
    expect(maskOwnAddresses('1412 Oak Hollow Dr', ['412 Oak Hollow Dr'])).toBe('1412 Oak Hollow Dr');
    expect(maskOwnAddresses('412 Maple St', ['412 Oak Hollow Dr'])).toBe('412 Maple St');
  });
});
