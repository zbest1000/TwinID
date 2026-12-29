import { describe, expect, it } from 'vitest';
import { findPersonalDataInAudit } from './pii-scan.js';

const subject = {
  emails: ['dana.rivera@work.example'],
  phones: ['+15125550199'],
  streetAddresses: ['412 Oak Hollow Dr'],
  names: ['Dana Rivera'],
};

describe('findPersonalDataInAudit', () => {
  it('flags the old phone-attestation wording (last four digits)', () => {
    const hits = findPersonalDataInAudit(
      [
        {
          seq: 7,
          action: 'identity.phone_ownership_attested',
          justification: 'User attested ownership of the number ending 0199 to run a phone lookup',
        },
      ],
      subject,
    );
    expect(hits).toEqual([{ seq: 7, action: 'identity.phone_ownership_attested', field: 'justification', kind: 'phone' }]);
  });

  it('flags emails, names and street addresses in any field, and formatted numbers', () => {
    const hits = findPersonalDataInAudit(
      [
        { action: 'x', targetId: 'DANA.RIVERA@work.example' },
        { action: 'removal.submitted_on_behalf', justification: 'Authorized agent for Dana Rivera' },
        { action: 'y', justification: 'property at 412 oak hollow dr' },
        { action: 'z', justification: 'listing for Oak Hollow' },
        { action: 'w', justification: 'call (512) 555-0199' },
      ],
      subject,
    );
    expect(hits.map((h) => h.kind)).toEqual(['email', 'name', 'address', 'address', 'phone']);
  });

  it('does not flag row ids, hashes, IPs or the current entries', () => {
    const hits = findPersonalDataInAudit(
      [
        // A UUID that happens to contain "0199" and a hash containing "5550199".
        { action: 'identity.phone_ownership_attested', targetType: 'identity_phone', targetId: '0199aaaa-0199-4199-8199-5550199abcde', justification: 'User attested that a phone number is theirs to run a phone lookup' },
        { action: 'a', justification: 'ab5550199cdef0123456789abcdef0123456789' },
        { action: 'auth.login', ipAddress: '10.5.0.199', userAgent: 'Mozilla/5.0 (X11; Linux x86_64) 0199' },
        { action: 'removal.submitted_on_behalf', justification: 'Authorized agent under removal authorization 3f2a0c1e-1111-4111-8111-222222222222' },
      ],
      subject,
    );
    expect(hits).toEqual([]);
  });
});
