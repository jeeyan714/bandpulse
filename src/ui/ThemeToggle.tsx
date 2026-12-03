import type { ThemeMode } from '../core/types';
import { MoonIcon, SunIcon } from './icons';

export function ThemeToggle({
  theme,
  onToggle,
  className = '',
}: {
  theme: ThemeMode;
  onToggle: () => void;
  className?: string;
}) {
  const next = theme === 'dark' ? 'light' : 'dark';
  return (
    <button
      type="button"
      className={`icon-button ${className}`}
      onClick={onToggle}
      aria-label={`Switch to ${next} mode`}
      title={`Switch to ${next} mode`}
    >
      {theme === 'dark' ? <SunIcon size={19} /> : <MoonIcon size={19} />}
    </button>
  );
}
