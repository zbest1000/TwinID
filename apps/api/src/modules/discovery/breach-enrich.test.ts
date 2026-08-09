import { describe, expect, it } from 'vitest';
import { enrichBreach } from './breach-enrich.js';
import type { BreachCatalogEntry, BreachRecord } from '../../shared/providers/interfaces.js';

const rec: BreachRecord = {
  breachName: 'StealerLogsJan2025',
  dateAdded: '2025-01-13T00:00:00Z',
  dataClasses: ['Email addresses'],
  email: 'a@example.com',
  domain: null,
};

function meta(over: Partial<BreachCatalogEntry> = {}): BreachCatalogEntry {
  return {
    name: 'StealerLogsJan2025',
    title: 'Stealer Logs, Jan 2025',
    domain: null,
    description: '',
    breachDate: '2025-01-13',
    pwnCount: 71039833,
    dataClasses: ['Email addresses', 'Passwords'],
    isSensitive: false,
    isMalware: false,
    isStealerLog: true,
    isSpamList: false,
    logoPath: null,
    ...over,
  };
}

describe('enrichBreach', () => {
  it('passes through the raw record when there is no catalogue entry', () => {
    const e = enrichBreach(rec, null);
    expect(e.displayName).toBe('StealerLogsJan2025'); // canonical name, no Title available
    expect(e.dataClasses).toEqual(['Email addresses']);
    expect(e.snippet).toBe('Exposed data: Email addresses.');
  });

  it('prefers catalogue data classes + display title, and flags stealer-log malware', () => {
    const e = enrichBreach(rec, meta());
    expect(e.displayName).toBe('Stealer Logs, Jan 2025');
    expect(e.dataClasses).toEqual(['Email addresses', 'Passwords']);
    expect(e.snippet).toBe(
      'Exposed data: Email addresses, Passwords. Sourced from stealer-log malware. 71,039,833 accounts affected.',
    );
  });

  it('labels a plain malware breach (not a stealer log) and omits prevalence when unknown', () => {
    const e = enrichBreach(rec, meta({ isStealerLog: false, isMalware: true, pwnCount: 0 }));
    expect(e.snippet).toContain('Sourced from malware.');
    expect(e.snippet).not.toContain('accounts affected');
  });

  it('labels a sensitive breach', () => {
    const e = enrichBreach(rec, meta({ isStealerLog: false, isSensitive: true, pwnCount: 0 }));
    expect(e.snippet).toContain('Sourced from sensitive.');
  });

  it('keeps the record data classes when the catalogue entry has none', () => {
    const e = enrichBreach(rec, meta({ dataClasses: [] }));
    expect(e.dataClasses).toEqual(['Email addresses']);
  });

  it('recovers the real breached domain from the catalogue when the record lacks one', () => {
    const e = enrichBreach(rec, meta({ domain: 'example.com' }));
    expect(e.domain).toBe('example.com');
  });
});
