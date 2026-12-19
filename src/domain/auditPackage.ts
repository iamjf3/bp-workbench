import type { AuditSnapshot } from "../shared/audit";
import { ANALYSIS_METHODS, SOURCING_BASES, type Quote } from "../shared/contracts";
import {
  AUDIT_RULES,
  READINESS_TEXT,
  SEVERITY_TEXT,
  comparableQuotes,
  quoteIndex,
  readiness,
  runAuditChecks,
  type AuditRules,
  type Finding,
} from "./auditChecks";
import { quoteCost } from "./commercial";
import { csvDocument } from "./export";
import { DEFAULT_TITLE, goalsTable, plansDocx, tablesCsv, typesTable } from "./planExport";
import {
  buildSmallBusinessPlan,
  COLUMN_HEADINGS,
  PLAN_COLUMNS,
  SOCIOECONOMIC_LABELS,
} from "./smallBusiness";
import { bytes, createZip, type ZipEntry } from "./zip";

/**
 * The audit package: one proposal's records in a numbered folder structure an auditor can walk
 * in order. It is built in the browser from the server's snapshot and holds records, not original
 * documents: where a document belongs, a placeholder says so and never claims the file is there.
 */

export const PACKAGE_FOLDERS = [
  ["00_INDEX_AND_README", "Start here: the index, readiness checklist, findings and manifest."],
  ["01_PROPOSAL_AND_REQUIREMENTS", "Proposal details, solicitation, dates, notes and activity."],
  ["02_BOM_AND_COST_BUILDUP", "Each priced BOM, one line per part, with the price used."],
  ["03_RFQS_AND_COMPETITION", "RFQs sent and the competition each line had."],
  ["04_SUPPLIER_QUOTES", "Every quote recorded for the parts, and where each original belongs."],
  ["05_LTAS_AND_HISTORICAL_PRICING", "Long-term agreements and historical prices relied on."],
  [
    "06_PRICE_ANALYSIS_AND_SOURCE_SELECTION",
    "Why each source was chosen and how its price was found reasonable.",
  ],
  [
    "07_SUPPLIER_ELIGIBILITY_AND_COMPLIANCE",
    "Supplier eligibility, exclusion checks and size status.",
  ],
  [
    "08_SMALL_BUSINESS_SUBCONTRACTING_PLAN",
    "The FAR 52.219-9 goal tables and how they were built.",
  ],
  ["09_REVIEWS_APPROVALS_AND_CHANGE_HISTORY", "Reviews, approvals and the change history."],
  ["10_PRICING_CUTOFF_AND_UPDATES", "The pricing date, submission and anything received after."],
] as const;

export type AuditPackage = {
  name: string;
  zip: Uint8Array;
  findings: Finding[];
  files: number;
};

const RESERVED = /^(CON|PRN|AUX|NUL|COM[0-9¹²³]|LPT[0-9¹²³])(\.|$)/i;
/** Safe, short folder and file names that Windows, macOS and Linux all accept. */
export function safeName(value: string, max = 60): string {
  const plain = value
    .normalize("NFKD")
    .replace(/[^\w.-]+/g, "_")
    .replace(/_+/g, "_")
    .slice(0, max)
    .replace(/^[._-]+|[._ ]+$/g, "");
  if (!plain) return "unnamed";
  return RESERVED.test(plain) ? `_${plain}` : plain;
}
const pad = (value: number, size = 2) => String(value).padStart(size, "0");
const esc = (value: unknown) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!,
  );

