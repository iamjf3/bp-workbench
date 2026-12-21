import type {
  PartMatch,
  PoPrice,
  SourceBom,
  SourceBomLine,
  SourceSupplier,
} from "@/shared/dataSources";

// The first group mirrors scripts/demo-data.ts without importing its database setup.
const catalog = {
  "DEMO-H2210-04": ["Wire harness, brake control, 14-way", "C"],
  "DEMO-C3150-12P": ["Circular connector, 12-pin, bayonet"],
  "DEMO-B0417-A": ["Harness mounting bracket, 6061-T6"],
  "DEMO-F1032-08": ["Pan head screw, #10-32 x 1/2, stainless"],
  "DEMO-H4471-02": ["Shielded display cable, 3 m"],
  "DEMO-C2208-19S": ["Rectangular connector, 19-socket"],
  "DEMO-A9001": ["Cable set final assembly and test (in house)"],
  "DEMO-E5520-01": ["Enclosure housing, machined aluminum", "B"],
  "DEMO-P7310-C": ["Sensor interface board, 6-layer"],
  "DEMO-F0440-06": ["Captive panel screw, M4"],
  "DEMO-S1120": ["Enclosure gasket, silicone"],
  "DEMO-N6620": ["Antenna base, coaxial, ruggedized"],
  "DEMO-H6630-10": ["Coax jumper, 1 m"],
  "DEMO-J8810-A": ["Pressure-rated junction box, titanium"],
  "DEMO-C8820-08": ["Wet-mate underwater connector, 8-pin"],
  "DEMO-P9050-F": ["Power distribution board assembly, flight"],
  "DEMO-C9060-25": ["Micro-D connector, 25-pin"],
  "DEMO-T9070": ["Thermal interface pad, 2 mm"],
  "DEMO-B8100": ["Bracket set kitting (in house)"],
  "DEMO-B8110": ["Line support bracket subassembly (in house)"],
  "DEMO-B8101": ["Line support bracket, stainless"],
  "DEMO-B8103": ["Blind rivet, 1/8 in, monel"],
  "DEMO-B8102": ["Cushioned P-clamp, 3/8 in"],
  "DEMO-B8104": ["Kit bag, antistatic, resealable"],
  "DEMO-F2501-16": ["Hex bolt, 5/16-18 x 1, cadmium plated"],
  "DEMO-F2502-16": ["Self-locking nut, 5/16-18"],
  "DEMO-F2503-16": ["Flat washer, 5/16, stainless"],
  "DEMO-K2500": ["Fastener kit, bagged and labeled (in house)"],
  "DEMO-H1010-30": ["Armored telemetry cable, 30 m"],
  "DEMO-C1011-04": ["Field connector, 4-pin"],
  "DEMO-R5000": ["Pump sensor cable assembly (in house)"],
  "DEMO-R5001": ["Mineral-insulated sensor cable, 12 m"],
  "DEMO-R5002": ["Hermetic connector, 6-pin"],
  "DEMO-R5003": ["Cable clamp, stainless"],

  "DEMO-A4100": ["Sensor housing assembly"],
  "DEMO-A4110": ["Sensor carrier assembly"],
  "DEMO-B4111": ["Board support rail, aluminum"],
  "DEMO-E4112": ["Sensor cover, vented"],
  "DEMO-F4113": ["Threaded standoff, M4 x 10 mm"],
  "DEMO-S4114": ["Sensor window seal, silicone"],
  "DEMO-C4115": ["Panel receptacle, 10-pin"],
  "DEMO-A4200": ["Cable harness kit"],
  "DEMO-A4210": ["Shielded harness branch"],
  "DEMO-H4211": ["Twisted pair cable, 22 AWG"],
  "DEMO-C4212": ["Crimp contact, gold plated"],
  "DEMO-C4213": ["Connector backshell, right angle"],
  "DEMO-T4214": ["Heat shrink sleeve, 12 mm"],
  "DEMO-K4215": ["Harness identification label"],
  "DEMO-A4300": ["Valve actuator assembly"],
  "DEMO-A4310": ["Actuator drive assembly"],
  "DEMO-E4311": ["Drive housing, cast aluminum"],
  "DEMO-M4312": ["Gear motor, 24 VDC"],
  "DEMO-M4313": ["Drive shaft, stainless"],
  "DEMO-M4314": ["Ball bearing, 10 mm bore"],
  "DEMO-S4315": ["Rotary shaft seal"],
  "DEMO-T4316": ["Limit switch, sealed"],
  "DEMO-B4317": ["Valve mounting flange"],
  "DEMO-F4318": ["Socket head screw, M6 x 20 mm"],
  "DEMO-P4319": ["Motor control board, 4-layer", "B"],
  "DEMO-P4321": ["Bare board, motor control, 4-layer", "B"],
  "DEMO-U4322": ["Motor driver, full bridge"],
} satisfies Record<`DEMO-${string}`, [description: string, revision?: string]>;

