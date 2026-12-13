import { describe, expect, it } from 'vitest';
import {
  QR_GUARD_MARGIN_SECONDS,
  qrGuardItem,
  type QrScan,
} from '../../src/lib/items';

const MEMBER = '01JEMEMBER0000000000000000';
const STAFF = '01JESTAFF00000000000000000';

/** A scan with good values; tests change one field at a time. */
function scan(fields: Partial<QrScan> = {}): QrScan {
  return {
    tokenId: 'AbCd_EfGh-IjKlMn',
    memberId: MEMBER,
    staffId: STAFF,
    branchId: 'br1',
    scannedAt: new Date('2026-12-14T19:31:50.123Z'),
    tokenExpiresAt: new Date('2026-12-14T19:32:30.000Z'),
    ...fields,
  };
}

describe('qrGuardItem: the "used ticket" for one QR code', () => {
  it('has the data model’s key and fields', () => {
    expect(qrGuardItem(scan())).toStrictEqual({
      PK: 'QR#AbCd_EfGh-IjKlMn',
      SK: 'QR',
      type: 'QR',
      memberId: MEMBER,
      scannedBy: STAFF,
      branchId: 'br1',
      scannedAt: '2026-12-14T19:31:50.123Z',
      // 19:32:30 UTC in Unix seconds, plus the margin.
      expiresAt: 1797276750 + QR_GUARD_MARGIN_SECONDS,
    });
  });

  it('expires a minute after the code itself', () => {
    expect(QR_GUARD_MARGIN_SECONDS).toBe(60);
  });

  it('rounds the expiry UP to a whole second (never before the code ends)', () => {
    const item = qrGuardItem(
      scan({ tokenExpiresAt: new Date('2026-12-14T19:32:30.001Z') }),
    );
    expect(item.expiresAt).toBe(1797276751 + QR_GUARD_MARGIN_SECONDS);
  });

  it('keeps the staff id and the member id apart', () => {
    // Two different ids: swapping them in the code would show here.
    const item = qrGuardItem(scan());
    expect(item.memberId).toBe(MEMBER);
    expect(item.scannedBy).toBe(STAFF);
  });

  it.each<[string, Partial<QrScan>]>([
    ['a token id with "#"', { tokenId: 'AbCd_EfGh-IjK#Mn' }],
    ['a short token id', { tokenId: 'AbCd' }],
    ['a bad member id', { memberId: 'X#CARD' }],
    ['a bad staff id', { staffId: 'staff@example.com' }],
    ['a bad branch id', { branchId: 'BR1' }],
  ])('refuses %s', (_name, fields) => {
    expect(() => qrGuardItem(scan(fields))).toThrow(/Invalid/);
  });

  it('holds no email, name or token (only random ids, a branch and times)', () => {
    const text = JSON.stringify(qrGuardItem(scan()));
    expect(text).not.toMatch(/@|rq1|displayName|token/i);
  });
});
