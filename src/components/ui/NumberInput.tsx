import { useEffect, useState } from "react";

export interface NumberInputProps {
  value: number;
  onChange: (next: number) => void;
  min?: number;
  max?: number;
  step?: number;
  integer?: boolean;
  disabled?: boolean;
  ariaLabel?: string;
  testId?: string;
  className?: string;
  size?: "sm" | "md";
}

export function NumberInput({
  value,
  onChange,
  min,
  max,
  step = 1,
  integer = false,
  disabled = false,
  ariaLabel,
  testId,
  className = "",
  size = "md",
}: NumberInputProps) {
  const [draft, setDraft] = useState(() => String(value));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) {
      setDraft(String(value));
    }
  }, [value, focused]);

  const commit = (raw: string) => {
    const parsed = integer ? Number.parseInt(raw, 10) : Number.parseFloat(raw);
    if (!Number.isFinite(parsed)) {
      setDraft(String(value));
      return;
    }
    let clamped = parsed;
    if (min !== undefined) clamped = Math.max(min, clamped);
    if (max !== undefined) clamped = Math.min(max, clamped);
    if (integer) clamped = Math.round(clamped);
    setDraft(String(clamped));
    if (clamped !== value) {
      onChange(clamped);
    }
  };

  const heightCls = size === "sm" ? "h-7 text-[11px]" : "h-8 text-xs";

  return (
    <input
      type="number"
      aria-label={ariaLabel}
      data-testid={testId}
      min={min}
      max={max}
      step={step}
      disabled={disabled}
      value={draft}
      onFocus={() => setFocused(true)}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        setFocused(false);
        commit(draft);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.currentTarget.blur();
        } else if (e.key === "Escape") {
          setDraft(String(value));
          e.currentTarget.blur();
        }
      }}
      className={`${heightCls} px-2 rounded bg-ink border border-steel font-mono text-frost focus:outline-none focus:border-ember disabled:opacity-40 ${className}`.trim()}
    />
  );
}

