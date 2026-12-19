// Check the PDF envelope on both sides of the HTTP boundary. A login page,
// a JSON error or a truncated response must never become an invoice download.
export function isInvoicePdf(bytes: Uint8Array) {
  const decoder = new TextDecoder();
  return (
    decoder.decode(bytes.subarray(0, 5)) === "%PDF-" &&
    decoder.decode(bytes.subarray(-32)).trimEnd().endsWith("%%EOF")
  );
}

export async function readInvoiceDownload(response: Response, tripId: number) {
  const type = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (response.status !== 200 || response.redirected || type !== "application/pdf") return null;

  const data = await response.arrayBuffer();
  if (!isInvoicePdf(new Uint8Array(data))) return null;
  const disposition = response.headers.get("content-disposition") ?? "";
  const name = /\bfilename="([A-Za-z0-9_-]{1,96}\.pdf)"/i.exec(disposition)?.[1];
  return {
    filename: name ?? `Invoice-${tripId}.pdf`,
    blob: new Blob([data], { type: "application/pdf" }),
  };
}
