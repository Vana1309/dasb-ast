import { privateHeaders, problem, sessionFor } from "@/lib/supabase/api-access";
export const runtime = "nodejs";
export async function GET(_: Request, { params }: { params: Promise<{ id: string; kind: string }> }) {
  try {
    const { id, kind } = await params;
    if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(+id) || !["sj", "handover"].includes(kind))
      return problem(400, "Permintaan tidak valid.");
    const access = await sessionFor(["driver", "admin", "finance", "management"], "photo", 90);
    if (access instanceof Response) return access;
    const { db } = access;
    const { data: path, error } = await db.rpc("trip_photo_path", { p_trip_id: +id, p_kind: kind });
    if (error || !path) return problem(404, "Foto tidak tersedia.");
    const { data, error: signError } = await db.storage.from("shipment-proofs").createSignedUrl(path, 60);
    if (signError || !data) return problem(404, "Foto tidak tersedia.");
    // Fetch with the short-lived signature on the server so the URL never reaches exports or browser history.
    const url = new URL(data.signedUrl);
    if (url.origin !== new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).origin)
      return problem(403, "Akses ditolak.");
    const image = await fetch(url, {
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
    if (!image.ok || image.headers.get("content-type")?.split(";")[0] !== "image/jpeg")
      return problem(404, "Foto tidak tersedia.");
    return new Response(image.body, {
      headers: {
        ...privateHeaders,
        "Content-Type": "image/jpeg",
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "Content-Disposition": "inline; filename=lampiran.jpg",
      },
    });
  } catch {
    return problem(503, "Foto belum dapat dimuat. Coba kembali.");
  }
}
