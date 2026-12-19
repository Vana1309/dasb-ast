import pdfmake from "pdfmake";
import billTo from "./invoice-bill-to.json" with { type: "json" };
import type { TripPricing } from "../trips/shipping-calculation";
import fonts from "pdfmake/build/vfs_fonts.js";
import type { Content, TDocumentDefinitions, TableCell, CustomTableLayout } from "pdfmake/interfaces";

// The same four Roboto files are bundled in pdfmake's virtual filesystem.
// Serverless deployments do not need to resolve font paths on disk.
function roboto(variant: string) {
  const encoded = fonts[`Roboto-${variant}.ttf`];
  if (typeof encoded !== "string" || !encoded) throw new Error("Missing invoice font");
  return Buffer.from(encoded, "base64");
}

pdfmake.setFonts({
  Roboto: {
    normal: roboto("Regular"),
    bold: roboto("Medium"),
    italics: roboto("Italic"),
    bolditalics: roboto("MediumItalic"),
  },
});
pdfmake.setUrlAccessPolicy(() => false);
pdfmake.setLocalAccessPolicy(() => false);

type Party = { name: string; address: string | null; phone: string | null; cityName: string };
type Cargo = {
  code: string | null;
  name: string;
  qty: number;
  kg: number;
  volume: number;
  volKg?: number;
  charge?: number;
  rate?: number;
  subtotal?: number;
};
export type ShipmentDocument = {
  trip: string;
  pricing?: TripPricing;
  notification?: string | null;
  sj: string;
  deliveryNumber?: string | null;
  costAllocationNumber?: string | null;
  dn: string;
  driver: string | null;
  vehicle: string | null;
  receiver: string | null;
  origin: Party;
  destination: Party;
  lines: Cargo[];
  invoice: null | {
    number: string;
    date: string;
    reference: string;
    etd: string | null;
    eta: string | null;
    author: string | null;
    subtotal: number;
    tax: number;
    discount: number;
    total: number;
  };
};

const ink = "#112942",
  blue = "#1559A4",
  teal = "#00877A",
  muted = "#496079",
  line = "#D7E2EF";
const company = "PT Asta Sinergy Indonesia";
const num = (n: number, digits = 3) => Number(n).toLocaleString("id-ID", { maximumFractionDigits: digits });
const rp = (n: number) => "Rp " + num(n, 2);
const date = (s: string | null) =>
  s
    ? new Date(s.slice(0, 10) + "T00:00:00Z").toLocaleDateString("id-ID", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      })
    : "—";
const tableLayout: CustomTableLayout = {
  vLineWidth: () => 0,
  hLineWidth: () => 0.45,
  hLineColor: () => line,
  paddingLeft: () => 4,
  paddingRight: () => 4,
  paddingTop: () => 6,
  paddingBottom: () => 6,
};
const clean = (text?: string | null) =>
  String(text ?? "")
    .normalize("NFC")
    .replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, " ")
    .replace(/\S{22,}/gu, (w) => w.match(/.{1,18}/gu)?.join("\u200B") ?? w);
