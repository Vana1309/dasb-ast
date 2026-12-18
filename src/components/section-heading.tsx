export function SectionHeading({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
      <div>
        <h1 className="text-[22px] font-bold tracking-tight sm:text-2xl">{title}</h1>
        <p className="muted mt-1 text-[13px] leading-5">{description}</p>
      </div>
      {action}
    </div>
  );
}
