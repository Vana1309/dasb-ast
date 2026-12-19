import { sessionFor, privateHeaders } from "@/lib/supabase/api-access";
import { isInvoicePdf } from "@/features/documents/invoice-file";
import type { ShipmentDocument } from "@/features/documents/render";
export const runtime = "nodejs";
export const maxDuration = 60;

function diagnosticCode(err: unknown) {
  const code = err && typeof err === "object" && "code" in err ? err.code : null;
  if (typeof code === "string" && /^[A-Z0-9_]{3,36}$/.test(code)) return code;
  return err instanceof Error && err.name === "TimeoutError" ? "TIMEOUT" : "UNKNOWN";
}

export async function GET(request: Request, { params }: { params: Promise<{ kind: string; id: string }> }) {
  const requestId = crypto.randomUUID();
  let stage = "session";
  let timer: ReturnType<typeof setTimeout> | undefined;
  function failure(status: number, code: string, cause?: unknown) {
    if (status >= 500) {
      console.error("[invoice]", { requestId, stage, status, code, cause: diagnosticCode(cause) });
    }
    return Response.json(
      { error: code, requestId },
      {
        status,
        headers: { ...privateHeaders, "X-Invoice-Request-Id": requestId },
      },
    );
  }
  try {
    const { kind, id } = await params;
    if (kind !== "invoice") return failure(404, "NOT_FOUND");
    if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(+id)) return failure(400, "INVALID_ID");
    const access = await sessionFor(["admin", "finance", "management"], "invoice", 30);
    if (access instanceof Response) return failure(access.status, "ACCESS_DENIED");
    stage = "data";
    const { data, error } = await access.db
      .rpc("shipment_document_with_numbers", { p_trip_id: +id, p_kind: kind })
      .abortSignal(AbortSignal.timeout(12000));
    if (error) return failure(503, "DATA_UNAVAILABLE", error);
    const doc: ShipmentDocument = data;
    if (!doc?.invoice || !Array.isArray(doc.lines) || !doc.lines.length) return failure(404, "NOT_FOUND");
    if (
      !doc.origin ||
      !doc.destination ||
      !doc.invoice.number ||
      !Number.isFinite(doc.invoice.total) ||
      doc.lines.length > 10000
    )
      return failure(422, "INVALID_DATA");
    stage = "module";
    const { renderDocument } = await import("@/features/documents/render");
    stage = "render";
    const file = await Promise.race([
      renderDocument(doc, process.env.ASTA_BRI_ACCOUNT_NUMBER),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new DOMException("Timeout", "TimeoutError")), 25000);
      }),
    ]);
    stage = "response";
    if (!isInvoicePdf(file)) return failure(503, "INVALID_PDF");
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
    if (diagnosticCode(err) === "TIMEOUT") return failure(504, "TIMEOUT", err);
    return failure(503, stage === "session" ? "SESSION_UNAVAILABLE" : "PDF_UNAVAILABLE", err);
  } finally {
    clearTimeout(timer);
  }
}
