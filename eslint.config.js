import js from "@eslint/js";
import globals from "globals";

export default [
  { ignores: ["**/vendor/", "dist/", ".venv/", "test-results/", "playwright-report/"] },
  js.configs.recommended,
  {
    files: ["site/**/*.js", "docs/tutorial/helper.js"],
    languageOptions: { globals: globals.browser },
  },
  {
    files: ["tests/**/*.js", "scripts/**/*.js", "docs/tutorial/shots.js", "*.config.js"],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
];
