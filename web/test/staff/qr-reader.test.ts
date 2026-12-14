// readQr, scanSize and cameraProblem (M9.3). readQr runs the REAL jsQR on a
// picture of a real QR code drawn with uqr (the same library the member's
// phone uses), so the test proves the tablet can read what the phone shows.
import { encode } from 'uqr';
import { describe, expect, it } from 'vitest';
import {
  cameraProblem,
  MAX_SCAN_SIZE,
  readQr,
  scanSize,
  type CameraProblem,
  type Picture,
} from '../../src/staff/qr-reader';

// A real-length member code (102 characters, like GET /me/qr gives).
const TOKEN =
  'rq1.01JF0000000000000000000001.1797276750.AbCd_EfGh-IjKlMn.' +
  'Zm9vYmFyYmF6cXV4cXV1eHF1dXhxdXV4cXV1eHF1dXg';

/**
 * Draws `text` as a QR code into an RGBA picture: `px` pixels per square,
 * 4 white squares of border (the "quiet zone"). `dark`/`light` = colours.
 */
function qrPicture(text: string, px = 4, dark = 0, light = 255): Picture {
  const { data: squares } = encode(text, { ecc: 'M', border: 4 });
  const size = squares.length * px;
  const data = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const on = squares[Math.floor(y / px)][Math.floor(x / px)];
      const i = (y * size + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = on ? dark : light;
      data[i + 3] = 255;
    }
  }
  return { data, width: size, height: size };
}

describe('readQr: decodes the member code from a picture', () => {
  it('reads a real-length member code', () => {
    expect(TOKEN).toHaveLength(102);
    expect(readQr(qrPicture(TOKEN))).toBe(TOKEN);
  });

  it('reads any text (the server decides if it is ours)', () => {
    expect(readQr(qrPicture('https://example.com/menu'))).toBe(
      'https://example.com/menu',
    );
  });

  it('reads a small code too (3 pixels per square)', () => {
    expect(readQr(qrPicture(TOKEN, 3))).toBe(TOKEN);
  });

  it('answers null for a picture with no code', () => {
    const blank = new Uint8ClampedArray(200 * 200 * 4).fill(255);
    expect(readQr({ data: blank, width: 200, height: 200 })).toBeNull();
  });

  it('skips light-on-dark codes (ours are dark on light: half the work)', () => {
    expect(readQr(qrPicture(TOKEN, 4, 255, 0))).toBeNull();
  });
});

describe('scanSize: decode at most 640 px on the long side', () => {
  it.each<[number, number, number, number]>([
    [1280, 720, 640, 360], // a tablet's HD camera: half size
    [1920, 1080, 640, 360],
    [720, 1280, 360, 640], // portrait
    [640, 480, 640, 480], // already small: unchanged
    [320, 240, 320, 240], // never made bigger
    [0, 0, 0, 0], // no picture yet
  ])('%i × %i → %i × %i', (w, h, width, height) => {
    expect(scanSize(w, h)).toStrictEqual({ width, height });
  });

  it('uses MAX_SCAN_SIZE', () => {
    expect(MAX_SCAN_SIZE).toBe(640);
    expect(scanSize(1000, 500, 100)).toStrictEqual({ width: 100, height: 50 });
  });
});

describe('cameraProblem: the browser’s error names → our words', () => {
  it.each<[string, CameraProblem]>([
    ['NotAllowedError', 'denied'],
    ['SecurityError', 'denied'],
    ['NotFoundError', 'noCamera'],
    ['OverconstrainedError', 'noCamera'],
    ['NotReadableError', 'busy'],
    ['AbortError', 'failed'],
    ['TypeError', 'failed'],
  ])('%s → %s', (name, problem) => {
    expect(cameraProblem(Object.assign(new Error('x'), { name }))).toBe(
      problem,
    );
    // Also a plain object with a name (some browsers' DOMException).
    expect(cameraProblem({ name })).toBe(problem);
  });

  it.each([null, undefined, 'NotAllowedError', 42])(
    'anything without a name (%s) → failed',
    (value) => {
      expect(cameraProblem(value)).toBe('failed');
    },
  );
});
