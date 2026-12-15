import { describe, expect, it } from 'vitest';
import type { QrGuard } from '../../src/lib/items';
import {
  checkScanSession,
  MAX_STAMP_BODY_LENGTH,
  parseStampRequest,
  SCAN_SESSION_SECONDS,
  STAMP_REFUSAL_STATUS,
} from '../../src/lib/stamp';

const MEMBER = '01JEMEMBER0000000000000000';
const STAFF = '01JESTAFF00000000000000000';
const OTHER_STAFF = '01JESTAFF00000000000000009';
const STAMP_ID = '01JFSTAMP00000000000000001';
const SCAN_ID = 'AbCd_EfGh-IjKlMn';

const good = { scanId: SCAN_ID, branchId: 'br1', stampId: STAMP_ID };

describe('parseStampRequest', () => {
  it('reads the three fields', () => {
    expect(parseStampRequest(JSON.stringify(good))).toStrictEqual(good);
  });

  it('ignores extra fields, e.g. a member id the tablet should not send', () => {
    const body = JSON.stringify({ ...good, memberId: MEMBER });
    expect(parseStampRequest(body)).toStrictEqual(good);
  });

  it('decodes a base64 body (API Gateway can send one)', () => {
    const body = Buffer.from(JSON.stringify(good)).toString('base64');
    expect(parseStampRequest(body, true)).toStrictEqual(good);
  });

  // Each row breaks ONE thing (M3 lesson 3).
  it.each<[string, unknown]>([
    ['no scanId', { ...good, scanId: undefined }],
    ['scanId too short', { ...good, scanId: 'AbCd' }],
    ['scanId with #', { ...good, scanId: 'AbCd_EfGh-IjKl#n' }],
    ['scanId a number', { ...good, scanId: 1234567890123456 }],
    ['no branchId', { ...good, branchId: undefined }],
    ['branchId with #', { ...good, branchId: 'br1#X' }],
    ['no stampId', { ...good, stampId: undefined }],
    ['stampId not a ULID', { ...good, stampId: 'stamp-1' }],
    ['stampId lower case', { ...good, stampId: STAMP_ID.toLowerCase() }],
    ['a JSON list', [good]],
    ['null', null],
    ['text', 'hello'],
  ])('refuses %s', (_name, data) => {
    expect(parseStampRequest(JSON.stringify(data))).toBeNull();
  });

  it('refuses a missing body, broken JSON and a huge body', () => {
    expect(parseStampRequest(undefined)).toBeNull();
    expect(parseStampRequest('{"scanId":')).toBeNull();
    const huge = JSON.stringify({
      ...good,
      pad: 'x'.repeat(MAX_STAMP_BODY_LENGTH),
    });
    expect(parseStampRequest(huge)).toBeNull();
  });

  it('accepts a body of exactly the maximum length', () => {
    const base = JSON.stringify({ ...good, pad: '' });
    const body = JSON.stringify({
      ...good,
      pad: 'x'.repeat(MAX_STAMP_BODY_LENGTH - base.length),
    });
    expect(body).toHaveLength(MAX_STAMP_BODY_LENGTH);
    expect(parseStampRequest(body)).toStrictEqual(good);
  });
});

describe('checkScanSession: may this staff member stamp this scan now?', () => {
  const scannedAt = new Date('2026-12-14T19:31:50.123Z');
  const guard: QrGuard = {
    memberId: MEMBER,
    scannedBy: STAFF,
    branchId: 'br1',
    scannedAt,
  };
  // Times computed from the scan time, not written by hand (M9 lesson 4).
  const after = (ms: number) => new Date(scannedAt.getTime() + ms);

  it('lives 15 minutes', () => {
    expect(SCAN_SESSION_SECONDS).toBe(900);
  });

  it('gives the member id from the guard', () => {
    expect(checkScanSession(guard, STAFF, 'br1', after(60_000))).toStrictEqual({
      ok: true,
      memberId: MEMBER,
    });
  });

  it('works up to exactly 15 minutes, not a millisecond later', () => {
    expect(checkScanSession(guard, STAFF, 'br1', after(900_000)).ok).toBe(true);
    expect(checkScanSession(guard, STAFF, 'br1', after(900_001))).toStrictEqual(
      { ok: false, problem: 'TOO_OLD' },
    );
  });

  it.each([
    ['no guard', null, STAFF, 'br1', 'NO_SCAN'],
    ['another staff member', guard, OTHER_STAFF, 'br1', 'OTHER_STAFF'],
    ['another branch', guard, STAFF, 'br2', 'OTHER_BRANCH'],
  ] as const)('refuses %s', (_name, g, staff, branch, problem) => {
    expect(checkScanSession(g, staff, branch, after(1000))).toStrictEqual({
      ok: false,
      problem,
    });
  });
});

describe('STAMP_REFUSAL_STATUS', () => {
  it('has the agreed HTTP status for each refusal', () => {
    expect(STAMP_REFUSAL_STATUS).toStrictEqual({
      SCAN_EXPIRED: 422,
      ALREADY_VISITED_TODAY: 409,
      CARD_FULL: 409,
      NOT_YOUR_BRANCH: 403,
    });
  });
});
