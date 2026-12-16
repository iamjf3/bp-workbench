import {
  COLUMN_HEADINGS,
  PLAN_COLUMNS,
  PLAN_LINES,
  dollars,
  percent,
  type SmallBusinessPlan,
} from "./smallBusiness";
import { csvDocument } from "./export";
import { createZip } from "./zip";

/**
 * The two plan tables as plain rows, then as HTML that pastes into Word with its formatting, as tab
 * separated text, as CSV and as a real Word (.docx) file. Every format comes from the same rows.
 */
export type Cell = {
  text: string;
  bold?: boolean;
  title?: boolean;
  span?: number;
  align?: "right";
};
export type PlanTable = Cell[][];

export const DEFAULT_TITLE = "BASE GOALS";

export function goalsTable(plan: SmallBusinessPlan, title = DEFAULT_TITLE): PlanTable {
  const rows: PlanTable = [
    [{ text: title.toUpperCase(), title: true, span: 3 }],
    [
      { text: "Planned Subcontracting To:", bold: true },
      { text: "Dollars", bold: true, align: "right" },
      { text: "Percent", bold: true, align: "right" },
    ],
    [
      { text: "Total Proposal Amount", bold: true },
      { text: plan.proposalAmount === null ? "" : dollars(plan.proposalAmount), align: "right" },
      { text: "" },
    ],
  ];
  PLAN_LINES.forEach((line, index) => {
    const amount = line.column === "total" ? plan.subcontracted : plan.dollars[line.column];
    const share =
      line.column === "total"
        ? plan.subcontractedShare
        : plan.subcontracted
          ? plan.shares[line.column]
          : null;
    rows.push([
      { text: `${index + 1}. ${line.label}` },
      { text: dollars(amount), align: "right" },
      { text: percent(share, amount > 0n), align: "right" },
    ]);
  });
  return rows;
}

export function typesTable(plan: SmallBusinessPlan, title = DEFAULT_TITLE): PlanTable {
  const rows: PlanTable = [
    [{ text: title.toUpperCase(), title: true, span: PLAN_COLUMNS.length + 1 }],
    [
      { text: "Supplies/Services", bold: true },
      ...PLAN_COLUMNS.map(
        (column): Cell => ({ text: COLUMN_HEADINGS[column], bold: true, align: "right" }),
      ),
    ],
  ];
  for (const group of plan.groups)
    rows.push([
      { text: group.name },
      ...PLAN_COLUMNS.map(
        (column): Cell => ({
          text: percent(group.shares[column], group.dollars[column] > 0n),
          align: "right",
        }),
      ),
    ]);
  return rows;
}

const escape = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const TITLE_FILL = "#DDEBF7";
const BORDER = "1px solid #000000";

/** Inline styles only: Word and Outlook ignore style sheets on paste. */
export function tableHtml(table: PlanTable): string {
  const body = table
    .map(
      (row) =>
        `<tr>${row
          .map((cell) => {
            const style = [
              `border:${BORDER}`,
              "padding:3pt 6pt",
              "font-family:Calibri,Arial,sans-serif",
              "font-size:10pt",
              cell.title ? `background:${TITLE_FILL};text-align:center;font-weight:bold` : "",
              cell.bold ? "font-weight:bold" : "",
              cell.align === "right" ? "text-align:right" : "",
            ]
              .filter(Boolean)
              .join(";");
            return `<td${cell.span ? ` colspan="${cell.span}"` : ""} style="${style}">${escape(cell.text) || "&nbsp;"}</td>`;
          })
          .join("")}</tr>`,
    )
    .join("");
  return `<table style="border-collapse:collapse;mso-table-lspace:0;mso-table-rspace:0">${body}</table>`;
}

export function tablesHtml(tables: PlanTable[]): string {
  return tables.map(tableHtml).join('<p style="margin:0">&nbsp;</p>');
}

