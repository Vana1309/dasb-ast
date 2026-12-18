import { unzipSync } from "fflate";
import { SaxesParser } from "saxes";

const columns = [
  ["KODE"],
  ["NAMA BARANG"],
  ["BERAT"],
  ["NTGEW", "BERAT BERSIH"],
  ["LAENG", "PANJANG"],
  ["BREIT", "LEBAR"],
  ["HOEHE", "TINGGI"],
];

function measure(raw, row, column) {
  if (!raw) return column === 3 ? null : 0;
  const s = raw.replace(",", ".");
  const n = Number(s);
  if (
    !/^\+?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(s) ||
    !Number.isFinite(n) ||
    n < 0 ||
    Math.round(n * 1000) >= 1e12
  )
    throw Error("Angka tidak valid di baris " + row + " (" + columns[column][0] + ")");
  return Math.round(n * 1000) / 1000;
}

// Only read cached values in content.xml. Never evaluate formulas or external references.
export function readItems(archive) {
  const file = unzipSync(archive, {
    filter: (entry) => {
      if (entry.name !== "content.xml") return false;
      if (entry.originalSize > 256 * 1024 * 1024) throw Error("content.xml terlalu besar");
      return true;
    },
  })["content.xml"];
  if (!file) throw Error("content.xml tidak ditemukan dalam ODS");
  const items = new Map();
  const duplicates = [];
  let total = 0,
    row = 0,
    header,
    sheet,
    active = false,
    cells,
    repeat,
    cell,
    inText = false;
  const xml = new SaxesParser();
  function record() {
    if (!cells.some(Boolean)) return;
    if (!header) {
      header = columns.map((aliases) => cells.findIndex((v) => aliases.includes(v.toUpperCase())));
      if (header.includes(-1)) throw Error("Periksa tujuh judul kolom pada lembar pertama");
      return;
    }
    const values = header.map((pos) => cells[pos] || "");
    const item_code = values[0].toUpperCase();
    if (!item_code || !values[1]) throw Error("Kode atau nama kosong di baris " + row);
    const [weight_kg, net_weight_kg, length_cm, width_cm, height_cm] = values
      .slice(2)
      .map((v, index) => measure(v, row, index + 2));
    if (length_cm * width_cm * height_cm >= 1e12)
      throw Error("Volume melebihi batas basis data di baris " + row);
    const data = {
      item_code,
      item_name: values[1],
      weight_kg,
      net_weight_kg,
      length_cm,
      width_cm,
      height_cm,
    };
    const previous = items.get(item_code);
    if (previous)
      duplicates.push({
        same: JSON.stringify(previous.data) === JSON.stringify(data),
        previous,
        chosen: { row, data },
      });
    items.set(item_code, { row, data });
    total++;
  }
  function times(value) {
    const n = Number(value ?? 1);
    if (!Number.isSafeInteger(n) || n < 1 || n > 1048576) throw Error("Pengulangan sel tidak valid");
    return n;
  }
  xml.on("doctype", () => {
    throw Error("DOCTYPE tidak didukung");
  });
  xml.on("opentag", ({ name, attributes: a }) => {
    if (name === "table:table") {
      if (sheet !== undefined) throw Error("Gunakan ODS dengan satu lembar barang");
      sheet = a["table:name"] ?? "";
      active = true;
    }
    if (!active) return;
    if (name === "table:table-row") {
      cells = [];
      repeat = times(a["table:number-rows-repeated"]);
    } else if (cells && (name === "table:table-cell" || name === "table:covered-table-cell")) {
      cell = {
        text: "",
        value: a["office:value"] ?? a["office:string-value"],
        count: times(a["table:number-columns-repeated"]),
      };
    } else if (cell && name === "text:p") {
      if (cell.text) cell.text += " ";
      inText = true;
    } else if (cell && inText && name === "text:s") cell.text += " ".repeat(times(a["text:c"]));
    else if (cell && inText && (name === "text:tab" || name === "text:line-break")) cell.text += " ";
  });
  xml.on("text", (s) => {
    if (cell && inText) cell.text += s;
  });
  xml.on("closetag", ({ name }) => {
    if (!active) return;
    if (name === "text:p") inText = false;
    if (cell && (name === "table:table-cell" || name === "table:covered-table-cell")) {
      // Keep the displayed code (including leading zeroes), use unformatted numbers for measurements.
      const end = Math.min(columns.length, cells.length + cell.count);
      while (cells.length < end) {
        const display = !header || cells.length === header[0] || cells.length === header[1];
        cells.push((display ? cell.text || cell.value || "" : (cell.value ?? cell.text)).trim());
      }
      cell = undefined;
    }
    if (name === "table:table-row") {
      if (row + repeat > 1048576) throw Error("Jumlah baris ODS melebihi batas");
      if (cells.some(Boolean)) {
        for (let i = 0; i < repeat; i++) {
          row++;
          record();
        }
      } else row += repeat;
      cells = undefined;
    }
    if (name === "table:table") active = false;
  });
  const decoder = new TextDecoder("utf-8", { fatal: true });
  for (let i = 0; i < file.length; i += 65536)
    xml.write(decoder.decode(file.subarray(i, i + 65536), { stream: true }));
  xml.write(decoder.decode()).close();
  if (!total) throw Error("Lembar barang kosong");
  const records = Array.from(items.values(), (entry) => entry.data);
  const summary = {
    sheet,
    rows: total,
    unique: records.length,
    duplicates: duplicates.length,
    conflicts: duplicates.filter((entry) => !entry.same).length,
    missingDimensions: records.filter((i) => !i.length_cm || !i.width_cm || !i.height_cm).length,
    missingGross: records.filter((i) => !i.weight_kg).length,
    missingNet: records.filter((i) => i.net_weight_kg == null).length,
    netAboveGross: records.filter((i) => i.net_weight_kg > i.weight_kg).length,
    incomplete: records.filter((i) => !i.weight_kg || !i.length_cm || !i.width_cm || !i.height_cm).length,
  };
  return { records, summary, duplicates };
}
