import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * "This number is mine" must not leave any part of the number in the audit log.
 * Audit rows are retained after account deletion (tamper-evident chain), so an
 * attestation entry may only reference the phone row id — never digits.
 *
 * DB-free: every I/O boundary is mocked; startPhoneLookup is stopped right after the
 * phone is added (createJob throws a sentinel) so only the attestation path runs.
 */

const h = vi.hoisted(() => ({
  writeAudit: vi.fn(),
  getByUserId: vi.fn(),
  listPhones: vi.fn(),
  addPhone: vi.fn(),
  listForUser: vi.fn(),
  createJob: vi.fn(),
}));

vi.mock('../../shared/audit/audit-service.js', () => ({ writeAudit: h.writeAudit }));
vi.mock('../identity/identity.repo.js', () => ({
  getByUserId: h.getByUserId,
  listPhones: h.listPhones,
  addPhone: h.addPhone,
}));
vi.mock('../consent/consent.repo.js', () => ({ listForUser: h.listForUser }));
vi.mock('./discovery.repo.js', () => ({ createJob: h.createJob }));

const { startPhoneLookup, phoneAttestationAudit } = await import('./discovery.service.js');

const USER = '11111111-1111-4111-8111-111111111111';
const IDENTITY = '22222222-2222-4222-8222-222222222222';
const STOP = new Error('stop after attestation');

/** Every digit group of the number a careless message could carry. */
function digitFragments(national10: string): string[] {
  return [
    national10, // 5125550123
    national10.slice(-4), // 0123 — what the old entry recorded
    national10.slice(-7), // 5550123
    national10.slice(3, 6), // 555
    national10.slice(0, 3), // 512
  ];
}

describe('identity.phone_ownership_attested audit entry', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.getByUserId.mockResolvedValue({ id: IDENTITY, userId: USER });
    h.listPhones.mockResolvedValue([]); // the number is NOT on the profile
    h.listForUser.mockResolvedValue([{ category: 'data_brokers', granted: true }]);
    h.addPhone.mockImplementation(async (_identityId, v, opts) => ({ id: opts?.id, ...v }));
    h.createJob.mockRejectedValue(STOP);
  });

  it('records that an attestation happened with the phone row id, and no digits of the number', async () => {
    await expect(
      startPhoneLookup(USER, '(512) 555-0123', { ipAddress: '127.0.0.1', userAgent: 'vitest' }, { attestOwnership: true }),
    ).rejects.toBe(STOP);

    const attest = h.writeAudit.mock.calls
      .map((c) => c[0])
      .find((e) => e.action === 'identity.phone_ownership_attested');
    expect(attest).toBeDefined();

    // Stable reference = the phone row that was inserted (same id), nothing else.
    const phoneIdUsed = h.addPhone.mock.calls[0]![2]?.id as string;
    expect(phoneIdUsed).toMatch(/^[0-9a-f-]{36}$/);
    expect(attest.targetType).toBe('identity_phone');
    expect(attest.targetId).toBe(phoneIdUsed);
    // The attestation is written BEFORE the number is added.
    expect(h.writeAudit.mock.invocationCallOrder[0]).toBeLessThan(h.addPhone.mock.invocationCallOrder[0]!);

    // No digit fragment of the number anywhere in the entry's free-text fields.
    const freeText = JSON.stringify({
      justification: attest.justification,
      targetType: attest.targetType,
      action: attest.action,
    });
    expect(freeText).not.toMatch(/\d/);
    // And no fragment in the entry as a whole (ids are random UUIDs; check the
    // fragments explicitly rather than "no digits", since UUIDs contain digits).
    const whole = JSON.stringify(attest);
    for (const frag of digitFragments('5125550123')) {
      expect(whole.replace(phoneIdUsed, '').replace(USER, '').replace(IDENTITY, '')).not.toContain(frag);
    }
  });

  it('the entry builder takes no phone number at all', () => {
    const entry = phoneAttestationAudit({ userId: USER, identityId: IDENTITY, phoneId: 'p-1', ctx: {} });
    expect(entry.justification).not.toMatch(/\d/);
    expect(Object.keys(entry)).not.toContain('phoneNumber');
  });

  it('a number already on the profile needs no attestation and writes none', async () => {
    h.listPhones.mockResolvedValue([{ phoneNumber: '+15125550123' }]);
    await expect(startPhoneLookup(USER, '512-555-0123', {})).rejects.toBe(STOP);
    expect(h.writeAudit.mock.calls.some((c) => c[0].action === 'identity.phone_ownership_attested')).toBe(false);
    expect(h.addPhone).not.toHaveBeenCalled();
  });
});
