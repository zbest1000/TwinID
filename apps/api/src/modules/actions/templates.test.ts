import { describe, expect, it } from 'vitest';
import { generateAction } from './templates.js';

describe('generateAction — request_removal letter', () => {
  it('names the record by its matched detail and does NOT cite a search/pagination URL', () => {
    const a = generateAction('request_removal', {
      fullName: 'Bismark Aguocha',
      sourceName: 'Whitepages',
      sourceType: 'broker',
      sourceUrl: 'https://www.whitepages.com/phone/1-401-500?page=24', // volatile search URL
      optOutUrl: 'https://www.whitepages.com/suppression-requests',
      matchedDetail: { label: 'Phone number', value: '(401) 500-7961' },
    });
    expect(a.emailBody).toContain('• Phone number: (401) 500-7961');
    expect(a.emailBody).not.toContain('?page=24');
    expect(a.emailBody).toContain('please locate and remove');
  });

  it('cites a URL only when it points at a specific listing', () => {
    const a = generateAction('request_removal', {
      fullName: 'Dana Rivera',
      sourceName: 'Spokeo',
      sourceType: 'broker',
      sourceUrl: 'https://www.spokeo.com/Dana-Rivera/Texas/p12345',
      optOutUrl: null,
      matchedDetail: null,
    });
    expect(a.emailBody).toContain('• Listing: https://www.spokeo.com/Dana-Rivera/Texas/p12345');
  });
});
