import { Download, Printer } from "lucide-react";
export function DocumentLinks({
  id,
  invoiceStatus,
  preview = false,
}: {
  id: number;
  invoiceStatus?: string;
  preview?: boolean;
}) {
  if (!invoiceStatus || invoiceStatus === "cancelled") return null;
  const href = "/api/documents/invoice/" + id;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <a
        className="inline-flex items-center gap-1.5 rounded-lg bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-800 hover:bg-blue-100"
        href={href}
        download
      >
        <Download size={14} />
        Unduh PDF invoice
      </a>
      {preview && (
        <a
          className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold"
          href={href + "?preview=1"}
          target="_blank"
          rel="noopener noreferrer"
        >
          <Printer size={14} />
          Pratinjau invoice
        </a>
      )}
    </div>
  );
}
