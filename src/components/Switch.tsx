import type { ReactNode } from "react";

export interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  ariaLabel?: string;
  label?: ReactNode;
  disabled?: boolean;
  testId?: string;
  size?: "sm" | "md";
  accent?: "ember" | "pine" | "signal";
  className?: string;
}

export function Switch({
  checked,
  onChange,
  ariaLabel,
  label,
  disabled = false,
  testId,
  size = "sm",
  accent = "ember",
  className = "",
}: SwitchProps) {
  const trackBg = checked
    ? accent === "pine"
      ? "bg-pine border-pine"
      : accent === "signal"
        ? "bg-signal border-signal"
        : "bg-ember border-ember"
    : "bg-ink border-steel";

  const trackSize = size === "md" ? "w-9 h-5" : "w-7 h-4";
  const thumbSize = size === "md" ? "w-3.5 h-3.5" : "w-2.5 h-2.5";
  const thumbTranslate =
    size === "md"
      ? checked
        ? "translate-x-4"
        : "translate-x-0.5"
      : checked
        ? "translate-x-3.5"
        : "translate-x-0.5";

  const button = (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      data-testid={testId}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex shrink-0 items-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember focus-visible:border-ember disabled:opacity-40 disabled:cursor-not-allowed ${trackSize} ${trackBg}`}
    >
      <span
        className={`inline-block rounded-full bg-frost transition-transform ${thumbSize} ${thumbTranslate}`}
      />
    </button>
  );

  if (!label) {
    return <span className={`inline-flex items-center ${className}`}>{button}</span>;
  }

  return (
    <span
      className={`inline-flex items-center gap-1.5 select-none ${disabled ? "opacity-50" : "cursor-pointer"} ${className}`}
      onClick={(e) => {
        if (disabled) return;
        if ((e.target as HTMLElement).closest('button[role="switch"]')) return;
        onChange(!checked);
      }}
    >
      {button}
      <span className="text-inherit">{label}</span>
    </span>
  );
}
