// Reading QR codes from the tablet's camera (M9.3). The parts here are plain
// functions, so tests can run them without a browser:
//   - readQr: finds and decodes a QR code in one camera picture (jsQR).
//   - scanSize: how big a picture to decode (smaller = faster).
//   - cameraProblem: turns the browser's camera errors into our own words.
// CameraView.tsx uses them with the real camera.
import jsQR from 'jsqr';

/** One camera picture as RGBA pixels (what canvas.getImageData gives). */
export interface Picture {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/**
 * The text of the QR code in the picture, or null if there is none.
 * jsQR is pure JavaScript: it reads the pixels it is given and makes no
 * network calls (checked before choosing it, M9.3).
 * `inversionAttempts: 'dontInvert'`: our codes are dark on light, so jsQR
 * doesn't also try light-on-dark, which halves the work per picture.
 */
export function readQr(picture: Picture): string | null {
  const found = jsQR(picture.data, picture.width, picture.height, {
    inversionAttempts: 'dontInvert',
  });
  // An empty result is "no code" too (a blank or damaged code).
  return found && found.data !== '' ? found.data : null;
}

/**
 * The longest side of the picture we decode. A tablet camera gives 1280 ×
 * 720 or more; at the counter the member's code fills a good part of the
 * picture, so 640 px is plenty and about 4 × faster than the full size.
 */
export const MAX_SCAN_SIZE = 640;

/** The video's size scaled down to at most MAX_SCAN_SIZE (never up). */
export function scanSize(
  videoWidth: number,
  videoHeight: number,
  max = MAX_SCAN_SIZE,
): { width: number; height: number } {
  // No picture yet (0 × 0): max / 0 is Infinity, Math.min keeps 1, so the
  // answer is 0 × 0 and the caller skips this picture.
  const scale = Math.min(1, max / Math.max(videoWidth, videoHeight));
  return {
    width: Math.round(videoWidth * scale),
    height: Math.round(videoHeight * scale),
  };
}

/** How often we look at a new picture (ms): 5 times a second. */
export const SCAN_EVERY_MS = 200;

/** Why the camera can't be used, in our own words (screen 8c). */
export type CameraProblem =
  | 'denied' // the person (or a setting) said no to the camera
  | 'noCamera' // this device has no camera
  | 'busy' // another app is using it
  | 'unavailable' // no camera API here (an old browser, or an http:// page)
  | 'failed'; // anything else

/**
 * The browser reports camera errors as DOMExceptions with a `name`
 * (https://w3c.github.io/mediacapture-main/#methods): we only read the name.
 */
export function cameraProblem(error: unknown): CameraProblem {
  const name =
    typeof error === 'object' && error !== null && 'name' in error
      ? String((error as { name: unknown }).name)
      : '';
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'denied';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'noCamera';
    case 'NotReadableError':
      return 'busy';
    default:
      return 'failed';
  }
}
