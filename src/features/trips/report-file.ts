import { strToU8, zipSync } from "fflate";

export const monthValid = (month: string) => /^[1-9]\d{3}-(0[1-9]|1[012])$/.test(month);
function dayValid(day: string) {
  const d = new Date(day + "T00:00:00Z");
  return (
    /^[1-9]\d{3}-\d{2}-\d{2}$/.test(day) &&
    Number.isFinite(d.getTime()) &&
    d.toISOString().slice(0, 10) === day
  );
}
export function reportFilter(params: URLSearchParams) {
  const month = params.get("month") ?? "";
  let from = params.get("from") ?? "",
    until = params.get("until") ?? "";
  if (month) {
    if (!monthValid(month) || from || until) return null;
    const [y, m] = month.split("-").map(Number);
    from = month + "-01";
    until = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  }
  const customer = params.get("customer") ?? "";
  if (
    !dayValid(from) ||
    !dayValid(until) ||
    from > until ||
    (customer && (!/^[1-9]\d*$/.test(customer) || !Number.isSafeInteger(+customer)))
  )
    return null;
  return { from, until, customer };
}
export type ReportFilter = NonNullable<ReturnType<typeof reportFilter>>;
export type Cell = string | number;
export const columns = [
  "No. Trip",
  "Tanggal Trip",
  "No. SJ",
  "Tanggal DN",
  "Delivery Number",
  "Cost Allocation Number",
  "Customer Asal",
  "Kota Asal",
  "Customer Tujuan",
  "Kota Tujuan",
  "Driver",
  "Nama Penerima",
  "Status Trip",
  "Status SJ",
  "Foto SJ",
  "Bukti Serah Terima",
  "No. Invoice",
  "Tanggal Invoice",
  "Status Invoice",
  "Ongkir (Rp)",
  "Tagihan (Rp)",
];
export function csvFile(rows: Cell[][]) {
  return (
    "\uFEFF" +
    [columns, ...rows]
      .map((row) =>
        row
          .map((v) => {
            if (typeof v === "number") return String(v).replace(".", ",");
            const text = v.replace(/[\r\n\t]+/g, " ");
            return '"' + (/^\s*[=+@-]/u.test(text) ? "'" : "") + text.replaceAll('"', '""') + '"';
          })
          .join(";"),
      )
      .join("\r\n")
  );
}
// Inline string cells are always text, even when customer-provided identifiers start with '='.
const xml = (value: string) =>
  value
    .replace(/[\p{Cc}\uFFFE\uFFFF]/gu, " ")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
export function excelFile(rows: Cell[][]) {
  const totals = columns.map((_, i) =>
    i < 19 ? "" : rows.reduce((sum, r) => sum + Math.round(Number(r[i]) * 100), 0) / 100,
  ) as Cell[];
  totals[0] = "Total · " + rows.length + " trip";
  const body = [columns, ...rows, totals]
    .map((row, i) => {
      const header = i === 0 || i === rows.length + 1;
      const cells = row
        .map((value, j) => {
          const n = typeof value === "number";
          const ref = String.fromCharCode(65 + j) + (i + 1);
          return (
            '<c r="' +
            ref +
            '" s="' +
            ((header ? 1 : 0) + (n ? 2 : 0)) +
            '" t="' +
            (n ? "n" : "inlineStr") +
            '">' +
            (n ? "<v>" + value + "</v>" : '<is><t xml:space="preserve">' + xml(value) + "</t></is>") +
            "</c>"
          );
        })
        .join("");
      return '<row r="' + (i + 1) + '" ht="24" customHeight="1">' + cells + "</row>";
    })
    .join("");
  const main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
  const rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const parts = "http://schemas.openxmlformats.org/package/2006/relationships";
  const sheet =
    '<worksheet xmlns="' +
    main +
    '"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>' +
    columns
      .map(
        (name, i) =>
          '<col min="' +
          (i + 1) +
          '" max="' +
          (i + 1) +
          '" width="' +
          Math.max(
            20,
            name.length + 6,
            ...rows.slice(0, 250).map((r) => Math.min(50, String(r[i]).length + 4)),
          ) +
          '" customWidth="1"/>',
      )
      .join("") +
    "</cols><sheetData>" +
    body +
    '</sheetData><autoFilter ref="A1:U' +
    (rows.length + 1) +
    '"/></worksheet>';
  const types = "application/vnd.openxmlformats-officedocument.spreadsheetml.";
  const style =
    '<styleSheet xmlns="' +
    main +
    '"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF0F3454"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4">' +
    [0, 1, 2, 3]
      .map(
        (i) =>
          '<xf xfId="0" numFmtId="' +
          (i > 1 ? 4 : 0) +
          '" fontId="' +
          (i % 2) +
          '" fillId="' +
          (i % 2 ? 2 : 0) +
          '" borderId="0" applyFont="1" applyFill="1" applyNumberFormat="1" applyAlignment="1"><alignment vertical="center"/></xf>',
      )
      .join("") +
    '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
  return zipSync(
    {
      "[Content_Types].xml": strToU8(
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="' +
          types +
          'sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="' +
          types +
          'worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="' +
          types +
          'styles+xml"/></Types>',
      ),
      "_rels/.rels": strToU8(
        '<Relationships xmlns="' +
          parts +
          '"><Relationship Id="rId1" Type="' +
          rel +
          '/officeDocument" Target="xl/workbook.xml"/></Relationships>',
      ),
      "xl/workbook.xml": strToU8(
        '<workbook xmlns="' +
          main +
          '" xmlns:r="' +
          rel +
          '"><sheets><sheet name="Trip SJ Invoice" sheetId="1" r:id="rId1"/></sheets></workbook>',
      ),
      "xl/_rels/workbook.xml.rels": strToU8(
        '<Relationships xmlns="' +
          parts +
          '"><Relationship Id="rId1" Type="' +
          rel +
          '/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="' +
          rel +
          '/styles" Target="styles.xml"/></Relationships>',
      ),
      "xl/worksheets/sheet1.xml": strToU8(sheet),
      "xl/styles.xml": strToU8(style),
    },
    { level: 5 },
  );
}