function party(p: Party, label: string): Content {
  return {
    stack: [
      { text: label, style: "label" },
      { text: clean(p.name), fontSize: 11, bold: true, margin: [0, 4, 0, 3] },
      { text: clean(p.address || "Alamat belum tercatat"), color: muted },
      { text: clean(p.cityName), bold: true, margin: [0, 2, 0, 1] },
      { text: clean(p.phone || "—"), color: muted },
    ],
    margin: [0, 3, 0, 10],
  };
}
function metadata(groups: [string, string][][]): Content {
  return {
    table: {
      widths: groups[0].map(() => "*"),
      body: groups.map((row) =>
        row.map(([key, v]) => ({
          stack: [
            { text: key, style: "label" },
            { text: clean(v), margin: [0, 3, 0, 0] as [number, number, number, number], bold: true },
          ],
          fillColor: "#F2F6FB",
        })),
      ),
    },
    layout: { ...tableLayout, paddingLeft: () => 8, paddingRight: () => 8 },
    margin: [0, 0, 0, 12],
  };
}
function routeCharges(p: TripPricing): Content {
  const minimum = p.minimum == null ? "Tidak tercatat (trip lama)" : rp(p.minimum);
  const weight =
    p.minKg == null ? "—" : p.rate <= 0 && p.minimum ? "Tanpa batas kg" : num(p.minKg, 6) + " kg";
  return {
    unbreakable: true,
    margin: [0, -4, 0, 9],
    fontSize: 8.5,
    stack: [
      {
        columns: [
          { text: "Tarif/kg  " + rp(p.rate), bold: true, width: "29%" },
          { text: "Minimum rute  " + minimum, width: "42%" },
          { text: "Berat minimum  " + weight, alignment: "right", width: "29%" },
        ],
      },
      {
        columns: [
          {
            text:
              "Dasar muatan  " + num(p.cargoKg, 6) + " kg     /     Ditagih  " + num(p.billedKg, 6) + " kg",
            width: "60%",
          },
          { text: "Ongkir  " + rp(p.total), alignment: "right", bold: true, color: blue, width: "40%" },
        ],
        margin: [0, 3, 0, 0],
      },
      ...(p.minimumApplied
        ? [
            {
              text: "Minimum rute diterapkan",
              bold: true,
              color: "#9F4509",
              margin: [0, 3, 0, 0] as [number, number, number, number],
            },
          ]
        : []),
    ],
  };
}
function cargo(lines: Cargo[]): Content {
  const titles = ["Kode / nama barang", "Jumlah", "Berat (kg)", "Volume (m³)"];
  const header: TableCell[] = titles.map((text, i) => ({
    text,
    color: "#FFFFFF",
    bold: true,
    alignment: i ? "right" : "left",
    fillColor: ink,
    fontSize: 8,
  }));
  const body: TableCell[][] = lines.map((l, i) => {
    const values = [num(l.qty, 0), num(l.kg), num(l.volume, 9)];
    const fillColor = i % 2 ? "#F4F8FC" : "#FFFFFF";
    const nums: TableCell[] = values.map((text) => ({
      text,
      alignment: "right",
      fillColor,
      wordBreak: "break-all",
    }));
    return [
      {
        stack: [
          { text: clean(l.code || "—"), bold: true, color: blue, fontSize: 8 },
          { text: clean(l.name), margin: [0, 2, 0, 0] },
        ],
        fillColor,
      },
      ...nums,
    ];
  });
  return {
    fontSize: 9,
    layout: tableLayout,
    table: {
      widths: ["*", 54, 78, 88],
      headerRows: 1,
      keepWithHeaderRows: 1,
      dontBreakRows: true,
      body: [header, ...body],
    },
  };
}

