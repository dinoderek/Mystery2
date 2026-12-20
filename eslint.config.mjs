import eslint from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  {
    // The Node scripts are plain ES modules.
    files: ["scripts/**/*.mjs", "lib/**/*.mjs"],
    languageOptions: { globals: globals.node },
  },
  {
    // Istanbul loads a custom report with `require`.
    files: ["lib/**/*.cjs"],
    languageOptions: { globals: globals.node, sourceType: "commonjs" },
    rules: { "@typescript-eslint/no-require-imports": "off" },
  },
  {
    ignores: [
      "**/dist/**",
      "**/node_modules/**",
      ".claude/**", // local agent worktrees
      "**/build/**",
      "**/coverage/**",
      "**/*.min.js",
      "**/.svelte-kit/**",
      "**/playwright-report/**"
    ],
  },
);
