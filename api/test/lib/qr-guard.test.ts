import { describe, expect, it } from 'vitest';
import { SCAN_SESSION_SECONDS } from '../../src/lib/stamp';
import {
  QR_GUARD_MARGIN_SECONDS,
  qrGuardItem,
  type QrScan,
} from '../../src/lib/items';

const MEMBER = '01JEMEMBER0000000000000000';
const STAFF = '01JESTAFF00000000000000000';
// The end of the scan session of scan() below, in Unix seconds, by code.
const SCAN_ENDS =
  Math.ceil(Date.parse('2026-12-14T19:31:50.123Z') / 1000) + 900;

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
      // M10.3 (changed on purpose): the scan session's end (scan + 15 min,
      // rounded up), plus the margin.
      expiresAt: SCAN_ENDS + QR_GUARD_MARGIN_SECONDS,
    });
  });

  it('lives 15 minutes after the scan, plus a minute (M10.3)', () => {
    expect(QR_GUARD_MARGIN_SECONDS).toBe(60);
    expect(SCAN_SESSION_SECONDS).toBe(900);
    // 19:31:50.123 rounded up = 19:31:51, + 900 + 60 s.
    expect(qrGuardItem(scan()).expiresAt).toBe(
      Date.parse('2026-12-14T19:31:51Z') / 1000 + 960,
    );
  });

  it('never ends before the QR code itself (a code longer than the session)', () => {
    // Not possible today (codes live at most 300 s), but single use must hold.
    const late = new Date('2026-12-14T20:00:00.001Z');
    expect(qrGuardItem(scan({ tokenExpiresAt: late })).expiresAt).toBe(
      Date.parse('2026-12-14T20:00:01Z') / 1000 + QR_GUARD_MARGIN_SECONDS,
    );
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
