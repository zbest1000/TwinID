import { describe, expect, it } from 'vitest';
import { importPayloadFromFile, isAccountExport } from './import-payload.js';

const snapshot = {
  identity: { id: 'i1', legalFirstName: 'Dana', legalLastName: 'Rivera', preferredName: null },
  aliases: [{ id: 'a1', aliasType: 'username', value: 'drivera' }, { id: 'a2', aliasType: 'maiden', value: 'X' }],
  emails: [{ id: 'e1', email: 'dana@work.example' }],
  phones: [{ id: 'p1', phoneNumber: '+15125550199' }],
  locations: [{ id: 'l1', city: 'Austin', state: 'TX' }, { id: 'l2', city: null }],
  employers: [{ id: 'm1', employerName: 'Northwind', title: null }],
  schools: [{ id: 's1', schoolName: 'UT Austin', degree: 'BS' }],
  businesses: [{ id: 'b1', legalName: 'Rivera Analytics LLC', state: 'TX', dbaName: null, createdAt: 'x' }],
  properties: [{ id: 'r1', addressLine1: '412 Oak Hollow Dr', city: 'Austin', relationship: 'own', postalCode: null }],
  signalCount: 9,
};

const expected = {
  legalFirstName: 'Dana',
  legalLastName: 'Rivera',
  preferredName: undefined,
  emails: ['dana@work.example'],
  usernames: ['drivera'],
  phones: ['+15125550199'],
  cities: [{ city: 'Austin', state: 'TX' }],
  employers: [{ employerName: 'Northwind' }],
  schools: [{ schoolName: 'UT Austin', degree: 'BS' }],
  businesses: [{ legalName: 'Rivera Analytics LLC', state: 'TX' }],
  properties: [{ addressLine1: '412 Oak Hollow Dr', city: 'Austin', relationship: 'own' }],
};

describe('importPayloadFromFile', () => {
  it('reads the identity section of a v2 export', () => {
    const file = { exportVersion: 2, format: 'twinid.account-export', generatedAt: 'x', sections: { identity: snapshot, findings: [] } };
    expect(isAccountExport(file)).toBe(true);
    expect(importPayloadFromFile(file)).toEqual(expected);
  });

  it('still reads the legacy v1 export and a bare snapshot', () => {
    expect(importPayloadFromFile({ format: 'twinid.account.v1', identity: snapshot })).toEqual(expected);
    expect(importPayloadFromFile(snapshot)).toEqual(expected);
  });

  it('passes a raw import body through and imports nothing from an export without a profile', () => {
    const raw = { emails: ['a@b.example'], cities: [{ city: 'Austin' }] };
    expect(importPayloadFromFile(raw)).toEqual(raw);
    expect(importPayloadFromFile({ exportVersion: 2, sections: { identity: null } })).toEqual({});
    expect(isAccountExport(raw)).toBe(false);
  });
});