type Part = keyof typeof catalog;
function match(partNumber: Part): PartMatch {
  const [description, revision = "A"] = catalog[partNumber];
  return { partNumber, description, revision };
}

/** Each part with what the BOMs say about it, so a line added by hand is filled in too. */
let parts: PartMatch[] | null = null;
function allParts() {
  if (parts) return parts;
  const known = new Map(
    [...structures.values()].flat().map((line) => {
      const { parentPartNumber: _parent, quantityPer: _per, ...details } = line;
      void _parent;
      void _per;
      return [line.partNumber, details] as const;
    }),
  );
  return (parts = (Object.keys(catalog) as Part[]).map((part) => known.get(part) ?? match(part)));
}

export function demoParts(query: string, limit: number): PartMatch[] {
  const term = query.toUpperCase();
  const prefix: PartMatch[] = [];
  const contains: PartMatch[] = [];
  const descriptions: PartMatch[] = [];
  for (const item of allParts()) {
    if (item.partNumber.startsWith(term)) prefix.push(item);
    else if (item.partNumber.includes(term)) contains.push(item);
    else if (item.description.toUpperCase().includes(term)) descriptions.push(item);
  }
  return [...prefix, ...contains, ...descriptions].slice(0, limit);
}

function make(part: Part, parent: Part | null = null, quantityPer = "1"): SourceBomLine {
  return { ...match(part), parentPartNumber: parent, quantityPer, makeBuy: "MAKE" };
}

/** The quality clauses the demo ERP puts on each commodity. */
const CLAUSES: Record<string, string[]> = {
  CCA: ["QC-DEMO-CCA", "QC-DEMO-COC"],
  MACH: ["QC-DEMO-FAI", "QC-DEMO-MATCERT"],
  FAST: ["QC-DEMO-COC", "QC-DEMO-DFARS"],
  CONN: ["QC-DEMO-COC"],
  CABLE: ["QC-DEMO-COC"],
  ELEC: ["QC-DEMO-COC", "QC-DEMO-AUTH"],
  SEAL: ["QC-DEMO-COC", "QC-DEMO-SHELF"],
};
function buy(
  part: Part,
  parent: Part,
  quantityPer: string,
  commodityCode: string,
  more: Partial<SourceBomLine> = {},
): SourceBomLine {
  return {
    ...match(part),
    parentPartNumber: parent,
    quantityPer,
    makeBuy: "BUY",
    commodityCode,
    qualityClauses: CLAUSES[commodityCode] ?? [],
    ...more,
  };
}

