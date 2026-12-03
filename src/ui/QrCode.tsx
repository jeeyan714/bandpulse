import { useEffect, useState } from 'react';
import { toDataURL } from 'qrcode';

interface Props {
  value: string;
  size?: number;
  label?: string;
  className?: string;
}

export function QrCode({ value, size = 240, label, className }: Props) {
  const [src, setSrc] = useState('');
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    toDataURL(value, {
      errorCorrectionLevel: 'M',
      margin: 1,
      width: size * 2,
      color: { dark: '#05070c', light: '#ffffff' },
    })
      .then((dataUrl) => {
        if (!cancelled) setSrc(dataUrl);
      })
      .catch(() => {
        if (!cancelled) {
          setSrc('');
          setFailed(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [value, size]);

  if (failed) {
    return <p className="qr-fallback">{label ?? 'QR unavailable — use the join link instead.'}</p>;
  }
  if (!src) {
    return <div className="qr-placeholder" style={{ width: size, height: size }} aria-hidden />;
  }
  return (
    <img
      className={`qr-image ${className ?? ''}`.trim()}
      src={src}
      width={size}
      height={size}
      alt={label ?? `QR code for ${value}`}
    />
  );
}