// Physical letterhead occupies the first 126 pt and the last 31 pt of the A4 sheet.
// Keep all text in normal flow so long addresses never overlap the metadata or totals.
function invoiceSpec(
  doc: ShipmentDocument,
  bill: NonNullable<ShipmentDocument["invoice"]>,
  account?: string,
): TDocumentDefinitions {
  const p = doc.pricing;
  const sum = (key: "qty" | "kg" | "volume" | "charge") =>
    doc.lines.reduce((n, l) => n + Number(l[key] ?? 0), 0);
  const charge = p?.billedKg ?? sum("charge");
  const rate = p?.rate ?? doc.lines[0]?.rate ?? 0;
  const corp = "PT. Asta Sinergy Indonesia";
  const d = (s: string | null) => (s ? s.slice(0, 10).split("-").reverse().join("/") : "—");
  const metadataRows = [
    ["Origin", doc.origin.name, "REF NUMBER", bill.reference],
    ["ETD/ETA", d(bill.etd) + " - " + d(bill.eta), "DATE", d(bill.date)],
    ["City of Origin", doc.origin.cityName, "Total Package", num(sum("qty"), 0) + " PK"],
    ["DO No.", doc.deliveryNumber || doc.sj, "GWT", num(sum("kg")) + " kg"],
    ["Destination", doc.destination.cityName, "CBM", num(sum("volume"), 9) + " m³"],
  ];
  const border: CustomTableLayout = {
    hLineColor: () => "#222222",
    vLineColor: () => "#777777",
    hLineWidth: () => 0.55,
    vLineWidth: () => 0.4,
    paddingLeft: () => 4,
    paddingRight: () => 4,
    paddingTop: () => 5,
    paddingBottom: () => 5,
  };
  const totals: TableCell[][] = [];
  if (bill.discount || bill.tax) {
    totals.push(["Subtotal", rp(bill.subtotal)], ["Diskon", rp(bill.discount)], ["Pajak", rp(bill.tax)]);
  }
  totals.push(["TOTAL :", rp(bill.total)]);
  const optionalText = (value?: string | null) => clean(value?.trim() ?? "");
  const route = clean(doc.origin.name) + " - " + clean(doc.destination.name);
  return {
    info: { title: "INVOICE " + bill.number, author: corp },
    pageSize: "A4",
    pageMargins: [70, 145, 70, 52],
    defaultStyle: { font: "Roboto", fontSize: 8.5, lineHeight: 1.14, color: "#111111" },
    content: [
      { text: "INVOICE", bold: true, fontSize: 15, alignment: "right" },
      { text: clean(bill.number), bold: true, alignment: "right", margin: [0, 2, 0, 8] },
      { canvas: [{ type: "line", x1: 0, y1: 0, x2: 455, y2: 0, lineWidth: 1.2 }] },
      {
        margin: [1, 11, 0, 11],
        table: {
          widths: ["*"],
          heights: [62],
          body: [
            [
              {
                stack: [
                  { text: "BILL TO :", bold: true },
                  { text: billTo.name, bold: true, margin: [0, 2, 0, 2] },
                  { text: billTo.address.join("\n"), lineHeight: 1.16 },
                ],
              },
            ],
          ],
        },
        layout: "noBorders",
      },
      {
        table: {
          widths: [78, "*", 80, 103],
          dontBreakRows: true,
          body: metadataRows.map((row) => row.map((s, i) => ({ text: clean(s), bold: i % 2 === 0 }))),
        },
        layout: {
          ...border,
          hLineWidth: (i) => (i === 0 || i === 5 ? 0.35 : 0),
          vLineWidth: (i) => (i % 2 === 0 ? 0.35 : 0),
          paddingTop: () => 2.7,
          paddingBottom: () => 2.7,
        },
      },
      {
        margin: [0, 12, 0, 11],
        table: {
          widths: ["*", "*"],
          body: [
            [
              {
                text: [
                  { text: "COST ALLOCATION NUMBER :  ", bold: true },
                  optionalText(doc.costAllocationNumber),
                ],
              },
              { text: [{ text: "NOTIF NO. :  ", bold: true }, optionalText(doc.notification)] },
            ],
          ],
        },
        layout: {
          ...border,
          vLineWidth: () => 0,
          hLineWidth: () => 0.4,
          paddingTop: () => 3,
          paddingBottom: () => 3,
        },
      },
      {
        table: {
          widths: ["*", 65, 106, 94],
          headerRows: 1,
          keepWithHeaderRows: 1,
          dontBreakRows: true,
          heights: [13, 112],
          body: [
            ["DETAIL OF CHARGES", "QUANTITY", "UNIT RATE", "AMOUNT"].map((text) => ({
              text,
              bold: true,
              alignment: "center" as const,
            })),
            [
              { text: route },
              { text: num(charge, 6) + " kg", alignment: "center" },
              { text: rp(rate), alignment: "right" },
              { text: rp(bill.subtotal), alignment: "right" },
            ],
          ],
        },
        layout: { ...border, hLineWidth: (i) => (i === 1 ? 0.4 : 1.1) },
      },
      {
        unbreakable: true,
        stack: [
          {
            margin: [230, 15, 0, 15],
            alignment: "right",
            bold: true,
            fontSize: 9,
            table: { widths: ["*", "*"], body: totals },
            layout: {
              ...border,
              vLineWidth: () => 0,
              hLineWidth: () => 1,
              paddingTop: () => 3,
              paddingBottom: () => 3,
            },
          },
          {
            columns: [
              {
                width: "60%",
                stack: [
                  { text: "BANK ACCOUNT DETAIL :", bold: true, margin: [0, 0, 0, 4] },
                  {
                    table: {
                      widths: [78, "*"],
                      body: [
                        ["Nama Account", ": " + corp],
                        ["Nama Bank", ": BRI (Bank Rakyat Indonesia)"],
                        ["A/C NUMBER", ": " + (account?.trim() || "Belum dikonfigurasi")],
                      ],
                    },
                    layout: "noBorders",
                  },
                ],
              },
              {
                width: "40%",
                alignment: "right",
                stack: [
                  { text: corp, bold: true },
                  { text: "Created by : " + optionalText(bill.author), margin: [0, 65, 0, 0] },
                ],
              },
            ],
          },
        ],
      },
    ],
  };
}

