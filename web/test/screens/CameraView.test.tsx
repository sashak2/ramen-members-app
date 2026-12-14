// @vitest-environment jsdom
// The live camera (M9.3) with a fake camera: asks for the back camera,
// reads codes, turns the camera off when it closes or the app is hidden,
// and shows the 8c camera messages.
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CameraView } from '../../src/screens/CameraView';
import { fakeCamera, fakeVideoElement } from './camera-fakes';

let errors: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  fakeVideoElement();
  errors = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function setVisibility(state: 'visible' | 'hidden') {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
}

describe('CameraView', () => {
  it('asks for the back camera without sound, then reads a code', async () => {
    const camera = fakeCamera();
    const onRead = vi.fn();
    render(
      <CameraView
        onRead={onRead}
        media={camera.media}
        readVideo={camera.readVideo}
      />,
    );

    expect(screen.getByRole('status').textContent).toBe('Starting the camera…');
    expect(
      await screen.findByText('Point the camera at the member’s QR code'),
    ).toBeTruthy();
    expect(camera.media.getUserMedia).toHaveBeenCalledWith({
      video: { facingMode: 'environment' },
      audio: false,
    });

    camera.show('rq1.code-1');
    await vi.waitFor(() => expect(onRead).toHaveBeenCalledWith('rq1.code-1'));
    expect(onRead).toHaveBeenCalledTimes(1);
  });

  it('keeps looking: a second code is read too', async () => {
    const camera = fakeCamera();
    const onRead = vi.fn();
    render(
      <CameraView
        onRead={onRead}
        media={camera.media}
        readVideo={camera.readVideo}
      />,
    );
    camera.show('one');
    await vi.waitFor(() => expect(onRead).toHaveBeenCalledWith('one'));
    camera.show('two');
    await vi.waitFor(() => expect(onRead).toHaveBeenCalledWith('two'));
  });

  it('turns the camera off when it closes', async () => {
    const camera = fakeCamera();
    const view = render(
      <CameraView
        onRead={vi.fn()}
        media={camera.media}
        readVideo={camera.readVideo}
      />,
    );
    await screen.findByText('Point the camera at the member’s QR code');
    expect(camera.running()).toBe(1);
    view.unmount();
    expect(camera.running()).toBe(0);
  });

  it('a new onRead from the parent does NOT restart the camera (useEffectEvent)', async () => {
    const camera = fakeCamera();
    const first = vi.fn();
    const second = vi.fn();
    const view = render(
      <CameraView
        onRead={first}
        media={camera.media}
        readVideo={camera.readVideo}
      />,
    );
    await screen.findByText('Point the camera at the member’s QR code');
    view.rerender(
      <CameraView
        onRead={second}
        media={camera.media}
        readVideo={camera.readVideo}
      />,
    );
    camera.show('code');
    await vi.waitFor(() => expect(second).toHaveBeenCalledWith('code'));
    expect(first).not.toHaveBeenCalled();
    expect(camera.media.getUserMedia).toHaveBeenCalledTimes(1);
    expect(camera.running()).toBe(1);
  });

  it('stops while the app is hidden, starts again when shown', async () => {
    const camera = fakeCamera();
    render(
      <CameraView
        onRead={vi.fn()}
        media={camera.media}
        readVideo={camera.readVideo}
      />,
    );
    await screen.findByText('Point the camera at the member’s QR code');

    setVisibility('hidden');
    expect(camera.running()).toBe(0);

    setVisibility('visible');
    await vi.waitFor(() =>
      expect(camera.media.getUserMedia).toHaveBeenCalledTimes(2),
    );
    await vi.waitFor(() => expect(camera.running()).toBe(1));
  });

  it('camera refused: "Camera is off", Try again asks again', async () => {
    const camera = fakeCamera();
    camera.fail('NotAllowedError');
    render(
      <CameraView
        onRead={vi.fn()}
        media={camera.media}
        readVideo={camera.readVideo}
      />,
    );
    expect(await screen.findByText('Camera is off')).toBeTruthy();
    // Only the error's name in the console.
    expect(errors).toHaveBeenCalledWith('Camera error: NotAllowedError');

    camera.fail(null); // the staff member allowed it in the settings
    act(() => screen.getByRole('button', { name: 'Try again' }).click());
    expect(
      await screen.findByText('Point the camera at the member’s QR code'),
    ).toBeTruthy();
    expect(camera.media.getUserMedia).toHaveBeenCalledTimes(2);
    expect(camera.running()).toBe(1);
  });

  it.each<[string, string, boolean]>([
    ['NotFoundError', 'No camera found', false],
    ['NotReadableError', 'Camera is busy', true],
    ['AbortError', 'Camera didn’t start', true],
  ])('%s → "%s" (Try again: %s)', async (name, title, tryAgain) => {
    const camera = fakeCamera();
    camera.fail(name);
    render(
      <CameraView
        onRead={vi.fn()}
        media={camera.media}
        readVideo={camera.readVideo}
      />,
    );
    expect(await screen.findByText(title)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' }) !== null).toBe(
      tryAgain,
    );
  });

  it('no camera API at all (http:// page, old browser): "Camera not available"', () => {
    render(<CameraView onRead={vi.fn()} media={undefined} />);
    // jsdom has no navigator.mediaDevices, so the default is undefined too.
    expect(screen.getByText('Camera not available')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('closing while the browser still asks: the camera is let go at once', async () => {
    const camera = fakeCamera();
    let answer: (stream: MediaStream) => void = () => {};
    const track = { stop: vi.fn() };
    camera.media.getUserMedia.mockImplementationOnce(
      () => new Promise<MediaStream>((resolve) => (answer = resolve)),
    );
    const view = render(
      <CameraView
        onRead={vi.fn()}
        media={camera.media}
        readVideo={camera.readVideo}
      />,
    );
    view.unmount();
    await act(async () => {
      answer({ getTracks: () => [track] } as unknown as MediaStream);
    });
    expect(track.stop).toHaveBeenCalledTimes(1);
  });
});
