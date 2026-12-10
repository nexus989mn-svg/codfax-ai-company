type Props = { size?: number; compact?: boolean; className?: string };

export function BrandMark({ size = 42, compact = false, className = "" }: Props) {
  return (
    <div className={`brand-lockup ${className}`} aria-label="Codfax">
      <img src="/brand-mark.svg" width={size} height={size} alt="Símbolo Codfax" />
      {!compact && <span>Codfax</span>}
    </div>
  );
}