export async function renderDocument(doc: ShipmentDocument, account?: string) {
  if (doc.invoice) return pdfmake.createPdf(invoiceSpec(doc, doc.invoice, account)).getBuffer();
  const title = "SURAT JALAN",
    number = doc.sj;
  const sum = (field: "kg" | "qty" | "volume") => doc.lines.reduce((n, r) => n + Number(r[field]), 0);
  const packages = num(sum("qty"), 0),
    kg = num(sum("kg")) + " kg",
    cbm = num(sum("volume"), 9) + " m³";
  const meta: [string, string][][] = [
    [
      ["NOMOR SJ", doc.sj],
      ["TANGGAL PENGIRIMAN (DN)", date(doc.dn)],
      ["NOMOR TRIP", doc.trip],
    ],
    [
      ["DRIVER", doc.driver || "—"],
      ["KENDARAAN", doc.vehicle || "—"],
      ["JUMLAH BARANG", packages + " unit"],
    ],
    [
      ["DELIVERY NUMBER", doc.deliveryNumber || "—"],
      ["COST ALLOCATION NUMBER", doc.costAllocationNumber || "—"],
      ["DO No.", doc.deliveryNumber || doc.sj],
    ],
  ];
  const content: Content[] = [
    {
      columns: [
        { text: title, bold: true, color: ink, fontSize: 21, width: "auto" },
        {
          text: clean(number),
          alignment: "right",
          color: blue,
          bold: true,
          fontSize: 12,
          margin: [10, 6, 0, 0],
        },
      ],
      margin: [0, 0, 0, 12],
    },
    {
      columns: [party(doc.origin, "PENGIRIM"), party(doc.destination, "PENERIMA")],
      columnGap: 22,
    },
    {
      text: "Dari " + clean(doc.origin.cityName) + " ke " + clean(doc.destination.cityName),
      bold: true,
      color: blue,
      fontSize: 10,
      margin: [0, 1, 0, 9],
    },
    metadata(meta),
    ...(doc.pricing ? [routeCharges(doc.pricing)] : []),
    cargo(doc.lines),
  ];
  content.push({
    unbreakable: true,
    stack: [
      {
        text: "Total    " + packages + " unit     /     " + kg + "     /     " + cbm,
        alignment: "right",
        bold: true,
        margin: [0, 10, 0, 17],
      },
      {
        columns: ["Pengirim", "Driver", "Penerima"].map((label, i) => ({
          alignment: "center" as const,
          stack: [
            { text: label, bold: true },
            {
              canvas: [
                {
                  type: "line" as const,
                  x1: 11,
                  y1: 52,
                  x2: 143,
                  y2: 52,
                  lineWidth: 0.6,
                  lineColor: muted,
                },
              ],
            },
            {
              text: clean([null, doc.driver, doc.receiver][i] || "Nama jelas"),
              color: muted,
              fontSize: 8,
              margin: [0, 5, 0, 0] as [number, number, number, number],
            },
          ],
        })),
        columnGap: 12,
      },
    ],
  });
  const spec: TDocumentDefinitions = {
    info: { title: title + " " + number, author: company },
    pageSize: "A4",
    pageMargins: [34, 78, 34, 54],
    defaultStyle: { font: "Roboto", fontSize: 9, color: ink, lineHeight: 1.13 },
    styles: { label: { color: blue, bold: true, fontSize: 7.4, characterSpacing: 0.6 } },
    header: (page) => ({
      margin: [34, 25, 34, 0],
      stack: [
        {
          columns: [
            { text: company, fontSize: 15, bold: true, color: ink },
            {
              text: page > 1 ? title + "  /  " + number.slice(0, 42) : "OPERASIONAL LOGISTIK",
              fontSize: 8,
              color: blue,
              bold: true,
              alignment: "right",
              margin: [0, 6, 0, 0],
            },
          ],
        },
        {
          canvas: [
            { type: "rect", x: 0, y: 9, w: 527, h: 2, color: blue },
            { type: "rect", x: 0, y: 9, w: 86, h: 2, color: teal },
          ],
        },
      ],
    }),
    footer: (page, count) => ({
      margin: [34, 0, 34, 0],
      stack: [
        { canvas: [{ type: "line", x1: 0, y1: 6, x2: 527, y2: 6, lineWidth: 0.6, lineColor: line }] },
        {
          columns: [
            { text: title + "   /   " + number.slice(0, 64) },
            { text: "Halaman " + page + " dari " + count, alignment: "right", width: 115 },
          ],
          margin: [0, 9, 0, 0],
          fontSize: 8,
          color: muted,
        },
      ],
    }),
    content,
  };
  return pdfmake.createPdf(spec).getBuffer();
}