// Quantities are per parent. The seeded proposal lots contain 150 kits and 6 assemblies.
const structures = new Map<string, SourceBomLine[]>([
  [
    "DEMO-B8100",
    [
      make("DEMO-B8100"),
      make("DEMO-B8110", "DEMO-B8100", "2"),
      buy("DEMO-B8101", "DEMO-B8110", "1", "MACH"),
      buy("DEMO-B8103", "DEMO-B8110", "4", "FAST"),
      buy("DEMO-B8102", "DEMO-B8100", "4", "FAST"),
      buy("DEMO-B8104", "DEMO-B8100", "1", "PLAS"),
    ],
  ],
  [
    "DEMO-R5000",
    [
      make("DEMO-R5000"),
      buy("DEMO-R5001", "DEMO-R5000", "1", "CABLE"),
      buy("DEMO-R5002", "DEMO-R5000", "2", "CONN"),
      buy("DEMO-R5003", "DEMO-R5000", "4", "FAST"),
    ],
  ],
  [
    "DEMO-A4100",
    [
      make("DEMO-A4100"),
      make("DEMO-A4110", "DEMO-A4100"),
      buy("DEMO-P7310-C", "DEMO-A4110", "1", "CCA"),
      buy("DEMO-B4111", "DEMO-A4110", "2", "MACH"),
      buy("DEMO-F4113", "DEMO-A4110", "4", "FAST"),
      buy("DEMO-E5520-01", "DEMO-A4100", "1", "MACH"),
      buy("DEMO-E4112", "DEMO-A4100", "1", "ENCL"),
      buy("DEMO-S4114", "DEMO-A4100", "1", "SEAL"),
      buy("DEMO-C4115", "DEMO-A4100", "1", "CONN"),
      buy("DEMO-F0440-06", "DEMO-A4100", "6", "FAST"),
    ],
  ],
  [
    "DEMO-A4200",
    [
      make("DEMO-A4200"),
      make("DEMO-A4210", "DEMO-A4200", "2"),
      buy("DEMO-H4211", "DEMO-A4210", "3", "CABLE"),
      buy("DEMO-C3150-12P", "DEMO-A4210", "1", "CONN"),
      buy("DEMO-C4212", "DEMO-A4210", "12", "CONN"),
      buy("DEMO-C4213", "DEMO-A4210", "1", "CONN"),
      buy("DEMO-T4214", "DEMO-A4210", "2", "PLAS"),
      buy("DEMO-K4215", "DEMO-A4200", "2", "PACK"),
      buy("DEMO-B0417-A", "DEMO-A4200", "1", "MACH"),
      buy("DEMO-B8104", "DEMO-A4200", "1", "PLAS"),
    ],
  ],
  [
    "DEMO-A4300",
    [
      make("DEMO-A4300"),
      // Coded Buy with parts of its own, and only the motor has ever been bought: buy the parts.
      buy("DEMO-A4310", "DEMO-A4300", "1", "ELEC"),
      make("DEMO-E4311", "DEMO-A4310"),
      buy("DEMO-M4312", "DEMO-A4310", "1", "ELEC", {
        manufacturer: "Demo Motorworks",
        manufacturerPartNumber: "DM-24-120",
      }),
      buy("DEMO-M4313", "DEMO-A4310", "1", "MACH"),
      buy("DEMO-M4314", "DEMO-A4310", "2", "MACH"),
      buy("DEMO-S4315", "DEMO-A4310", "2", "SEAL"),
      buy("DEMO-T4316", "DEMO-A4300", "2", "ELEC"),
      buy("DEMO-B4317", "DEMO-A4300", "1", "MACH"),
      buy("DEMO-F4318", "DEMO-A4300", "4", "FAST"),
      // A Buy inside a Buy: the board has always been bought finished, so its parts aren't quoted.
      buy("DEMO-P4319", "DEMO-A4300", "1", "CCA"),
      make("DEMO-P4321", "DEMO-P4319"),
      buy("DEMO-U4322", "DEMO-P4319", "2", "ELEC", {
        manufacturer: "Demo Semiconductor",
        manufacturerPartNumber: "DS-FB4322",
      }),
    ],
  ],
]);

export function demoBom(part: string, revision?: string): SourceBom | null {
  const lines = structures.get(part.toUpperCase());
  if (!lines || (revision && lines[0].revision !== revision.toUpperCase())) return null;
  const { partNumber, description } = lines[0];
  return { partNumber, description, revision: lines[0].revision, lines };
}

