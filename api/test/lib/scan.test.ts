import { describe, expect, it } from 'vitest';
import type { QrRefusal } from '../../src/lib/qr-token';
import {
  MAX_SCAN_BODY_LENGTH,
  parseScanRequest,
  refusalForQr,
  SCAN_REFUSAL_STATUS,
  type ScanRefusal,
} from '../../src/lib/scan';

const TOKEN = 'rq1.01JEXAMPLE0000000000000000.1797200000.AAAAAAAAAAAAAAAA.sig';

describe('parseScanRequest: the body the tablet sends', () => {
  it('reads the token and the branch', () => {
    expect(
      parseScanRequest(JSON.stringify({ token: TOKEN, branchId: 'br1' })),
    ).toStrictEqual({ token: TOKEN, branchId: 'br1' });
  });

  it('decodes a base64 body (API Gateway sends some bodies that way)', () => {
    const body = Buffer.from(
      JSON.stringify({ token: TOKEN, branchId: 'br2' }),
    ).toString('base64');
    expect(parseScanRequest(body, true)).toStrictEqual({
      token: TOKEN,
      branchId: 'br2',
    });
    // The same text NOT marked as base64 isn't JSON.
    expect(parseScanRequest(body, false)).toBeNull();
  });

  it('accepts any scanned text as the token (verifyQrToken judges it)', () => {
    // A QR code from a menu or a website is still a scan: "Not a member card".
    for (const token of ['', 'https://example.com/menu', 'x'.repeat(500)]) {
      expect(
        parseScanRequest(JSON.stringify({ token, branchId: 'br1' })),
      ).toStrictEqual({ token, branchId: 'br1' });
    }
  });

  it('ignores extra fields', () => {
    expect(
      parseScanRequest(
        JSON.stringify({ token: TOKEN, branchId: 'br1', other: 1 }),
      ),
    ).toStrictEqual({ token: TOKEN, branchId: 'br1' });
  });

  it.each<[string, string | undefined]>([
    ['no body', undefined],
    ['empty body', ''],
    ['not JSON', 'token=abc'],
    ['JSON null', 'null'],
    ['a JSON list', JSON.stringify([TOKEN, 'br1'])],
    ['a JSON text', JSON.stringify(TOKEN)],
    ['no token', JSON.stringify({ branchId: 'br1' })],
    ['token is a number', JSON.stringify({ token: 5, branchId: 'br1' })],
    ['no branch', JSON.stringify({ token: TOKEN })],
    ['branch is a number', JSON.stringify({ token: TOKEN, branchId: 1 })],
    ['empty branch', JSON.stringify({ token: TOKEN, branchId: '' })],
    ['branch with #', JSON.stringify({ token: TOKEN, branchId: 'br1#X' })],
    ['branch in capitals', JSON.stringify({ token: TOKEN, branchId: 'BR1' })],
    [
      'branch too long (21)',
      JSON.stringify({ token: TOKEN, branchId: 'b'.repeat(21) }),
    ],
  ])('refuses %s', (_name, body) => {
    expect(parseScanRequest(body)).toBeNull();
  });

  it('accepts a branch of 20 characters, the longest allowed', () => {
    const branchId = 'b'.repeat(20);
    expect(
      parseScanRequest(JSON.stringify({ token: TOKEN, branchId })),
    ).toStrictEqual({ token: TOKEN, branchId });
  });

  it(`refuses a body longer than ${MAX_SCAN_BODY_LENGTH} characters`, () => {
    // Padding with spaces keeps it valid JSON, so only the length decides.
    const json = JSON.stringify({ token: TOKEN, branchId: 'br1' });
    const exact = json + ' '.repeat(MAX_SCAN_BODY_LENGTH - json.length);
    expect(exact).toHaveLength(MAX_SCAN_BODY_LENGTH);
    expect(parseScanRequest(exact)).not.toBeNull();
    expect(parseScanRequest(exact + ' ')).toBeNull();
  });
});

describe('scan refusals → what the tablet shows (screen 8c)', () => {
  it.each<[QrRefusal, ScanRefusal]>([
    ['MALFORMED', 'NOT_A_MEMBER_CARD'],
    ['BAD_SIGNATURE', 'NOT_A_MEMBER_CARD'],
    ['EXPIRED', 'QR_EXPIRED'],
  ])('a QR code that is %s → %s', (reason, refusal) => {
    expect(refusalForQr(reason)).toBe(refusal);
  });

  it('gives each refusal its HTTP status', () => {
    expect(SCAN_REFUSAL_STATUS).toStrictEqual({
      NOT_A_MEMBER_CARD: 422,
      QR_EXPIRED: 422,
      QR_ALREADY_USED: 409,
      NOT_YOUR_BRANCH: 403,
    });
  });
});
