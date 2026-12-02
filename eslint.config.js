const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  ...expoConfig,
  {
    ignores: ['dist/*', 'node_modules/*', '.expo/*'],
  },
  // Edge functions run on Deno: npm:/jsr: specifiers resolve there, and
  // `deno check` (not ESLint) verifies them.
  {
    files: ['supabase/functions/**/*.ts'],
    rules: { 'import/no-unresolved': ['error', { ignore: ['^npm:', '^jsr:'] }] },
  },
  // One-off Node scripts.
  {
    files: ['scripts/**/*.{js,mjs}'],
    languageOptions: { globals: { Buffer: 'readonly', process: 'readonly' } },
  },
]);
