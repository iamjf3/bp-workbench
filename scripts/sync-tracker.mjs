/**
 * Brings the B&P Proposal Tracker's screens and rules into the workbench.
 *
 *   node scripts/sync-tracker.mjs [--from ../bp-proposal-tracker] [--ref HEAD]
 *
 * Copies a committed version of the tracker into src/tracker/app and generates
 * src/tracker/tracker.css. Both are generated: change the tracker in its own repository and run
 * this again. Everything specific to the workbench lives beside them and is never overwritten.
 *
 * The tracker's demonstration data, browser storage, sign-in stand-in and contact details are left
 * out: the workbench has real accounts, a server and an empty database. The JF Concept mark is
 * served from public/brand, so the analytics PDF points there.
 */
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, posix, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import postcss from "postcss";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const from = resolve(root, arg("from", process.env.TRACKER_REPO || "../bp-proposal-tracker"));
const git = (...args) => execFileSync("git", ["-C", from, ...args], { maxBuffer: 1 << 28 });

if (!existsSync(join(from, ".git")))
  throw new Error(`No tracker repository at ${from}. Pass --from <path>.`);
const commit = git("rev-parse", arg("ref", "HEAD")).toString().trim();
const tmp = mkdtempSync(join(tmpdir(), "tracker-sync-"));
execFileSync("tar", ["-x", "-C", tmp], { input: git("archive", commit, "src", "LICENSE") });

/* ───────── Source ───────── */

const schemaVersion = readFileSync(join(tmp, "src/data/seed.ts"), "utf8").match(
  /SCHEMA_VERSION = (\d+)/,
)[1];

