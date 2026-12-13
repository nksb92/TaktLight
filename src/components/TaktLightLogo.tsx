interface TaktLightLogoProps {
  className?: string;
}

export function TaktLightLogo({ className = "w-6 h-6" }: TaktLightLogoProps) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      data-testid="taktlight-logo-mark"
      className={className}
    >
      <rect
        x="2"
        y="2"
        width="60"
        height="60"
        rx="14"
        fill="#0A0F18"
        stroke="#4A5A6A"
        strokeOpacity="0.7"
        strokeWidth="1.5"
      />
      <rect x="13" y="14" width="38" height="10" rx="5" fill="#FF5500" />
      <rect x="27" y="28" width="10" height="23" rx="5" fill="#FF5500" />
      <rect x="41" y="41" width="10" height="10" rx="5" fill="#FF6E1A" />
    </svg>
  );
}
