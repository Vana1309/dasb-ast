export function PortalBrand({
  title = "ASTA SINERGY",
  subtitle,
  heading = false,
}: {
  title?: string;
  subtitle?: string;
  heading?: boolean;
}) {
  const Title = heading ? "h1" : "div";
  return (
    <div className="portal-brand">
      <svg aria-hidden="true" width="40" height="40" viewBox="0 0 40 40" fill="none">
        <rect width="40" height="40" rx="11" fill="currentColor" />
        <path d="M6 30 17 9h6L12 30H6Z" fill="#fff" />
        <path d="m24.2 11.5 10 18.5H28l-7-12.5 3.2-6Z" fill="#bfdbfe" />
        <path d="m17.5 24.5 8-3.5-4 6h-5.3l1.3-2.5Z" fill="#fff" />
      </svg>
      <div>
        <Title>{title}</Title>
        {subtitle && <span>{subtitle}</span>}
      </div>
    </div>
  );
}
