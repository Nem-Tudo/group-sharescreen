import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "builds/**",
    "next-env.d.ts",
    // Vendored, already-minified third-party assets. Without this, linting
    // the repo reports dozens of warnings from public/rnnoise's minified
    // worklet — noise that buries every real finding and trains you to
    // ignore the output.
    "public/**",
    // Build output of the desktop shell (tsc) and its installers
    // (electron-builder) — generated code, same as .next/ above. The shell's
    // *sources* in electron/*.ts are still linted.
    "electron/dist/**",
    "electron/release/**",
  ]),
]);

export default eslintConfig;
