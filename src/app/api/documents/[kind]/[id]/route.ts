import { sessionFor, problem, privateHeaders } from "@/lib/supabase/api-access";
import { isInvoicePdf } from "@/features/documents/invoice-file";
import type { ShipmentDocument } from "@/features/documents/render";
export const runtime = "nodejs";
export const maxDuration = 60;
export async function GET(request: Request, { params }: { params: Promise<{ kind: string; id: string }> }) {
  let stage = "session";
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const { kind, id } = await params;
    if (kind !== "invoice") return problem(404, "Dokumen tidak tersedia.");
    if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(+id)) return problem(400, "Nomor tidak valid.");
    const access = await sessionFor(["admin", "finance", "management"], "invoice", 30);
    if (access instanceof Response) return access;
    stage = "data";
    const { data, error } = await access.db
      .rpc("shipment_document_with_numbers", { p_trip_id: +id, p_kind: kind })
      .abortSignal(AbortSignal.timeout(12000));
    if (error) {
      console.error("[invoice]", stage, error.code);
      return problem(503, "Data invoice belum dapat dimuat.");
    }
    const doc: ShipmentDocument = data;
    if (!doc?.invoice || !Array.isArray(doc.lines) || !doc.lines.length)
      return problem(404, "Invoice belum diterbitkan atau tidak tersedia.");
    if (
      !doc.origin ||
      !doc.destination ||
      !doc.invoice.number ||
      !Number.isFinite(doc.invoice.total) ||
      doc.lines.length > 10000
    )
      return problem(422, "Periksa kelengkapan data invoice.");
    stage = "module";
    const { renderDocument } = await import("@/features/documents/render");
    stage = "render";
    const file = await Promise.race([
      renderDocument(doc, process.env.ASTA_BRI_ACCOUNT_NUMBER),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Timeout")), 25000);
      }),
    ]);
    if (!isInvoicePdf(file)) {
      console.error("[invoice] invalid PDF output");
      return problem(503, "PDF belum lengkap. Silakan coba kembali.");
    }
    const name = doc.invoice.number.replace(/[^a-zA-Z0-9_-]+/g, "-").slice(0, 96);
    const mode = new URL(request.url).searchParams.get("preview") === "1" ? "inline" : "attachment";
    return new Response(new Uint8Array(file), {
      headers: {
        ...privateHeaders,
        "Content-Type": "application/pdf",
        "Content-Length": String(file.byteLength),
        "Content-Disposition": mode + '; filename="' + name + '.pdf"',
      },
    });
  } catch (err) {
    console.error("[invoice]", stage, err instanceof Error ? err.name : "error");
    return problem(503, "PDF belum dapat dibuat. Silakan coba kembali atau hubungi admin.");
  } finally {
    clearTimeout(timer);
  }
}
