// A fake camera for CameraView / ScanScreen tests (jsdom has none).
// show(text) puts a QR code "in front of the camera": the next picture the
// view reads contains it, once.
import { vi } from 'vitest';
import type { ReadVideo } from '../../src/screens/CameraView';

export function fakeCamera() {
  const tracks: { stop: ReturnType<typeof vi.fn> }[] = [];
  let failWith: Error | null = null;
  let next: string | null = null;

  const media = {
    // The type says it takes the constraints, so tests can check them.
    getUserMedia: vi.fn<(c: MediaStreamConstraints) => Promise<MediaStream>>(
      async () => {
        if (failWith) throw failWith;
        const track = { stop: vi.fn() };
        tracks.push(track);
        return { getTracks: () => [track] } as unknown as MediaStream;
      },
    ),
  };
  const readVideo: ReadVideo = () => {
    const text = next;
    next = null;
    return text;
  };
  return {
    media,
    readVideo,
    tracks,
    show: (text: string) => {
      next = text;
    },
    /** The next getUserMedia fails with this browser error name. */
    fail: (name: string | null) => {
      failWith = name ? Object.assign(new Error(name), { name }) : null;
    },
    /** Tracks that are still running (camera light on). */
    running: () => tracks.filter((t) => t.stop.mock.calls.length === 0).length,
  };
}

/**
 * jsdom's <video> can't play and never has a picture: pretend it plays and
 * always has one (readyState 4 = HAVE_ENOUGH_DATA).
 */
export function fakeVideoElement() {
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(4);
}
