import js from "@eslint/js";
import nextPlugin from "@next/eslint-plugin-next";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    // Generated, vendored or evidence output; never linted.
    ignores: [
      "**/node_modules/**",
      "**/.next/**",
      "**/.open-next/**",
      "**/.wrangler/**",
      "**/coverage/**",
      "**/playwright-report/**",
      "**/test-results/**",
      "**/next-env.d.ts",
      "**/.local-artifacts/**",
      "apps/web/public/**",
      "apps/web/tests/screenshots/**",
      "packages/database/migrations/**",
      "packages/database/proposal-migrations/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      globals: { ...globals.node },
    },
    rules: {
      // A leading underscore marks an intentionally unused binding, and
      // `const { omitted, ...rest } = value` is the repository idiom for omitting a field.
      "@typescript-eslint/no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
          destructuredArrayIgnorePattern: "^_",
          ignoreRestSiblings: true,
        },
      ],
    },
  },
  {
    // The Next.js application: React hooks and Next.js core-web-vitals rules.
    files: ["apps/web/**/*.{ts,tsx,mts}"],
    plugins: { "@next/next": nextPlugin },
    settings: { next: { rootDir: "apps/web" } },
    languageOptions: {
      globals: { ...globals.browser, ...globals.node },
    },
    rules: {
      ...nextPlugin.configs["core-web-vitals"].rules,
    },
  },
  {
    // React hook rules apply to React code only, not server modules, scripts or specs
    // (a callback parameter named `use` in a script is not a hook).
    files: ["apps/web/app/**/*.{ts,tsx}", "apps/web/components/**/*.{ts,tsx}"],
    plugins: { "react-hooks": reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
      // React Compiler advisories rather than correctness rules: setState in an effect is
      // the existing mount/hydration pattern, and TanStack Table is knowingly not memoizable.
      "react-hooks/set-state-in-effect": "off",
      "react-hooks/incompatible-library": "off",
    },
  },
  {
    // Input validation that deliberately rejects ASCII control characters.
    files: ["packages/database/src/provisioning.ts"],
    rules: { "no-control-regex": "off" },
  },
  {
    // Playwright specs and smoke scripts evaluate callbacks inside the browser.
    files: ["apps/web/tests/**"],
    languageOptions: {
      globals: { ...globals.browser, ...globals.node },
    },
  },
);
