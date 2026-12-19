export const notifRequired = "Notif Number wajib diisi.";
export const notifInvalid = "Notif Number harus satu baris dan maksimal 100 karakter.";

export function readNotifNumber(form: FormData): string {
  const value = form.get("notif_no");
  if (typeof value !== "string" || !value.trim()) throw new Error(notifRequired);
  const number = value.trim();
  if (number.length > 100 || /\p{Cc}/u.test(number)) throw new Error(notifInvalid);
  return number;
}

export type IssuedInvoice = { invoice_id: number; notif_no: string };
