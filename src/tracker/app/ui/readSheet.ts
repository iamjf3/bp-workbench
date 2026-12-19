/** Reading spreadsheets in the browser. The file itself is never uploaded or kept. */

export type Sheet = { name: string; rows: string[][] };

/** Excel cells → text the importers understand. Dates become YYYY-MM-DD. */
function cellText(v: unknown): string {
  if (v == null) return '';
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : v.toISOString().slice(0, 10);
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  return String(v);
}

/** Every sheet that has data. */
export async function readWorkbook(f: File): Promise<Sheet[]> {
  const { default: readExcelFile } = await import('read-excel-file/browser');
  const sheets = await readExcelFile(f);
  return sheets.map((s) => ({ name: s.sheet, rows: s.data.map((r) => r.map(cellText)) })).filter((s) => s.rows.some((r) => r.some((c) => c.trim())));
}

export const isWorkbook = (f: File) => /\.(xlsx|xlsm)$/i.test(f.name);
