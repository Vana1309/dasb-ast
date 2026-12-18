import { createClient } from "@/lib/supabase/server";
import { account } from "@/lib/supabase/admin-access";
import { renderDocument, type ShipmentDocument } from "@/features/documents/render";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const failure = (message: string, status: number) => new Response(message, { status, headers });

export async function GET(request: Request, { params }: { params: Promise<{ kind: string; id: string }> }) {
  const { kind, id } = await params;
  if ((kind !== "sj" && kind !== "invoice") || !/^\d+$/.test(id) || !Number.isSafeInteger(+id) || +id < 1)
    return failure("Dokumen tidak valid.", 400);
  const db = await createClient();
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) return failure("Silakan masuk kembali.", 401);
  const access = await account(db, user);
  if (!("role" in access) || (kind === "invoice" && access.role === "driver"))
    return failure("Akses ditolak.", 403);
  const { data, error } = await db.rpc("shipment_document_with_numbers", { p_trip_id: +id, p_kind: kind });
  if (error) {
    console.error("[shipment_document]", error.code);
    return failure("Dokumen belum dapat dimuat. Periksa migrasi rute dan izin akses.", 500);
  }
  const doc: ShipmentDocument = data;
  if (!doc || !doc.lines?.length || Boolean(doc.invoice) !== (kind === "invoice"))
    return failure("Dokumen belum diterbitkan atau tidak tersedia.", 404);
  try {
    const file = await renderDocument(
      doc,
      kind === "invoice" ? process.env.ASTA_BRI_ACCOUNT_NUMBER : undefined,
    );
    const number = doc.invoice?.number ?? doc.sj;
    const name = number.replace(/[^a-zA-Z0-9_-]+/g, "-").slice(0, 96);
    const mode = new URL(request.url).searchParams.get("preview") === "1" ? "inline" : "attachment";
    return new Response(new Uint8Array(file), {
      headers: {
        ...headers,
        "Content-Type": "application/pdf",
        "Content-Disposition": mode + '; filename="' + name + '.pdf"',
      },
    });
  } catch (err) {
    console.error("[shipment_pdf]", err instanceof Error ? err.name : "error");
    return failure("PDF belum dapat dibuat. Periksa data dokumen.", 500);
  }
}