/** Exact replacements. Each must still match, so a tracker change can't silently break this. */
const PATCHES = {
  "App.tsx": [
    [`<a className="skip-link" href="#main">Skip to content</a>`, ""],
    [`<TopBar page={page} />`, `<TrackerToolbar />`],
    // The workbench already has the page's <main> and its navigation.
    [`<main id="main" className="main" key={page}>`, `<div className="main" key={page}>`],
    [`      </main>`, `      </div>`],
    [`      <BottomNav page={page} />\n`, ""],
    [`      <IdentityModal />\n`, ""],
    [/\/\*\*\n \* Phone navigation\.[\s\S]*?(?=function GlobalLayers)/, ""],
    [/\/\*\* Asks once per browser[\s\S]*?(?=function GlobalSearch)/, ""],
    [/\/\*\* Six labels don't fit[^\n]*\n[^\n]*\n/, ""],
    [
      "${name} · B&P Proposal Tracker` : 'B&P Proposal Tracker'",
      "${name} · B&P Workbench` : 'B&P Workbench'",
    ],
    [`setLocalUser, store, useData, useLocalUser, useStore`, `store, useData, useStore`],
    [`IconPlus, IconSearch, IconUndo, IconX`, `IconSearch, IconX`],
    [`Button, CategoryChip, Modal, Portal, cx`, `CategoryChip, Portal, cx`],
    [`import { SlideIndicator, useSlideIndicator } from './ui/slide';\n`, ""],
    [
      `import { Overview } from './pages/Overview';`,
      `import { Overview } from './pages/Overview';\nimport { TrackerToolbar } from '../tracker-toolbar';`,
    ],
  ],
  // The individual overview starts with the person signed in.
  "pages/Overview.tsx": [
    // The workbench header already shows today's date.
    [/\n        <div className="page-meta">\n          \{new Date\(today[\s\S]*?<\/div>/, ""],
    [`useData, useLocalUser, useRows, useToday`, `useData, useRows, useToday`],
    [
      `  const localUser = useLocalUser();\n  const me = L.activeEmployees.find((e) => e.displayName === localUser)?.id;`,
      `  const me = defaultOwner();`,
    ],
  ],
  "ui/primitives.tsx": [
    [`createPortal(children, document.body)`, `createPortal(children, portalHost())`],
  ],
  "state/store.ts": [
    [
      `import { generateSeed, SCHEMA_VERSION } from '../data/seed';\nimport { seedAgreements } from '../data/seedAgreements';\n`,
      "",
    ],
    [
      `type Listener = () => void;`,
      `const SCHEMA_VERSION = ${schemaVersion};\n\ntype Listener = () => void;`,
    ],
    // Without the server there is nothing to show. Never fall back to generated records.
    [
      /    let data: AppData \| null = null;\n    try \{[\s\S]*?ALL_COLLECTIONS\)\);\n    \}\n/,
      `    let data = await repo.load();\n    if (!data) throw new Error('The tracker data could not be loaded.');\n`,
    ],
    [/    \/\/ Workspaces from before LTAs existed[\s\S]*?\n    \}\n(?=  \})/, ""],
    [/\n  async resetDemo\(\) \{[\s\S]*?\n  \}\n/, ""],
    [/const ALL_COLLECTIONS: [^\n]*\n\n/, ""],
    // The next person to sign in must not inherit this one's undo history.
    [`    this.repo = repo;\n`, `    this.repo = repo;\n    this.undoStack = [];\n`],
    [/localStorage\.(get|set)Item\(USER_KEY/g, (m) => m.replace("localStorage", "sessionStorage")],
  ],
  // Only the interface: the workbench stores tracker data on its server.
  "data/repository.ts": [[/const UNSENT = [\s\S]*$/, ""]],
  "domain/defaults.ts": [
    [
      /export const DEFAULT_EMPLOYEES: Employee\[\] = \[[\s\S]*?\n\];/,
      `export const DEFAULT_EMPLOYEES: Employee[] = [];`,
    ],
    [
      /export const FIRST_UPDATE_NOTE[\s\S]*?\n\};\n\nexport const LTA_UPDATE_NOTE[\s\S]*?\n\};\n\n/,
      "",
    ],
    [`updateNotes: [MODULAR_UPDATE_NOTE, LTA_UPDATE_NOTE, FIRST_UPDATE_NOTE]`, `updateNotes: []`],
    [`simulatedUser: 'Demo User'`, `simulatedUser: ''`],
  ],
  "domain/normalize.ts": [
    [/\/\*\* The first sample LTAs listed[\s\S]*?\n\};\n\n/, ""],
    [
      /export function normalizeAgreement\(a: Agreement\): Agreement \{[\s\S]*?\n\}\n/,
      `export function normalizeAgreement(a: Agreement): Agreement {\n  return a;\n}\n`,
    ],
    [
      `import type { Agreement, AppData, Goal, LtaPerson,`,
      `import type { Agreement, AppData, Goal,`,
    ],
  ],
  "pages/Board.tsx": [
    [`{!employee.active && <span`, `{!employee.active && employee.id !== UNASSIGNED_ID && <span`],
  ],
  "pages/About.tsx": [
    [/<h2 id="about-what">[\s\S]*?(?=\n        <\/section>)/, `<AboutWorkbench />`],
    [`store, useData, useStore }`, `store, useData }`],
    [/  const shared = useStore[^\n]*\n/, ""],
  ],
  "pages/Configuration.tsx": [
    // People are accounts, so they are added and deactivated with the provisioning command.
    [
      /  const \[name, setName\] = useState\(''\);\n  const \[color, setColor\] = useState\(EMPLOYEE_SWATCHES\[3\]\);\n/,
      "",
    ],
    [/  const add = \(\) => \{\n    const full = name\.trim\(\);[\s\S]*?\n  \};\n(?=  return)/, ""],
    [/<CommitInput value=\{e\.fullName\}[^\n]*\/>/, `<span>{e.fullName}</span>`],
    [
      /\{e\.active \? \(\n\s*<Button[\s\S]*?Restore\n\s*<\/Button>\n\s*\)\}/,
      `<span className="muted small">{e.active ? 'Active' : 'Inactive'}</span>`,
    ],
    [/          const activeCount = [^\n]*\n/, ""],
    [
      /      <div className="add-row">\n        <ColorButton color=\{color\} swatches=\{EMPLOYEE_SWATCHES\}[\s\S]*?<\/div>\n/,
      "",
    ],
    [
      `Colors apply everywhere: board, avatars, every chart and legend. Archived employees keep their completed work in analytics.`,
      `People come from workbench accounts. Colors apply everywhere: board, avatars, every chart and legend. Inactive people keep their completed work in analytics.`,
    ],
    [/        <SettingRow title="Your name \(this browser\)"[\s\S]*?<\/SettingRow>\n/, ""],
    [/function DataSection\(\) \{[\s\S]*$/, (m) => dataSection(m)],
    [/        <SettingRow[^>]*title="Sample LTAs"[\s\S]*?<\/SettingRow>\n/, ""],
    [/  const samples = [^\n]*\n/, ""],
  ],
  "ui/ProposalDrawer.tsx": [
    [
      `<header className="drawer-head">\n        <div className="drawer-title-row">`,
      `<header className="drawer-head">\n        <WorkbenchRow proposalId={p.id} />\n        <div className="drawer-title-row">`,
    ],
  ],
  // The server's rules for what may be deleted (see bridge/workbench).
  "ui/DeleteDialog.tsx": [
    [/\/\*\* Why a record can't be deleted[^\n]*\nconst whyNotDelete = [^\n]*\n\n/, ""],
    [`import type { ActionTask, Agreement, AltSource, Proposal } from '../domain/types';\n`, ""],
    [
      `removed from the tracker, the action board and analytics`,
      `removed from the tracker, the action board, analytics and the workbench’s proposal pages`,
    ],
  ],
  // New work starts with the person signed in. Analysts can't give a proposal to a teammate.
  "ui/NewActionModal.tsx": [
    [
      /preset\.assigneeId \?\? L\.activeEmployees\[0\]\?\.id/g,
      "defaultOwner(preset.assigneeId) ?? L.activeEmployees[0]?.id",
    ],
    [
      /bpNumber: !bpNumber\.trim\(\)[\s\S]*?L\.activeEmployees\.map\(\(e\) => \(/,
      (m) => m.replace("L.activeEmployees.map", "possibleOwners(L.employees).map"),
    ],
  ],
  "ui/ImportWizard.tsx": [
    [
      "Use synthetic or approved data only. This site is reachable by anyone with the link.",
      "Use approved data only. The file is read in this browser and is not uploaded; the rows you import are saved.",
    ],
  ],
  "pages/Analytics.tsx": [
    [/, logoUrl: `[^`]*brand\/([^`]*)`/, (_, file) => `, logoUrl: "/brand/${file}"`],
  ],
  "ui/pdfExport.ts": [
    ["`B&P Proposal Tracker  |  ${title}`", "`B&P Workbench  |  ${title}`"],
    [
      /doc\.text\('DEMONSTRATION ONLY[^']*'/,
      `doc.text('Internal use only. Review before sharing.'`,
    ],
  ],
};

/** Keeps exports and importing. Restoring or resetting would bypass reviews and the audit trail. */
function dataSection(code) {
  const cut = (text, find, replace = "") => {
    if (text.search(find) < 0) throw new Error(`DataSection: expected to find ${find}.`);
    return text.replace(find, replace);
  };
  code = cut(
    code,
    /  const \[confirmReset[^\n]*\n  const \[restore,[^\n]*\n  const \[restoreErr[^\n]*\n/,
  );
  code = cut(code, /  const edited = [^\n]*\n/);
  code = cut(code, /  const shared = useStore[\s\S]*?(?=  return \(\n    <section)/);
  code = cut(code, /  const storageLabel = [^\n]*\n/);
  code = cut(code, /        <div><span className="big-num">\{bySource\.seed\}[^\n]*\n/);
  code = cut(code, /      <p className="muted small">\n        Stored in:[\s\S]*?<\/p>\n/);
  code = cut(
    code,
    /        <ActionCard title="Back up demonstration data"[\s\S]*?(?=      <\/div>\n      <ImportWizard)/,
  );
  code = cut(code, /(<ImportWizard [^\n]*\n)      <Modal[\s\S]*?(?=    <\/section>)/, "$1");
  return code;
}

const IMPORTS = [
  [/\bportalHost\(\)/, "portalHost", "bridge/portal"],
  [/\bpossibleOwners\(/, "defaultOwner, possibleOwners", "bridge/workbench"],
  [/<WorkbenchRow\b/, "WorkbenchRow", "workbench-row"],
  [/<AboutWorkbench\b/, "AboutWorkbench", "about-workbench"],
  [/\bUNASSIGNED_ID\b/, "UNASSIGNED_ID", "bridge/protocol"],
  [/\bwhyNotDelete\(/, "whyNotDelete", "bridge/workbench"],
  // Files that already import it through possibleOwners above are left alone.
  [/^(?![\s\S]*\bpossibleOwners\()[\s\S]*\bdefaultOwner\(\)/, "defaultOwner", "bridge/workbench"],
];
const SKIP = new Set([
  "main.tsx",
  "styles/app.css",
  "styles/tokens.css",
  "data/seed.ts",
  "data/seedAgreements.ts",
  "data/sync.ts",
]);

const out = join(root, "src/tracker/app");
const files = readdirSync(join(tmp, "src"), { recursive: true, withFileTypes: true })
  .filter((e) => e.isFile())
  .map((e) => relative(join(tmp, "src"), join(e.parentPath, e.name)).split(sep).join("/"))
  .filter((f) => !SKIP.has(f))
  .sort();
for (const file of Object.keys(PATCHES))
  if (!files.includes(file)) throw new Error(`The tracker no longer has src/${file}.`);

const sources = files.map((file) => {
  let code = readFileSync(join(tmp, "src", file), "utf8");
  for (const [find, replace] of PATCHES[file] ?? []) {
    const hit = typeof find === "string" ? code.includes(find) : code.search(find) >= 0;
    if (!hit)
      throw new Error(
        `${file}: expected to find ${find}. The tracker changed; update PATCHES in scripts/sync-tracker.mjs.`,
      );
    code = code.replace(find, typeof replace === "function" ? replace : () => replace);
  }
  code = code.replace(/Original demonstration configuration/g, "Original configuration");
  code = code.replace(/original demonstration configuration/g, "original configuration");
  if (code.includes("import.meta")) throw new Error(`${file}: unhandled import.meta use.`);
  const up = posix.relative(posix.dirname(`app/${file}`), ".") || ".";
  const add = IMPORTS.filter(([use]) => use.test(code)).map(
    ([, name, path]) => `import { ${name} } from '${up}/${path}';\n`,
  );
  return [file, add.join("") + code];
});
// Written only after every patch matched, so a failed run leaves the previous copy in place.
rmSync(out, { recursive: true, force: true });
for (const [file, code] of sources) {
  mkdirSync(dirname(join(out, file)), { recursive: true });
  writeFileSync(join(out, file), code);
}

/* ───────── Styles: every rule applies only inside .bpt ───────── */

const ROOT = ".bpt";
const css = postcss.parse(
  ["tokens.css", "app.css"].map((f) => readFileSync(join(tmp, "src/styles", f), "utf8")).join("\n"),
);
const frames = new Set();
css.walkAtRules(/keyframes$/, (r) => {
  frames.add(r.params);
  r.params = `bpt-${r.params}`;
});
css.walkDecls(/^animation(-name)?$/, (d) => {
  d.value = d.value.replace(/[\w-]+/g, (w) => (frames.has(w) ? `bpt-${w}` : w));
});
const scope = (selector) => {
  const s = selector.trim();
  if (s === ":root" || s === "body" || s === "html") return ROOT;
  // State classes the tracker puts on <body>, e.g. body.pdf-capture .panel
  const body = s.match(/^body((?:[.:][\w-]+(?:\([^)]*\))?)+)(?:\s+(.*))?$/s);
  if (body) return `body${body[1]} ${ROOT}${body[2] ? ` ${body[2]}` : ""}`;
  return `${ROOT} ${s}`;
};
css.walkComments((comment) => comment.remove());
css.walkRules((rule) => {
  if (rule.parent.type === "atrule" && /keyframes$/.test(rule.parent.name)) return;
  // Page-level scrolling and background belong to the workbench.
  if (
    rule.selectors.every((s) => s === "html" || s === "html body") ||
    rule.selector.replace(/\s+/g, "") === "html,body"
  )
    return void rule.remove();
  rule.selectors = [...new Set(rule.selectors.map(scope))];
});
// Above 900px the workbench's navigation sits beside the tracker, so its wide layouts need a window
// that much wider.
const SIDEBAR = 258;
css.walkAtRules("media", (r) => {
  r.params = r.params.replace(/(m(?:ax|in)-width:\s*)(\d+)px/g, (all, name, px) =>
    Number(px) >= 1000 ? `${name}${Number(px) + SIDEBAR}px` : all,
  );
});
css.walkAtRules("page", (r) => r.remove());
writeFileSync(
  join(root, "src/tracker/tracker.css"),
  `/* Generated by scripts/sync-tracker.mjs (tracker ${commit.slice(0, 7)}). Do not edit. */\n${css.toString()}`,
);
writeFileSync(
  join(out, "SOURCE.json"),
  `${JSON.stringify({ repository: "bp-proposal-tracker", commit, files: files.length }, null, 2)}\n`,
);
copyFileSync(join(tmp, "LICENSE"), join(out, "LICENSE"));
rmSync(tmp, { recursive: true, force: true });
console.log(`Tracker ${commit.slice(0, 7)}: ${files.length} source files and scoped styles.`);
