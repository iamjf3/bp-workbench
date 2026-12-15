// Own the CSS configuration; do not inherit a parent checkout's Tailwind setup.
const config = { plugins: { "./scripts/postcss-exclude-tracker.cjs": {} } };

export default config;
