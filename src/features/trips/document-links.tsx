import { Download, Printer } from "lucide-react";

export function DocumentLinks({
  id,
  sjStatus,
  invoiceStatus,
  preview = false,
}: {
  id: number;
  sjStatus?: string;
  invoiceStatus?: string;
  preview?: boolean;
}) {
  const sj = sjStatus === "issued" || sjStatus === "delivered";
  const invoice = !!invoiceStatus && invoiceStatus !== "cancelled";
  if (!sj && !invoice) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {(["sj", "invoice"] as const).map((kind) => {
        if (kind === "sj" ? !sj : !invoice) return null;
        const href = "/api/documents/" + kind + "/" + id;
        const label = kind === "sj" ? "SJ" : "invoice";
        return (
          <div key={kind} className="flex flex-wrap items-center gap-2">
            <a
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-800 hover:bg-blue-100"
              href={href}
              download
            >
              <Download size={14} />
              Unduh PDF {label}
            </a>
            {preview && (
              <a
                className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold"
                href={href + "?preview=1"}
                target="_blank"
                rel="noopener noreferrer"
              >
                <Printer size={14} />
                Pratinjau {label}
              </a>
            )}
          </div>
        );
      })}
    </div>
  );
}
