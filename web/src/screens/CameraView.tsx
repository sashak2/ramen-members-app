// The live camera on the scan screen (M9.3). It asks the browser for the
// back camera, shows it in a <video>, and 5 times a second looks for a QR
// code in the picture. When it finds one it calls onRead(text) and keeps
// going; the scan screen decides what to do (it hides the camera while the
// code is checked, which stops it).
//
// Privacy: the pictures never leave the tablet. Only the TEXT of a QR code
// is sent, by the scan screen, to our API. Nothing is recorded or saved.
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import {
  cameraProblem,
  readQr,
  SCAN_EVERY_MS,
  scanSize,
  type CameraProblem,
} from '../staff/qr-reader';
import { CAMERA_MESSAGES } from '../staff/scan-texts';
import { StaffMessage } from './StaffFrame';

/** Reads the QR code (if any) from the video's current picture. */
export type ReadVideo = (video: HTMLVideoElement) => string | null;

interface Props {
  onRead: (text: string) => void;
  /** The browser's camera API; tests pass a fake. */
  media?: Pick<MediaDevices, 'getUserMedia'> | undefined;
  /** How a picture is read; tests pass a fake (jsdom has no canvas). */
  readVideo?: ReadVideo;
}

type CameraState =
  | { status: 'starting' }
  | { status: 'on' }
  | { status: 'off'; problem: CameraProblem };

export function CameraView({
  onRead,
  // `navigator.mediaDevices` is undefined on an http:// page (not localhost)
  // and in old browsers: the camera API only exists on secure pages.
  media = navigator.mediaDevices,
  readVideo = readVideoWithCanvas,
}: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<CameraState>({ status: 'starting' });
  const [visible, setVisible] = useState(
    () => document.visibilityState === 'visible',
  );
  const [attempt, setAttempt] = useState(0);

  // useEffectEvent (React 19.2+): a function the effect below can call that
  // always sees the LATEST onRead, without being in the effect's dependency
  // list. Without it, every new onRead from the parent would restart the
  // camera (stop + ask again), and the picture would flicker.
  const found = useEffectEvent((text: string) => onRead(text));

  // The tablet went to sleep or the app was hidden: stop the camera (the
  // light goes off), start it again when the app is shown.
  useEffect(() => {
    const onChange = () => setVisible(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', onChange);
    return () => document.removeEventListener('visibilitychange', onChange);
  }, []);

  useEffect(() => {
    if (!visible) return;
    if (!media?.getUserMedia) {
      setState({ status: 'off', problem: 'unavailable' });
      return;
    }
    let stopped = false;
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;

    function look() {
      const video = videoRef.current;
      // readyState 2+ = the video has a picture to read.
      if (video && video.readyState >= 2) {
        const text = readVideo(video);
        if (text) found(text);
      }
      if (!stopped) timer = setTimeout(look, SCAN_EVERY_MS);
    }

    setState({ status: 'starting' });
    media
      .getUserMedia({
        // "environment" = the back camera; a laptop just uses its only one.
        video: { facingMode: 'environment' },
        audio: false,
      })
      .then(async (s) => {
        stream = s;
        if (stopped) {
          // The screen closed while the browser was asking: let it go.
          s.getTracks().forEach((track) => track.stop());
          return;
        }
        const video = videoRef.current;
        if (video) {
          video.srcObject = s;
          await video.play();
        }
        setState({ status: 'on' });
        look();
      })
      .catch((error: unknown) => {
        if (stopped) return;
        // The error's NAME only (e.g. NotAllowedError): no personal data.
        console.error(
          `Camera error: ${error instanceof Error ? error.name : 'unknown'}`,
        );
        setState({ status: 'off', problem: cameraProblem(error) });
      });

    // Cleanup: runs when the camera view closes, the app is hidden, or Try
    // again starts it fresh. Stopping every track turns the camera off.
    return () => {
      stopped = true;
      clearTimeout(timer);
      stream?.getTracks().forEach((track) => track.stop());
      const video = videoRef.current;
      if (video) video.srcObject = null;
    };
  }, [visible, media, readVideo, attempt]);

  const off = state.status === 'off';
  return (
    <div className={off ? 'camera off-state' : 'camera live'}>
      {/* The video is ALWAYS on the page (hidden when off), so Try again
          has somewhere to show the camera. muted + playsInline: iPhone /
          iPad Safari only plays a video inline (not full screen) without a
          tap when it has no sound. */}
      <video ref={videoRef} muted playsInline hidden={off} aria-hidden="true" />
      {off ? (
        <>
          <StaffMessage message={CAMERA_MESSAGES[state.problem]} tone="warn" />
          {state.problem !== 'noCamera' && state.problem !== 'unavailable' && (
            <button
              type="button"
              className="primary wide"
              onClick={() => setAttempt((n) => n + 1)}
            >
              Try again
            </button>
          )}
        </>
      ) : (
        <>
          <div className="camera-frame" aria-hidden="true">
            <span />
            <span />
            <span />
            <span />
          </div>
          <span className="camera-note" role="status">
            {state.status === 'starting'
              ? 'Starting the camera…'
              : 'Point the camera at the member’s QR code'}
          </span>
        </>
      )}
    </div>
  );
}

// One canvas, reused for every picture (made the first time it's needed).
let canvas: HTMLCanvasElement | null = null;

/** The real ReadVideo: draws the picture small on a canvas, then jsQR. */
function readVideoWithCanvas(video: HTMLVideoElement): string | null {
  const { width, height } = scanSize(video.videoWidth, video.videoHeight);
  if (width === 0 || height === 0) return null;
  canvas ??= document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  // willReadFrequently: tells the browser we read pixels back often, so it
  // keeps the canvas in normal memory (faster getImageData).
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return null;
  context.drawImage(video, 0, 0, width, height);
  return readQr(context.getImageData(0, 0, width, height));
}
