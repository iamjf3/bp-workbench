/**
 * Keeps the workbench's styles out of the embedded tracker.
 *
 * The two apps share class names (.panel, .modal, .btn and more), so every workbench selector gets
 * `:not(:where(.bpt *))` on the element it styles. `:where()` adds no specificity, so the workbench's own
 * cascade is unchanged. The tracker's stylesheet is already scoped to `.bpt` (see sync-tracker.mjs).
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports -- PostCSS loads this file as CommonJS.
const parser = require("postcss-selector-parser");

const OUTSIDE = ":not(:where(.bpt *))";
const ROOTS = new Set([":root", "html", "body", ":host"]);

const exclude = parser((root) => {
  root.each((selector) => {
    if (ROOTS.has(selector.toString().trim())) return;
    // Pseudo-elements have to stay last, so the exclusion goes in front of them.
    let before = null;
    for (
      let i = selector.nodes.length - 1;
      i >= 0 && selector.nodes[i].type !== "combinator";
      i--
    ) {
      if (parser.isPseudoElement(selector.nodes[i])) before = selector.nodes[i];
    }
    const not = parser.pseudo({ value: OUTSIDE });
    if (before) selector.insertBefore(before, not);
    else selector.append(not);
  });
});

module.exports = () => ({
  postcssPlugin: "exclude-tracker",
  OnceExit(css, { result }) {
    const file = result.opts.from ?? "";
    // CSS modules have unique names already, and would rename `.bpt`.
    if (
      /\.module\.css$/.test(file) ||
      /[\\/]src[\\/]tracker[\\/]/.test(file) ||
      /node_modules/.test(file)
    )
      return;
    css.walkRules((rule) => {
      if (rule.parent?.type === "atrule" && /keyframes$/.test(rule.parent.name)) return;
      // Trimmed first: a space before a comma would otherwise read as a descendant selector.
      rule.selectors = rule.selectors.map((selector) => exclude.processSync(selector.trim()));
    });
  },
});
module.exports.postcss = true;
