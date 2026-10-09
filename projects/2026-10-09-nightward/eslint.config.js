const js = require('@eslint/js');
const globals = require('globals');
const tseslint = require('typescript-eslint');

const tsFiles = ['**/*.ts', '**/*.tsx', '**/*.mts', '**/*.cts'];

module.exports = tseslint.config(
  {
    name: 'nightward/ignores',
    ignores: [
      'node_modules/**',
      'dist/**',
      '.tmp/**',
      'coverage/**',
      'playwright-report/**',
      'blob-report/**',
      'test-results/**',
    ],
  },
  {
    name: 'nightward/javascript',
    files: ['**/*.js', '**/*.cjs', '**/*.mjs'],
    ...js.configs.recommended,
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'commonjs',
      globals: { ...globals.node },
    },
  },
  ...tseslint.configs.recommended,
  {
    name: 'nightward/typescript',
    files: tsFiles,
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        ecmaVersion: 'latest',
        sourceType: 'module',
      },
    },
    rules: {
      'no-undef': 'off',
      'no-unused-vars': 'off',
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          args: 'after-used',
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrors: 'all',
          caughtErrorsIgnorePattern: '^_',
          ignoreRestSiblings: true,
        },
      ],
    },
  },
  {
    name: 'nightward/browser-globals',
    files: ['src/client/**/*.{ts,tsx}'],
    languageOptions: {
      globals: { ...globals.browser },
    },
  },
  {
    name: 'nightward/node-globals',
    files: ['src/server/**/*.{ts,tsx}', 'src/shared/**/*.{ts,tsx}', 'tests/**/*.{ts,tsx}'],
    languageOptions: {
      globals: { ...globals.node },
    },
  },
  {
    name: 'nightward/config-files',
    files: ['*.config.{ts,js,cjs,mjs}'],
    rules: {
      '@typescript-eslint/no-require-imports': 'off',
    },
  },
);
