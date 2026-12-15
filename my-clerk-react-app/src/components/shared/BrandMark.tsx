export function BrandMark() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 20 20"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      {/* Flat passbook ledger outline */}
      <rect
        x="2.5"
        y="3.5"
        width="15"
        height="13"
        rx="2"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      {/* Ledger center fold */}
      <path
        d="M10 3.5V16.5"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeOpacity="0.45"
      />
      {/* Ruled ink lines */}
      <path
        d="M5 7.5H8M5 10.5H8"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
      {/* Single cobalt bookmark accent */}
      <path
        d="M13.5 3.5V10.5L15 9.2L16.5 10.5V3.5"
        fill="var(--accent)"
      />
    </svg>
  );
}
