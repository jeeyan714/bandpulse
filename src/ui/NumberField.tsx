import { useEffect, useState, type InputHTMLAttributes } from 'react';

interface Props extends Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type'> {
  value: number | null;
  min?: number;
  max?: number;
  step?: number;
  allowEmpty?: boolean;
  onCommit: (value: number | null) => void;
}

/**
 * Number input that only commits on blur/Enter so typing "140" does not
 * fire 1, 14, 140 edits at the host. Clamps to the provided range.
 */
export function NumberField({ value, min, max, step = 1, allowEmpty = false, onCommit, ...rest }: Props) {
  const [draft, setDraft] = useState(value === null ? '' : String(value));

  useEffect(() => {
    setDraft(value === null ? '' : String(value));
  }, [value]);

  const commit = () => {
    const trimmed = draft.trim();
    if (trimmed === '') {
      if (allowEmpty) {
        onCommit(null);
        setDraft('');
      } else if (value !== null) {
        setDraft(String(value));
      }
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) {
      setDraft(value === null ? '' : String(value));
      return;
    }
    let next = parsed;
    if (min !== undefined) next = Math.max(min, next);
    if (max !== undefined) next = Math.min(max, next);
    onCommit(next);
    setDraft(String(next));
  };

  return (
    <input
      {...rest}
      type="number"
      inputMode="decimal"
      value={draft}
      min={min}
      max={max}
      step={step}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.currentTarget.blur();
        }
      }}
    />
  );
}
