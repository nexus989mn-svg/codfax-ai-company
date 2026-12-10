type Props = { size?: number; compact?: boolean; className?: string };

export function BrandMark({ size = 42, compact = false, className = "" }: Props) {
  return (
    <div className={`brand-lockup ${className}`} aria-label="Codfax">
      <svg width={size} height={size} viewBox="0 0 512 512" role="img" aria-label="Símbolo Codfax">
        <defs><linearGradient id="codfaxBlue" x1="0" y1="0" x2="1" y2="1"><stop stopColor="#253dff"/><stop offset=".58" stopColor="#07158e"/><stop offset="1" stopColor="#020617"/></linearGradient></defs>
        <rect width="512" height="512" rx="112" fill="url(#codfaxBlue)"/>
        <g fill="none" stroke="#fff" strokeLinecap="round" strokeLinejoin="round">
          <path strokeWidth="49" d="M351 139a171 171 0 1 0 0 234"/>
          <path strokeWidth="45" d="M329 202a91 91 0 1 0 0 108"/>
          <path strokeWidth="43" d="M286 226a43 43 0 1 0 0 60"/>
        </g>
      </svg>
      {!compact && <span>Codfax</span>}
    </div>
  );
}