const purchases: [Part, string, string, string, string][] = [
  // Part, supplier, quantity, previous price, most recent price.
  ["DEMO-H2210-04", "Demo Brightline Cable & Harness", "40", "45.80", "47.10"],
  ["DEMO-C3150-12P", "Demo Lakeshore Connector Co.", "120", "16.70", "17.25"],
  ["DEMO-B0417-A", "Demo Ridgeway Precision Machining", "50", "21.15", "22.10"],
  ["DEMO-F1032-08", "Demo Northgate Fastener Supply", "500", "0.12", "0.13"],
  ["DEMO-E5520-01", "Demo Ridgeway Precision Machining", "25", "132.00", "139.00"],
  ["DEMO-P7310-C", "Demo Coppervale Circuits", "30", "88.90", "85.25"],
  ["DEMO-F0440-06", "Demo Northgate Fastener Supply", "200", "0.75", "0.79"],
  ["DEMO-S1120", "Demo Granite Seal & Gasket", "60", "3.40", "3.50"],
  ["DEMO-H6630-10", "Demo Brightline Cable & Harness", "120", "14.18", "15.00"],
  ["DEMO-C8820-08", "Demo Lakeshore Connector Co.", "16", "242.00", "251.25"],
  ["DEMO-B8101", "Demo Ridgeway Precision Machining", "300", "7.20", "7.45"],
  ["DEMO-B8103", "Demo Northgate Fastener Supply", "1500", "0.09", "0.11"],
  ["DEMO-F2503-16", "Demo Northgate Fastener Supply", "1000", "0.04", "0.05"],
  ["DEMO-H4211", "Demo Brightline Cable & Harness", "100", "1.90", "2.15"],
  ["DEMO-M4312", "Demo Pinecrest Electronics Distribution", "25", "74.00", "72.50"],
  ["DEMO-P4319", "Demo Coppervale Circuits", "20", "164.00", "171.50"],
];

export function demoPoHistory(part: string): PoPrice[] {
  const number = part.toUpperCase();
  const index = purchases.findIndex(([key]) => key === number);
  if (index < 0) return [];
  const [, supplier, quantity, ...prices] = purchases[index];
  const now = Date.now();
  return prices.map((unitPrice, i) => {
    const serial = 20417 + index * 2 + i;
    const daysAgo = (i === 0 ? 580 : 45) + index * 8;
    return {
      poNumber: `DEMO-PO-${serial}`,
      poLine: "10",
      poDate: new Date(now - daysAgo * 86_400_000).toISOString().slice(0, 10),
      supplier,
      quantity,
      unitPrice,
      currency: "USD",
      quoteFileUrl: null,
      quoteReference: `Demo quote DQ-${serial} (no file in demo)`,
    };
  });
}

/** Demo Tidewater Molded Plastics is left out on purpose: a supplier the ERP doesn't have. */
const supplierRows: [
  string,
  string,
  SourceSupplier["businessSize"],
  string[],
  SourceSupplier["status"],
  string?,
][] = [
  ["DEMO-V101", "Demo Brightline Cable & Harness", "SMALL", ["SDVOSB", "VOSB"], "OK"],
  ["DEMO-V102", "Demo Ridgeway Precision Machining", "SMALL", ["WOSB"], "OK"],
  ["DEMO-V103", "Demo Northgate Fastener Supply", "OTHER_THAN_SMALL", [], "OK"],
  ["DEMO-V104", "Demo Coppervale Circuits", "SMALL", ["HUBZONE"], "OK"],
  ["DEMO-V105", "Demo Lakeshore Connector Co.", "OTHER_THAN_SMALL", [], "OK"],
  ["DEMO-V106", "Demo Mesa Sheet Metal & Enclosures", "SMALL", ["SDB"], "OK"],
  ["DEMO-V107", "Demo Pinecrest Electronics Distribution", "OTHER_THAN_SMALL", [], "OK"],
  ["DEMO-V108", "Demo Harbor Crate & Pack", "SMALL", ["VOSB"], "OK"],
  ["DEMO-V109", "Demo Granite Seal & Gasket", "SMALL", ["ANC"], "HOLD", "Quality audit overdue"],
];
export const demoSuppliers = (): SourceSupplier[] =>
  supplierRows.map(([supplierId, name, businessSize, socioeconomic, status, holdReason = ""]) => ({
    supplierId,
    name,
    businessSize,
    socioeconomic,
    status,
    holdReason,
  }));
