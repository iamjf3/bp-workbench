/**
 * An RFQ as an email draft: one .eml file per supplier with the message, the parts and quality
 * tables and the RFQ workbook attached. Outlook opens it as an unsent message (X-Unsent), so a
 * person reviews it and presses Send. Built in the browser; nothing is sent from here.
 */
import type { SourcingRules } from "../shared/sourcingRules";
import { createWorkbook, XLSX_TYPE, type Cell } from "./xlsx";

export type RfqEmailLine = {
  partNumber: string;
  description: string;
  quantities: string[];
  manufacturerPartNumber: string;
  commodityCode: string;
  qualityClauses: string[];
  lastPo: string;
};
export type RfqEmail = {
  rfqNumber: string;
  proposals: string[];
  supplier: string;
  to: string[];
  cc: string[];
  returnDate: string;
  askReturnDate: boolean;
  validUntil: string;
  lines: RfqEmailLine[];
};

export const longDate = (value: string) =>
  new Date(`${value}T00:00:00Z`).toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
const escapeHtml = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
/** One line, so a value can never add a header of its own. */
const headerText = (value: string) => value.replace(/[\r\n\t]+/g, " ").trim();

export function rfqText(email: RfqEmail, rules: SourcingRules) {
  const fill = (text: string) => {
    const returnBy = email.askReturnDate ? rules.askReturnSentence : rules.returnBySentence;
    const company = rules.company.trim();
    return text
      .replaceAll("{company} is", company ? "{company} is" : "We are")
      .replaceAll("{returnBy}", () => returnBy)
      .replaceAll("{company}", () => company || "Our team")
      .replaceAll("{proposal}", () => email.proposals.join(", "))
      .replaceAll("{validUntil}", () => longDate(email.validUntil))
      .replaceAll("{returnDate}", () => longDate(email.returnDate))
      .replaceAll("{supplier}", () => email.supplier);
  };
  return { subject: headerText(fill(rules.subject)), body: fill(rules.body).trim() };
}

/** The two tables, as rows. Columns with nothing in them, such as Last PO, are left out. */
export function rfqTables(email: RfqEmail) {
  const lastPo = email.lines.some((line) => line.lastPo);
  const items = [
    [
      "Component number",
      "Description",
      "Extended quantity",
      "Manufacturer part number",
      ...(lastPo ? ["Last PO"] : []),
    ],
    ...email.lines.map((line) => [
      line.partNumber,
      line.description,
      line.quantities.join(" / "),
      line.manufacturerPartNumber || "—",
      ...(lastPo ? [line.lastPo || "—"] : []),
    ]),
  ];
  const byCommodity = new Map<string, Set<string>>();
  for (const line of email.lines) {
    if (!line.qualityClauses.length) continue;
    const key = line.commodityCode || "All";
    const clauses = byCommodity.get(key) ?? new Set();
    line.qualityClauses.forEach((clause) => clauses.add(clause));
    byCommodity.set(key, clauses);
  }
  const quality = byCommodity.size
    ? [
        ["Commodity", "Quality clauses / requirements"],
        ...[...byCommodity].map(([code, clauses]) => [code, [...clauses].join("; ")]),
      ]
    : [];
  return { items, quality };
}

function htmlTable(title: string, rows: string[][]) {
  if (!rows.length) return "";
  const cell = "border:1px solid #b4bcc6;padding:6px 10px;text-align:left;vertical-align:top";
  const [head, ...body] = rows;
  return `<p style="margin:18px 0 6px"><b>${escapeHtml(title)}</b></p><table style="border-collapse:collapse;font-family:Calibri,Arial,sans-serif;font-size:11pt"><tr>${head!
    .map((value) => `<th style="${cell};background:#dde3ea">${escapeHtml(value)}</th>`)
    .join("")}</tr>${body
    .map(
      (row) =>
        `<tr>${row.map((value) => `<td style="${cell}">${escapeHtml(value)}</td>`).join("")}</tr>`,
    )
    .join("")}</table>`;
}

export function rfqWorkbook(email: RfqEmail): Uint8Array {
  const { items, quality } = rfqTables(email);
  const styled = (rows: string[][]): Cell[][] =>
    rows.map((row, index) =>
      index ? row : row.map((value) => ({ value, style: "header" as const })),
    );
  const response = ["Unit price", "Lead time", "MOQ", "Country of origin", "Tariff (separate)"];
  return createWorkbook([
    {
      name: "RFQ Items",
      rows: styled(items.map((row, index) => [...row, ...response.map((v) => (index ? "" : v))])),
      columns: [22, 40, 18, 26, 16, 14, 14, 14, 18, 18].map((width) => ({ width })),
      headerRow: 1,
    },
    ...(quality.length
      ? [
          {
            name: "Quality Clauses",
            rows: styled(quality),
            columns: [{ width: 18 }, { width: 80 }],
          },
        ]
      : []),
  ]);
}

function base64(bytes: Uint8Array) {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text).replace(/.{76}/g, "$&\r\n");
}
const utf8 = (value: string) => new TextEncoder().encode(value);
const encodedHeader = (value: string) =>
  /^[\x20-\x7e]*$/.test(value) ? value : `=?UTF-8?B?${btoa(String.fromCharCode(...utf8(value)))}?=`;
const address = (value: string) => headerText(value).replace(/[<>,;"]/g, "");

export function rfqEml(
  email: RfqEmail,
  rules: SourcingRules,
): { filename: string; content: string } {
  const { subject, body } = rfqText(email, rules);
  const { items, quality } = rfqTables(email);
  const html = `<html><body style="font-family:Calibri,Arial,sans-serif;font-size:11pt">${body
    .split(/\n{2,}/)
    .map((block) => `<p>${escapeHtml(block).replaceAll("\n", "<br>")}</p>`)
    .join(
      "",
    )}${htmlTable("RFQ items", items)}${htmlTable("Quality clauses", quality)}</body></html>`;
  const safe = (value: string) => value.replace(/[^A-Za-z0-9-]+/g, "_").slice(0, 60);
  const attachment = `${safe(email.proposals.join("-"))}_RFQ.xlsx`;
  const boundary = `rfq-${safe(email.rfqNumber)}-part`;
  const content = [
    `To: ${email.to.map(address).join(", ")}`,
    ...(email.cc.length ? [`Cc: ${email.cc.map(address).join(", ")}`] : []),
    `Subject: ${encodedHeader(subject)}`,
    "X-Unsent: 1",
    "MIME-Version: 1.0",
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    'Content-Type: text/html; charset="utf-8"',
    "Content-Transfer-Encoding: base64",
    "",
    base64(utf8(html)),
    `--${boundary}`,
    `Content-Type: ${XLSX_TYPE}; name="${attachment}"`,
    "Content-Transfer-Encoding: base64",
    `Content-Disposition: attachment; filename="${attachment}"`,
    "",
    base64(rfqWorkbook(email)),
    `--${boundary}--`,
    "",
  ].join("\r\n");
  return { filename: `${safe(email.supplier)}_${safe(email.rfqNumber)}.eml`, content };
}
