import js from '@eslint/js';
import pluginVue from 'eslint-plugin-vue';
import globals from 'globals';
import tseslint from 'typescript-eslint';

/**
 * `no-unsafe-*` cannot resolve `.vue` imports: ESLint's TypeScript program does not know
 * about single-file components (that knowledge lives in `vue-tsc`, which `npm run typecheck`
 * runs). Those rules stay enabled everywhere else so server/shared/test code keeps full
 * type-aware coverage.
 */
const vueImportUnsafeRules = {
  '@typescript-eslint/no-unsafe-argument': 'off',
  '@typescript-eslint/no-unsafe-assignment': 'off',
  '@typescript-eslint/no-unsafe-call': 'off',
  '@typescript-eslint/no-unsafe-member-access': 'off',
  '@typescript-eslint/no-unsafe-return': 'off',
};

/** Formatting rules owned by Prettier (`npm run format:check`) rather than ESLint. */
const prettierOwnedVueRules = {
  'vue/first-attribute-linebreak': 'off',
  'vue/html-closing-bracket-newline': 'off',
  'vue/html-indent': 'off',
  'vue/html-self-closing': 'off',
  'vue/max-attributes-per-line': 'off',
  'vue/multiline-html-element-content-newline': 'off',
  'vue/singleline-html-element-content-newline': 'off',
};

export default tseslint.config(
  {
    ignores: [
      'dist/**',
      'node_modules/**',
      '.data/**',
      '.tmp/**',
      'coverage/**',
      'playwright-report/**',
      'test-results/**',
      'blob-report/**',
    ],
  },

  js.configs.recommended,

  {
    files: ['**/*.ts'],
    extends: [...tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { prefer: 'type-imports', fixStyle: 'inline-type-imports' },
      ],
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
      eqeqeq: ['error', 'always', { null: 'ignore' }],
    },
  },

  ...pluginVue.configs['flat/recommended'],

  {
    files: ['**/*.vue'],
    languageOptions: {
      parserOptions: {
        parser: tseslint.parser,
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
        extraFileExtensions: ['.vue'],
      },
    },
    rules: {
      ...prettierOwnedVueRules,
      'vue/no-unused-vars': 'error',
      'vue/require-explicit-emits': 'error',
      'vue/eqeqeq': ['error', 'always', { null: 'ignore' }],
    },
  },

  {
    files: ['**/*.ts', '**/*.vue'],
    rules: {
      // TypeScript already reports undefined identifiers; `no-undef` would double-report
      // and does not understand DOM globals inside SFC script blocks.
      'no-undef': 'off',
      'no-console': 'off',
    },
  },

  {
    files: ['src/**/*.ts', 'src/**/*.vue'],
    languageOptions: { globals: globals.browser },
    rules: vueImportUnsafeRules,
  },

  {
    files: ['server/**/*.ts', 'shared/**/*.ts', 'vite.config.ts', 'playwright.config.ts'],
    languageOptions: { globals: globals.node },
  },

  {
    files: ['eslint.config.js', 'scripts/**/*.mjs'],
    languageOptions: { globals: globals.node },
  },

  {
    files: ['tests/**/*.ts'],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
    rules: {
      // HTTP test clients expose `any` response bodies; assertions re-parse them against
      // the typed contracts from `shared/`.
      ...vueImportUnsafeRules,
    },
  },
);