async function sha256(data: Uint8Array): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", data as BufferSource);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function htmlPage(title: string, body: string) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title><style>
body{font:14px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif;color:#1d2330;max-width:1100px;margin:32px auto;padding:0 24px}
h1{font-size:22px;margin:0 0 4px}h2{font-size:16px;margin:28px 0 8px;border-bottom:1px solid #d5dae3;padding-bottom:4px}
table{border-collapse:collapse;width:100%;margin:8px 0 16px}th,td{border:1px solid #cfd5df;padding:5px 8px;text-align:left;vertical-align:top}
th{background:#eef2f7}.muted{color:#5b6475}.blocker{color:#a3261b;font-weight:600}.warning{color:#8a5a00;font-weight:600}.info{color:#33568c}
.state{display:inline-block;padding:4px 10px;border-radius:6px;background:#eef2f7;font-weight:600}code{font-size:12px}
</style></head><body>${body}</body></html>`;
}
const table = (head: string[], rows: unknown[][]) =>
  `<table><thead><tr>${head.map((cell) => `<th>${esc(cell)}</th>`).join("")}</tr></thead><tbody>${rows
    .map((row) => `<tr>${row.map((cell) => `<td>${esc(cell)}</td>`).join("")}</tr>`)
    .join("")}</tbody></table>`;

export async function buildAuditPackage(
  snapshot: AuditSnapshot,
  rules: AuditRules = AUDIT_RULES,
): Promise<AuditPackage> {
  const { proposal } = snapshot;
  const at = new Date(snapshot.generatedAt);
  const stamp = snapshot.generatedAt.replace(/\.\d+Z$/, "Z");
  const day = stamp.slice(0, 10);
  const clock = stamp.slice(11, 19).replaceAll(":", "");
  const root = `${safeName(proposal.number, 40)}__AUDIT__${day}__${clock}Z__V${pad(proposal.version, 4)}`;
  const findings = runAuditChecks(snapshot, rules);
  const state = readiness(findings);
  const suppliers = new Map(snapshot.suppliers.map((row) => [row.id, row]));
  const supplierName = (id: string) => suppliers.get(id)?.name ?? "Unknown supplier";
  const users = new Map(snapshot.users.map((row) => [row.id, row.name]));
  const files: ZipEntry[] = [];
  const put = (path: string, data: Uint8Array | string) =>
    files.push({ path: `${root}/${path}`, data, modified: at });
  const folder = (index: number) => PACKAGE_FOLDERS[index][0];

  // Where each line's selected price is used, for the quote log and placeholders.
  const usedOn = new Map<string, string[]>();
  const lineLabel = new Map<string, string>();
  for (const bom of snapshot.boms)
    for (const item of bom.items) {
      const label = `${bom.number} line ${bom.positions[item.id]}`;
      lineLabel.set(item.id, label);
      if (item.selectedQuoteId)
        usedOn.set(item.selectedQuoteId, [...(usedOn.get(item.selectedQuoteId) ?? []), label]);
    }
  const evidence: unknown[][] = [
    [
      "Document",
      "Kind",
      "Supplier",
      "Recorded reference",
      "Used on",
      "Belongs in",
      "In this package",
    ],
  ];
  const missing: unknown[][] = [
    ["Document", "Why it is needed", "Belongs in", "Recorded reference"],
  ];
  const notInPackage = "No: the original is not stored in the workbench";

  // 01 Proposal
  const p = folder(1);
  put(
    `${p}/01_PROPOSAL_SUMMARY.html`,
    htmlPage(
      `${proposal.number} proposal summary`,
      `<h1>${esc(proposal.number)} ${esc(proposal.name)}</h1><p class="muted">Snapshot ${esc(stamp)}, proposal version ${proposal.version}</p>${table(
        ["Field", "Value"],
        [
          ["Customer", proposal.customer],
          [
            "Contract",
            proposal.contract
              ? `${proposal.contract.number} ${proposal.contract.name}`
              : "Not linked",
          ],
          ["Solicitation reference", proposal.solicitationReference || "Not recorded"],
          ["Bid type", proposal.bidType === "SOLE_SOURCE" ? "Sole source" : "Competitive"],
          ["Owner", proposal.ownerName ?? "Unassigned"],
          ["Kickoff", proposal.kickoffDate ?? "Not set"],
          ["Material quotes due", proposal.materialDueDate ?? "Not set"],
          [
            "Pricing as of",
            proposal.pricingAsOf ?? "Not set: validity was checked against the snapshot date",
          ],
          ["Submitted on", proposal.submittedOn ?? "Not recorded"],
          ["Submission reference", proposal.submissionReference || "Not recorded"],
          ["Status", proposal.status],
          ["Notes", proposal.notes || "None"],
        ],
      )}`,
    ),
  );
  put(
    `${p}/02_NOTES_AND_ACTIVITY.csv`,
    csvDocument([
      ["When", "Who", "Kind", "Text"],
      ...snapshot.notes.map((note) => [note.at, note.author, "Note", note.text]),
      ...snapshot.activity.map((row) => [row.at, row.actor, "Activity", row.summary]),
    ]),
  );
  if (proposal.solicitationReference)
    evidence.push([
      "Solicitation",
      "Customer document",
      "",
      proposal.solicitationReference,
      "Proposal",
      p,
      notInPackage,
    ]);
  else missing.push(["Solicitation (RFP or RFQ)", "Shows what was asked for and when", p, ""]);
  if (proposal.submittedOn && proposal.submissionReference)
    evidence.push([
      "Submitted proposal and receipt",
      "Submission",
      "",
      proposal.submissionReference,
      "Proposal",
      folder(10),
      notInPackage,
    ]);
  else if (proposal.submittedOn)
    missing.push([
      "Submitted proposal and receipt",
      "Shows what was submitted and when",
      folder(10),
      "",
    ]);

  // 02 BOMs, 06 price analysis
  const analysis: unknown[][] = [
    [
      "BOM",
      "Line",
      "Part",
      "Rev",
      "Description",
      "Supplier",
      "Price record",
      "Kind",
      "Extended cost",
      "Currency",
      "Sourcing basis",
      "Price analysis method",
      "Why this source",
      "Comparison and conclusion",
      "Justification reference",
    ],
  ];
  const byRequirement = quoteIndex(snapshot.quotes);
  const restricted: unknown[][] = [
    [
      "BOM",
      "Line",
      "Part",
      "Supplier",
      "Basis",
      "Justification reference",
      "Extended cost",
      "Currency",
    ],
  ];
  const competition: unknown[][] = [
    [
      "BOM",
      "Line",
      "Part",
      "Rev",
      "Quantity",
      "Currency compared",
      "Usable prices on the pricing date",
      "Suppliers with usable prices",
      "Lowest usable price",
      "Lowest total",
      "Selected",
      "Selected total",
      "Selected is lowest",
    ],
  ];
  snapshot.boms.forEach((bom, index) => {
    const dir = `${folder(2)}/${pad(index + 1)}_${safeName(bom.number, 40)}__V${pad(bom.version, 4)}`;
    const rows: unknown[][] = [
      [
        "Line",
        "Level",
        "Part",
        "Rev",
        "Description",
        "Manufacturer",
        "Mfr part",
        "Commodity code",
        "Make or buy",
        "Quantity",
        "Quality clauses",
        "Supplier",
        "Price record",
        "Kind",
        "Unit price",
        "Purchased quantity",
        "Extended cost",
        "Currency",
        "Evidence reference",
      ],
    ];
    for (const item of bom.items) {
      const line = bom.positions[item.id];
      const quote = snapshot.quotes.find((row) => row.id === item.selectedQuoteId);
      const cost = quote ? quoteCost(quote, item.quantity) : null;
      rows.push([
        line,
        item.level,
        item.partNumber,
        item.revision,
        item.description,
        item.manufacturer,
        item.manufacturerPartNumber,
        item.commodityCode,
        item.sourceType,
        item.quantity,
        item.qualityClauses.join("; "),
        quote ? supplierName(quote.supplierId) : "",
        quote?.quoteNumber ?? "",
        quote?.kind ?? (item.sourceType === "MAKE" ? "MAKE" : "UNPRICED"),
        cost?.unitPrice ?? "",
        cost?.purchasedQuantity ?? "",
        item.selectedCost ?? "",
        quote?.currency ?? "",
        quote?.evidenceReference ?? "",
      ]);
      if (item.sourceType !== "BUY") continue;
      analysis.push([
        bom.number,
        line,
        item.partNumber,
        item.revision,
        item.description,
        quote ? supplierName(quote.supplierId) : "",
        quote?.quoteNumber ?? "",
        quote?.kind ?? "UNPRICED",
        item.selectedCost ?? "",
        quote?.currency ?? "",
        item.sourcingBasis ? SOURCING_BASES[item.sourcingBasis] : "Not recorded",
        item.analysisMethod ? ANALYSIS_METHODS[item.analysisMethod] : "Not recorded",
        item.selectionReason,
        item.analysisNote,
        item.justificationReference,
      ]);
      if (
        item.sourcingBasis === "SOLE_SOURCE" ||
        item.sourcingBasis === "SINGLE_SOURCE" ||
        item.sourcingBasis === "DIRECTED_SOURCE"
      ) {
        restricted.push([
          bom.number,
          line,
          item.partNumber,
          quote ? supplierName(quote.supplierId) : "",
          SOURCING_BASES[item.sourcingBasis],
          item.justificationReference || "MISSING",
          item.selectedCost ?? "",
          quote?.currency ?? "",
        ]);
        if (item.justificationReference)
          evidence.push([
            `Source justification, ${bom.number} line ${line}`,
            "Justification",
            quote ? supplierName(quote.supplierId) : "",
            item.justificationReference,
            `${bom.number} line ${line}`,
            folder(6),
            notInPackage,
          ]);
        else
          missing.push([
            `Source justification, ${bom.number} line ${line}`,
            "Sole, single and directed sources need a written, approved justification",
            folder(6),
            "",
          ]);
      }
      // Compared in the selected price's currency, or U.S. dollars for an unpriced line: never across currencies.
      const currency = quote?.currency ?? "USD";
      const usable = comparableQuotes(snapshot, item, byRequirement, currency);
      const lowest = usable[0];
      competition.push([
        bom.number,
        line,
        item.partNumber,
        item.revision,
        item.quantity,
        currency,
        usable.length,
        [...new Set(usable.map((entry) => supplierName(entry.quote.supplierId)))].join("; "),
        lowest ? `${supplierName(lowest.quote.supplierId)} ${lowest.quote.quoteNumber}` : "",
        lowest?.cost.total ?? "",
        quote ? `${supplierName(quote.supplierId)} ${quote.quoteNumber}` : "",
        cost?.total ?? "",
        !quote || !lowest || !cost
          ? ""
          : lowest.quote.id === quote.id || Number(lowest.cost.total) >= Number(cost.total)
            ? "Yes"
            : "No",
      ]);
    }
    put(`${dir}/01_COST_BUILDUP.csv`, csvDocument(rows));
    const buy = bom.items.filter((item) => item.sourceType === "BUY");
    put(
      `${dir}/00_BOM_SUMMARY.html`,
      htmlPage(
        `${bom.number} summary`,
        `<h1>${esc(bom.number)} ${esc(bom.name)}</h1><p class="muted">Version ${bom.version}, status ${esc(bom.status)}</p>${table(
          ["Measure", "Value"],
          [
            ["Lines", bom.items.length],
            ["Buy lines", buy.length],
            ["Buy lines with a usable price", buy.filter((item) => item.selectedCost).length],
            [
              "Material total",
              bom.materialTotal === null || bom.currency === "MIXED"
                ? "Not available (no price, or mixed currencies)"
                : `${bom.materialTotal} ${bom.currency ?? ""}`,
            ],
            ["Quote coverage", `${bom.quoteCoverage}%`],
            ["Historical coverage", `${bom.historicalCoverage}%`],
            ["Assigned to", bom.assigneeName ?? "Unassigned"],
            ["Last edited by", bom.lastEditedByName ?? ""],
            ["Last change", bom.updatedAt],
          ],
        )}`,
      ),
    );
  });
  put(`${folder(6)}/01_PRICE_ANALYSIS_BY_LINE.csv`, csvDocument(analysis));
  put(`${folder(6)}/02_SOLE_SINGLE_AND_DIRECTED_SOURCES.csv`, csvDocument(restricted));
  put(`${folder(3)}/02_COMPETITION_BY_LINE.csv`, csvDocument(competition));

  // 03 RFQs
  put(
    `${folder(3)}/01_RFQ_LOG.csv`,
    csvDocument([
      [
        "RFQ",
        "Status",
        "Created",
        "Created by",
        "Responses due",
        "Validity requested through",
        "Part",
        "Rev",
        "Quality clauses",
        "Quantities",
        "Suppliers asked",
        "BOM lines in this proposal",
      ],
      ...snapshot.rfqs.flatMap((rfq) =>
        rfq.items.map((item) => [
          rfq.number,
          rfq.status,
          rfq.createdAt,
          users.get(rfq.createdById) ?? "",
          rfq.responseDueDate,
          rfq.requestedValidThrough,
          item.partNumber,
          item.revision,
          item.qualityClauses.join("; "),
          item.quantities.join("; "),
          item.supplierIds.map(supplierName).join("; "),
          item.bomItemIds
            .map((id) => lineLabel.get(id))
            .filter(Boolean)
            .join("; "),
        ]),
      ),
    ]),
  );

  // 04 Quotes, 05 LTAs and historical prices
  const quoteRows: unknown[][] = [
    [
      "Price record",
      "Record ID",
      "Kind",
      "Supplier",
      "Part",
      "Rev",
      "Quality clauses",
      "Date on document",
      "Received from supplier",
      "Entered in workbench",
      "Entered by",
      "Valid through",
      "Currency",
      "MOQ",
      "Lead time days",
      "Price tiers",
      "NRE",
      "Tooling",
      "Packaging",
      "Freight",
      "Other",
      "Pack quantity",
      "Pack price",
      "Tariff each",
      "Base",
      "PCB",
      "Solder",
      "Stencils",
      "Wave/router",
      "Pallet",
      "Evidence reference",
      "Selected on",
    ],
  ];
  let placeholders = 0;
  const placeholderLimit = 5000;
  const quoteFolder = (quote: Quote) => (quote.kind === "QUOTE" ? folder(4) : folder(5));
  for (const quote of snapshot.quotes) {
    const supplier = supplierName(quote.supplierId);
    const used = usedOn.get(quote.id) ?? [];
    quoteRows.push([
      quote.quoteNumber,
      quote.id,
      quote.kind,
      supplier,
      quote.partNumber,
      quote.revision,
      quote.qualityClauses.join("; "),
      quote.issuedDate ?? "",
      quote.supplierReceivedOn ?? "",
      quote.receivedAt,
      users.get(quote.createdById) ?? "",
      quote.validThrough,
      quote.currency,
      quote.moq,
      quote.leadTimeDays,
      quote.tiers.map((tier) => `${tier.min}-${tier.max ?? "up"} @ ${tier.unitPrice}`).join("; "),
      quote.nre,
      quote.tooling,
      quote.packaging,
      quote.freight,
      quote.otherCharges,
      quote.packQuantity ?? "",
      quote.packCost ?? "",
      quote.tariffEach ?? "0",
      quote.base ?? "0",
      quote.pcb ?? "0",
      quote.solder ?? "0",
      quote.stencils ?? "0",
      quote.waveRouter ?? "0",
      quote.pallet ?? "0",
      quote.evidenceReference,
      used.join("; "),
    ]);
    const name = `${safeName(supplier, 40)}/${safeName(`${quote.quoteNumber}__${quote.partNumber}_${quote.revision}`, 80)}__${quote.id.slice(-6)}__MISSING.txt`;
    evidence.push([
      `${quote.kind === "QUOTE" ? "Quote" : quote.kind === "LTA" ? "LTA price" : "Historical price"} ${quote.quoteNumber}`,
      quote.kind,
      supplier,
      quote.evidenceReference,
      used.join("; "),
      `${quoteFolder(quote)}/${name}`,
      notInPackage,
    ]);
    if (placeholders < placeholderLimit) {
      placeholders += 1;
      put(
        `${quoteFolder(quote)}/${name}`,
        [
          "ORIGINAL DOCUMENT NOT INCLUDED",
          "",
          `This placeholder stands where the original ${quote.kind === "QUOTE" ? "supplier quote" : quote.kind === "LTA" ? "agreement price" : "historical price record"} belongs.`,
          "The workbench does not store documents. File the original here, or note where it is kept.",
          "",
          `Price record:        ${quote.quoteNumber}`,
          `Supplier:            ${supplier}`,
          `Part and revision:   ${quote.partNumber} rev ${quote.revision}`,
          `Date on document:    ${quote.issuedDate ?? "not recorded"}`,
          `Received:            ${quote.supplierReceivedOn ?? "not recorded"}`,
          `Valid through:       ${quote.validThrough}`,
          `Recorded reference:  ${quote.evidenceReference || "none recorded"}`,
          `Selected on:         ${used.join(", ") || "not selected"}`,
        ].join("\r\n"),
      );
    }
  }
  put(`${folder(4)}/01_QUOTE_LOG.csv`, csvDocument(quoteRows));
  put(
    `${folder(5)}/01_LTA_REGISTER.csv`,
    csvDocument([
      ["Supplier", "Parts covered", "Signed", "Ends", "Signed agreement filed at", "Used on"],
      ...snapshot.agreements.map((row) => [
        row.supplier,
        row.partNumbers.join("; "),
        row.signedDate,
        row.expiresDate ?? "No end date recorded",
        row.fileRef || "Not recorded",
        snapshot.quotes
          .filter((quote) => quote.agreementId === row.id)
          .flatMap((quote) => usedOn.get(quote.id) ?? [])
          .join("; "),
      ]),
    ]),
  );
  for (const row of snapshot.agreements)
    if (row.fileRef)
      evidence.push([
        `Signed LTA, ${row.supplier}`,
        "LTA",
        row.supplier,
        row.fileRef,
        "",
        folder(5),
        notInPackage,
      ]);
    else
      missing.push([
        `Signed LTA, ${row.supplier}`,
        "Supports every price taken from the agreement",
        folder(5),
        "",
      ]);
  put(
    `${folder(5)}/02_HISTORICAL_PRICES.csv`,
    csvDocument([
      [
        "Price record",
        "Supplier",
        "Part",
        "Rev",
        "Price date",
        "Earlier price found reasonable in",
        "Selected on",
      ],
      ...snapshot.quotes
        .filter((quote) => quote.kind === "HISTORICAL")
        .map((quote) => [
          quote.quoteNumber,
          supplierName(quote.supplierId),
          quote.partNumber,
          quote.revision,
          quote.validThrough,
          quote.priorReasonablenessReference || "MISSING",
          (usedOn.get(quote.id) ?? []).join("; "),
        ]),
    ]),
  );

  // 07 Suppliers
  put(
    `${folder(7)}/01_SUPPLIER_REGISTER.csv`,
    csvDocument([
      [
        "Supplier",
        "Eligibility",
        "Eligibility evidence",
        "Exclusion check",
        "Checked on",
        "Exclusion record",
        "Business size",
        "Socioeconomic status",
        "Status source",
        "Status checked on",
        "UEI",
        "NAICS",
        "Commodity codes",
      ],
      ...snapshot.suppliers.map((row) => [
        row.name,
        row.eligibility,
        row.evidenceNote,
        row.exclusionResult,
        row.exclusionCheckedOn ?? "",
        row.exclusionReference,
        row.businessSize,
        row.socioeconomic.map((value) => SOCIOECONOMIC_LABELS[value]).join("; "),
        row.statusSource,
        row.statusVerifiedOn ?? "",
        row.uei,
        row.naics,
        row.commodityCodes.join("; "),
      ]),
    ]),
  );
  for (const row of snapshot.suppliers)
    if (row.exclusionResult !== "NOT_CHECKED" && row.exclusionReference)
      evidence.push([
        `Exclusion search, ${row.name}`,
        "SAM.gov",
        row.name,
        row.exclusionReference,
        "",
        folder(7),
        notInPackage,
      ]);
    else
      missing.push([
        `Exclusion search, ${row.name}`,
        "Shows the supplier was not excluded (FAR 9.405)",
        folder(7),
        row.exclusionReference,
      ]);

  // 08 Small business plan
  snapshot.boms.forEach((bom, index) => {
    const dir = `${folder(8)}/${pad(index + 1)}_${safeName(bom.number, 40)}`;
    const plan = buildSmallBusinessPlan({
      items: bom.items,
      quotes: snapshot.quotes,
      suppliers: snapshot.suppliers,
      groups: snapshot.commodityGroups,
      proposalAmount: bom.proposalAmount,
      today: proposal.pricingAsOf ?? day,
    });
    const tables = [goalsTable(plan, DEFAULT_TITLE), typesTable(plan, DEFAULT_TITLE)];
    put(
      `${dir}/01_SUBCONTRACTING_GOALS.docx`,
      plansDocx(
        tables,
        `${proposal.number} ${bom.number} small business subcontracting plan`,
        `From ${bom.number} version ${bom.version}, ${stamp}.`,
        at,
      ),
    );
    put(`${dir}/02_SUBCONTRACTING_GOALS.csv`, tablesCsv(tables));
    put(
      `${dir}/03_LINES_COUNTED.csv`,
      csvDocument([
        [
          "Line",
          "Part",
          "Commodity code",
          "Group",
          "Supplier",
          "Amount",
          ...PLAN_COLUMNS.map((column) => COLUMN_HEADINGS[column]),
        ],
        ...plan.lines.map((line) => [
          bom.positions[line.itemId],
          line.partNumber,
          line.commodityCode,
          line.group,
          supplierName(line.supplierId),
          `${line.amount / 100n}.${String(line.amount % 100n).padStart(2, "0")}`,
          ...PLAN_COLUMNS.map((column) => (line.credit[column] ? "Yes" : "")),
        ]),
      ]),
    );
    put(
      `${dir}/04_COUNTING_RULES.txt`,
      [
        "COUNTING RULES USED",
        "Dollars are the selected extended cost of each priced Buy line in U.S. dollars. Make lines are not subcontracted.",
        "Large plus small is 100% of subcontracted dollars. Socioeconomic categories overlap, so they are not added up.",
        "A supplier with unknown size is counted as large. SDVOSB dollars also count as VOSB.",
        "ANC and Indian tribe subcontracts count as small and SDB (FAR 19.703).",
        ...plan.issues.map((issue) => `- ${issue.message}`),
      ].join("\r\n"),
    );
  });
  put(
    `${folder(8)}/00_COMMODITY_GROUPS.csv`,
    csvDocument([
      ["Group", "Commodity codes", "Last changed", "By"],
      ...snapshot.commodityGroups.map((group) => [
        group.name,
        group.codes.join("; "),
        group.updatedAt,
        group.updatedBy ?? "",
      ]),
    ]),
  );

  // 09 Reviews and history
  put(
    `${folder(9)}/01_REVIEWS_AND_APPROVALS.csv`,
    csvDocument([
      [
        "BOM",
        "BOM version reviewed",
        "Current BOM version",
        "Status",
        "Requested by",
        "Reviewer",
        "Requested",
        "Decided",
        "Notes",
      ],
      ...snapshot.reviews.map((review) => {
        const bom = snapshot.boms.find((row) => row.id === review.bomId);
        return [
          bom?.number ?? review.bomId,
          review.bomVersion,
          bom?.version ?? "",
          review.status,
          review.requestedByName ?? "",
          review.reviewerName ?? "",
          review.createdAt,
          review.decidedAt ?? "",
          review.notes,
        ];
      }),
    ]),
  );
  put(
    `${folder(9)}/02_CHANGE_HISTORY.csv`,
    csvDocument([
      ["When", "Who", "Action", "Record type", "Record", "Reason", "Before", "After"],
      ...snapshot.audit.map((entry) => [
        entry.at,
        entry.actor,
        entry.action,
        entry.entityType,
        lineLabel.get(entry.entityId) ?? entry.entityId,
        entry.reason,
        entry.before == null ? "" : JSON.stringify(entry.before),
        entry.after == null ? "" : JSON.stringify(entry.after),
      ]),
    ]),
  );

  // 10 Pricing cutoff
  const timeline: [string, string, string][] = [];
  if (proposal.kickoffDate) timeline.push([proposal.kickoffDate, "Kickoff", ""]);
  for (const rfq of snapshot.rfqs)
    timeline.push([
      rfq.createdAt.slice(0, 10),
      `RFQ ${rfq.number} created`,
      `responses due ${rfq.responseDueDate}`,
    ]);
  for (const quote of snapshot.quotes)
    if (quote.kind === "QUOTE")
      timeline.push([
        quote.supplierReceivedOn ?? quote.receivedAt.slice(0, 10),
        `Quote ${quote.quoteNumber} received`,
        supplierName(quote.supplierId),
      ]);
  if (proposal.pricingAsOf)
    timeline.push([proposal.pricingAsOf, "PRICING AS OF", "Prices frozen for the proposal"]);
  if (proposal.submittedOn)
    timeline.push([proposal.submittedOn, "PROPOSAL SUBMITTED", proposal.submissionReference]);
  for (const review of snapshot.reviews)
    if (review.decidedAt)
      timeline.push([
        review.decidedAt.slice(0, 10),
        `Review ${review.status.toLowerCase()}`,
        review.reviewerName ?? "",
      ]);
  timeline.sort((a, b) => a[0].localeCompare(b[0]));
  put(
    `${folder(10)}/01_PRICING_TIMELINE.csv`,
    csvDocument([["Date", "Event", "Detail"], ...timeline]),
  );
  const late = proposal.pricingAsOf
    ? snapshot.quotes.filter(
        (quote) =>
          quote.kind === "QUOTE" &&
          (quote.supplierReceivedOn ?? quote.receivedAt.slice(0, 10)) > proposal.pricingAsOf!,
      )
    : [];
  put(
    `${folder(10)}/02_RECEIVED_AFTER_PRICING_DATE.csv`,
    csvDocument([
      ["Quote", "Supplier", "Part", "Received", "Selected on"],
      ...late.map((quote) => [
        quote.quoteNumber,
        supplierName(quote.supplierId),
        `${quote.partNumber} rev ${quote.revision}`,
        quote.supplierReceivedOn ?? quote.receivedAt.slice(0, 10),
        (usedOn.get(quote.id) ?? []).join("; "),
      ]),
    ]),
  );
  put(
    `${folder(10)}/00_README.txt`,
    proposal.pricingAsOf
      ? `Pricing was frozen as of ${proposal.pricingAsOf}. ${late.length} quote${late.length === 1 ? " was" : "s were"} received after that date and ${late.length === 1 ? "is" : "are"} listed in 02_RECEIVED_AFTER_PRICING_DATE.csv. Record how each was handled (an update or a sweep).`
      : "No pricing date was set, so quote validity in this package was checked against the date the package was made. Set Pricing as of on the proposal.",
  );

  // 00 Index
  const idx = folder(0);
  const counts = `${state.blockers} blockers, ${state.warnings} questions, ${state.info} notes`;
  const areaCounts = [...new Set(findings.map((finding) => finding.area))].map((area) => [
    area,
    findings.filter((row) => row.area === area && row.severity === "blocker").length,
    findings.filter((row) => row.area === area && row.severity === "warning").length,
    findings.filter((row) => row.area === area && row.severity === "info").length,
  ]);
  const findingRows = (rows: Finding[]) =>
    rows.map((row) => [
      SEVERITY_TEXT[row.severity],
      row.check,
      row.area,
      row.bom ?? "",
      row.line ?? "",
      row.part ?? "",
      row.message,
      row.basis,
    ]);
  put(
    `${idx}/03_FINDINGS.csv`,
    csvDocument([
      ["Severity", "Check", "Area", "BOM", "Line", "Part", "Finding", "Basis"],
      ...findingRows(findings),
    ]),
  );
  put(`${idx}/04_EVIDENCE_INDEX.csv`, csvDocument(evidence));
  put(`${idx}/05_MISSING_EVIDENCE.csv`, csvDocument(missing));
  put(`${idx}/06_AUDIT_RULES.json`, JSON.stringify(rules, null, 2));
  const shown = 500;
  put(
    `${idx}/02_READINESS_CHECKLIST.html`,
    htmlPage(
      `${proposal.number} readiness checklist`,
      `<h1>Readiness checklist</h1><p><span class="state">${esc(READINESS_TEXT[state.state])}</span></p>
<p>${counts}. Pricing checked as of ${esc(proposal.pricingAsOf ?? `${day} (snapshot date: no pricing date set)`)}.</p>
<p class="muted">Blockers are what the submission needs. Questions are what an evaluator may ask. Notes include award-time items.</p>
<h2>By area</h2>${table(["Area", "Blockers", "Questions", "Notes"], areaCounts)}
<h2>Findings</h2>${table(["Severity", "Check", "Area", "BOM", "Line", "Part", "Finding", "Basis"], findingRows(findings.slice(0, shown)))}
${findings.length > shown ? `<p class="muted">The first ${shown} of ${findings.length} findings are shown. All of them are in 03_FINDINGS.csv.</p>` : ""}
<p class="muted">A passed check means the record is present and consistent. Whether the reasoning in it is adequate is for the reviewer and the auditor to judge.</p>`,
    ),
  );
  const readme = [
    `AUDIT PACKAGE: ${proposal.number} ${proposal.name}`,
    `Made ${stamp} by ${snapshot.generatedBy.name} (${snapshot.generatedBy.role.toLowerCase()}).`,
    `Proposal version ${proposal.version}. ${snapshot.boms.map((bom) => `${bom.number} version ${bom.version}`).join(", ") || "No BOMs"}.`,
    `Readiness: ${READINESS_TEXT[state.state]} (${counts}).`,
    "",
    "WHAT THIS IS",
    "The proposal's pricing records from the B&P Workbench, organized in the order an auditor usually asks for them.",
    "It holds records, not original documents. Where an original belongs, a placeholder file ending in __MISSING.txt",
    "says what it is and where it is recorded as kept. A placeholder never means the document is in this package.",
    "This package is an internal organizing aid. It is not an approval, a certification or a government finding of adequacy.",
    "",
    "FOLDERS",
    ...PACKAGE_FOLDERS.map(([name, text]) => `${name}  ${text}`),
    "",
    "LIMITS",
    ...snapshot.limits.map((text) => `- ${text}`),
    ...(snapshot.quotes.length > placeholderLimit
      ? [
          `- Placeholders were made for the first ${placeholderLimit} of ${snapshot.quotes.length} price records. All of them are in the quote log and evidence index.`,
        ]
      : []),
    "",
    "CHECKING THE PACKAGE",
    "07_MANIFEST.json lists the SHA-256 digest of every other file. A changed file will not match its digest.",
  ].join("\r\n");
  put(`${idx}/00_README.txt`, readme);
  const fileList = files.map((entry) => entry.path.slice(root.length + 1)).sort();
  put(
    `${idx}/01_PACKAGE_INDEX.html`,
    htmlPage(
      `${proposal.number} audit package`,
      `<h1>${esc(proposal.number)} audit package</h1><p class="muted">Made ${esc(stamp)} by ${esc(snapshot.generatedBy.name)}. ${snapshot.scope === "COMPLETE" ? "Complete change history." : "Working package: change history limited to the preparer's own actions."}</p>
<p><span class="state">${esc(READINESS_TEXT[state.state])}</span> ${counts}.</p>
<h2>Folders</h2>${table(
        ["Folder", "What is in it", "Files"],
        PACKAGE_FOLDERS.map(([name, text]) => [
          name,
          text,
          fileList.filter((path) => path.startsWith(`${name}/`)).length,
        ]),
      )}
<h2>Limits</h2><ul>${snapshot.limits.map((text) => `<li>${esc(text)}</li>`).join("")}</ul>
<h2>Every file</h2>${table(
        ["Path"],
        fileList.map((path) => [path]),
      )}`,
    ),
  );
  const manifest = {
    package: root,
    proposal: { id: proposal.id, number: proposal.number, version: proposal.version },
    boms: snapshot.boms.map((bom) => ({ id: bom.id, number: bom.number, version: bom.version })),
    generatedAt: snapshot.generatedAt,
    generatedBy: snapshot.generatedBy,
    scope: snapshot.scope,
    rulesVersion: rules.rulesVersion,
    readiness: state,
    files: await Promise.all(
      files.map(async (entry) => {
        const data = bytes(entry.data);
        return {
          path: entry.path.slice(root.length + 1),
          bytes: data.length,
          sha256: await sha256(data),
        };
      }),
    ),
  };
  put(`${idx}/07_MANIFEST.json`, JSON.stringify(manifest, null, 2));
  return { name: `${root}.zip`, zip: createZip(files), findings, files: files.length };
}