export function tableText(table: PlanTable): string {
  return table
    .map((row) =>
      row
        .flatMap((cell) => [cell.text, ...Array(Math.max(0, (cell.span ?? 1) - 1)).fill("")])
        .join("\t"),
    )
    .join("\n");
}

export function tablesCsv(tables: PlanTable[]): string {
  return csvDocument(
    tables.flatMap((table, index) => [
      ...(index ? [[]] : []),
      ...table.map((row) =>
        row.flatMap((cell) => [cell.text, ...Array(Math.max(0, (cell.span ?? 1) - 1)).fill("")]),
      ),
    ]),
  );
}

// XML 1.0 forbids most control characters even when escaped; Word refuses a file that has one.
const xml = (value: string) =>
  escape(value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, " ")).replaceAll(
    "'",
    "&apos;",
  );

function docxTable(table: PlanTable): string {
  const columns = Math.max(
    ...table.map((row) => row.reduce((total, cell) => total + (cell.span ?? 1), 0)),
  );
  const first = 4200;
  const rest = columns > 1 ? Math.round((9360 - first) / (columns - 1)) : 0;
  const grid = Array.from(
    { length: columns },
    (_, index) => `<w:gridCol w:w="${index ? rest : first}"/>`,
  ).join("");
  const border = (side: string) =>
    `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="000000"/>`;
  const rows = table
    .map(
      (row) =>
        `<w:tr>${row
          .map((cell) => {
            const props = [
              cell.span ? `<w:gridSpan w:val="${cell.span}"/>` : "",
              cell.title
                ? `<w:shd w:val="clear" w:color="auto" w:fill="${TITLE_FILL.slice(1)}"/>`
                : "",
              `<w:vAlign w:val="center"/>`,
            ].join("");
            const justify = cell.title ? "center" : cell.align === "right" ? "right" : "left";
            const run = `<w:r><w:rPr>${cell.bold || cell.title ? "<w:b/>" : ""}<w:sz w:val="20"/></w:rPr><w:t xml:space="preserve">${xml(cell.text)}</w:t></w:r>`;
            return `<w:tc><w:tcPr>${props}</w:tcPr><w:p><w:pPr><w:spacing w:before="40" w:after="40"/><w:jc w:val="${justify}"/></w:pPr>${run}</w:p></w:tc>`;
          })
          .join("")}</w:tr>`,
    )
    .join("");
  return `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblBorders>${["top", "left", "bottom", "right", "insideH", "insideV"].map(border).join("")}</w:tblBorders><w:tblCellMar><w:left w:w="100" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${grid}</w:tblGrid>${rows}</w:tbl>`;
}

/** A Word document with the two tables, a heading and a short source line. */
export function plansDocx(
  tables: PlanTable[],
  heading: string,
  source: string,
  at = new Date(),
): Uint8Array {
  const paragraph = (text: string, size = 20, bold = false) =>
    `<w:p><w:r><w:rPr>${bold ? "<w:b/>" : ""}<w:sz w:val="${size}"/></w:rPr><w:t xml:space="preserve">${xml(text)}</w:t></w:r></w:p>`;
  const body = [
    paragraph(heading, 28, true),
    ...tables.flatMap((table) => [docxTable(table), "<w:p/>"]),
    paragraph(source, 16),
  ].join("");
  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1080" w:right="1080" w:bottom="1080" w:left="1080" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri" w:eastAsia="Calibri"/><w:sz w:val="20"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120"/></w:pPr></w:pPrDefault></w:docDefaults></w:styles>`;
  return createZip([
    {
      path: "[Content_Types].xml",
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`,
      modified: at,
    },
    {
      path: "_rels/.rels",
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
      modified: at,
    },
    {
      path: "word/_rels/document.xml.rels",
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
      modified: at,
    },
    { path: "word/styles.xml", data: styles, modified: at },
    { path: "word/document.xml", data: document, modified: at },
  ]);
}
