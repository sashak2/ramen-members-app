// Draws a text as a QR code (an SVG picture), with the `uqr` library.
// uqr only does the maths: it turns the text into a grid of dark and light
// squares. We draw the grid ourselves, so nothing is loaded from elsewhere.
import { useMemo } from 'react';
import { encode } from 'uqr';

/** Light squares around the code: QR readers need 4 for a clean edge. */
const QUIET_ZONE = 4;

interface Props {
  text: string;
  /** What a screen reader says for the picture. */
  label: string;
}

export function QrCode({ text, label }: Props) {
  // useMemo: work the squares out again only when `text` changes, not on
  // every render (e.g. when another part of the screen updates).
  const { size, path } = useMemo(() => {
    // Error correction "M": the code still reads with ~15% of it unclear
    // (glare on the screen, a scratch). Our 102-character token becomes a
    // version 6 code, 41 × 41 squares.
    const { size, data } = encode(text, { ecc: 'M', border: 0 });
    // One <path> for all dark squares ("move to x y, draw a 1 × 1 box")
    // instead of ~800 separate <rect> elements.
    let d = '';
    data.forEach((row, y) => {
      row.forEach((dark, x) => {
        if (dark) d += `M${x + QUIET_ZONE} ${y + QUIET_ZONE}h1v1h-1z`;
      });
    });
    return { size: size + 2 * QUIET_ZONE, path: d };
  }, [text]);

  return (
    <svg
      className="qr-code"
      role="img"
      aria-label={label}
      viewBox={`0 0 ${size} ${size}`}
      // Sharp square edges (no blur between squares) when scaled.
      shapeRendering="crispEdges"
    >
      <rect width={size} height={size} fill="#ffffff" />
      <path d={path} fill="#1a1a1a" />
    </svg>
  );
}
