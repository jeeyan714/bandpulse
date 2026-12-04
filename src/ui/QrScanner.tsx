import { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { QrIcon } from './icons';

type ScannerState = 'starting' | 'scanning' | 'insecure' | 'unsupported' | 'denied' | 'failed';

interface Props {
  onResult: (payload: string) => void;
  onClose: () => void;
}

const STATUS_TEXT: Record<ScannerState, string> = {
  starting: 'Starting camera…',
  scanning: 'Point the camera at the host’s QR code.',
  insecure:
    'Live camera needs HTTPS or the installed app. Use “Take a photo of the code” below — that works over Wi-Fi or a hotspot too.',
  unsupported: 'This browser can’t use the live camera. Use the photo option below.',
  denied: 'Camera permission was blocked. Use the photo option below, or open the link with your phone camera.',
  failed: 'Camera unavailable. Use the photo option below.',
};

export function QrScanner({ onResult, onClose }: Props) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const resultRef = useRef(onResult);
  const [state, setState] = useState<ScannerState>('starting');
  const [photoError, setPhotoError] = useState('');

  useEffect(() => {
    resultRef.current = onResult;
  }, [onResult]);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let frame = 0;
    let stopped = false;
    let found = false;

    const stopCamera = () => {
      stream?.getTracks().forEach((track) => track.stop());
      stream = null;
      if (videoRef.current) videoRef.current.srcObject = null;
    };

    const tick = () => {
      if (stopped || found) return;
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (video && canvas && video.readyState === video.HAVE_ENOUGH_DATA) {
        const width = video.videoWidth;
        const height = video.videoHeight;
        if (width && height) {
          if (canvas.width !== width) canvas.width = width;
          if (canvas.height !== height) canvas.height = height;
          const context = canvas.getContext('2d', { willReadFrequently: true });
          if (context) {
            context.drawImage(video, 0, 0, width, height);
            const image = context.getImageData(0, 0, width, height);
            const code = jsQR(image.data, width, height, { inversionAttempts: 'dontInvert' });
            if (code?.data) {
              found = true;
              stopCamera();
              resultRef.current(code.data);
              return;
            }
          }
        }
      }
      frame = requestAnimationFrame(tick);
    };

    const start = async () => {
      if (!window.isSecureContext) {
        setState('insecure');
        return;
      }
      if (!navigator.mediaDevices?.getUserMedia) {
        setState('unsupported');
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
        if (stopped || !videoRef.current) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
        setState('scanning');
        frame = requestAnimationFrame(tick);
      } catch (error) {
        if (stopped) return;
        const name = (error as DOMException)?.name;
        setState(name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'failed');
      }
    };

    void start();
    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
      stopCamera();
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const decodeFile = (file: File) => {
    setPhotoError('');
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) {
        setPhotoError('Could not read that image. Try again.');
        return;
      }
      context.drawImage(image, 0, 0);
      const data = context.getImageData(0, 0, canvas.width, canvas.height);
      const code = jsQR(data.data, canvas.width, canvas.height, { inversionAttempts: 'attemptBoth' });
      if (code?.data) resultRef.current(code.data);
      else setPhotoError('No QR code found in that photo. Center the code and try again.');
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      setPhotoError('Could not open that image. Try again.');
    };
    image.src = url;
  };

  const showCamera = state === 'starting' || state === 'scanning';

  return (
    <div
      className="qr-scanner"
      role="dialog"
      aria-modal="true"
      aria-label="Join with a QR code"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="qr-scanner-panel">
        <div className={`qr-scanner-frame ${showCamera ? '' : 'idle'}`}>
          {showCamera && (
            <video ref={videoRef} className="qr-scanner-video" muted playsInline autoPlay />
          )}
          {!showCamera && (
            <div className="qr-scanner-idle">
              <QrIcon size={44} />
              <span>Camera off</span>
            </div>
          )}
          <span className="qr-scanner-reticle" aria-hidden />
        </div>

        <h2>Scan the host’s room</h2>
        <p className="qr-scanner-status">{STATUS_TEXT[state]}</p>
        {photoError && <p className="qr-scanner-error">{photoError}</p>}

        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          capture="environment"
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) decodeFile(file);
            event.target.value = '';
          }}
        />

        <div className="qr-scanner-actions">
          <button className="primary-button" onClick={() => fileRef.current?.click()}>
            Take a photo of the code
          </button>
          <button className="secondary-button" onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
      <canvas ref={canvasRef} className="qr-scanner-canvas" aria-hidden />
    </div>
  );
}
