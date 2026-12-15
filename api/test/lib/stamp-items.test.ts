// The two parsers the stamp needs (M10.2): the card WITH its version, and
// the QR guard the scan wrote.
import { describe, expect, it } from 'vitest';
import {
  parseQrGuard,
  parseStoredCard,
  qrGuardItem,
} from '../../src/lib/items';

const MEMBER = '01JEMEMBER0000000000000000';
const STAFF = '01JESTAFF00000000000000000';
const PK = `MEMBER#${MEMBER}`;

const cardItem = {
  PK,
  SK: 'CARD',
  cardNo: 1,
  stamps: 4,
  startedOn: '2026-12-01',
  lastVisitOn: '2026-12-10',
  version: 7,
};

describe('parseStoredCard', () => {
  it('answers null without a CARD item', () => {
    expect(parseStoredCard([])).toBeNull();
  });

  it('gives the card and its version', () => {
    expect(parseStoredCard([cardItem])).toStrictEqual({
      card: {
        cardNo: 1,
        stamps: 4,
        startedOn: '2026-12-01',
        lastVisitOn: '2026-12-10',
      },
      version: 7,
    });
  });

  it('treats a CARD item without a version (written by hand) as version 0', () => {
    const noVersion: Record<string, unknown> = { ...cardItem };
    delete noVersion.version;
    expect(parseStoredCard([noVersion])?.version).toBe(0);
  });

  it.each([-1, 1.5, '7', null])('refuses the version %s', (version) => {
    expect(() => parseStoredCard([{ ...cardItem, version }])).toThrow(
      'version must be a whole number of 0 or more',
    );
  });

  it('still checks the card itself (parseCard)', () => {
    expect(() => parseStoredCard([{ ...cardItem, stamps: 'four' }])).toThrow(
      'stamps',
    );
  });
});

describe('parseQrGuard', () => {
  const scannedAt = new Date('2026-12-14T19:31:50.123Z');
  const item = qrGuardItem({
    tokenId: 'AbCd_EfGh-IjKlMn',
    memberId: MEMBER,
    staffId: STAFF,
    branchId: 'br1',
    scannedAt,
    tokenExpiresAt: new Date(scannedAt.getTime() + 40_000),
  });

  it('reads back exactly what the scan wrote', () => {
    expect(parseQrGuard(item)).toStrictEqual({
      memberId: MEMBER,
      scannedBy: STAFF,
      branchId: 'br1',
      scannedAt,
    });
  });

  it.each([
    ['memberId', 'not-an-id', 'memberId is not valid'],
    ['memberId', undefined, 'memberId must be text'],
    ['scannedBy', `${STAFF}#X`, 'scannedBy is not valid'],
    ['branchId', 'BR1', 'branchId is not valid'],
    ['scannedAt', 'yesterday', 'scannedAt must be a time'],
    ['scannedAt', '2026-12-14T19:31:50Z', 'scannedAt must be a time'], // no ms
    ['scannedAt', 1797276710, 'scannedAt must be text'],
  ])('refuses %s = %s', (field, value, message) => {
    expect(() => parseQrGuard({ ...item, [field]: value })).toThrow(message);
  });

  it('lists every problem in one error', () => {
    expect(() =>
      parseQrGuard({ ...item, memberId: 'x', branchId: 'y#' }),
    ).toThrow(/memberId is not valid; branchId is not valid/);
  });
});
