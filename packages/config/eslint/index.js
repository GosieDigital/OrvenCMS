// Shared flat ESLint configuration for every OrvenCMS workspace.
import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

/**
 * Architectural import rules enforced everywhere:
 * - Packages may only be consumed through their public `exports`.
 *   Deep imports into another package's `src/` or `dist/` are forbidden.
 */
/** @type {import('eslint').Linter.RulesRecord} */
const boundaryRules = {
  'no-restricted-imports': [
    'error',
    {
      patterns: [
        {
          group: ['@orven/*/src', '@orven/*/src/*', '@orven/*/dist', '@orven/*/dist/*'],
          message:
            'Import other packages only through their public exports (e.g. "@orven/core"). See docs/architecture/decisions/0003-package-boundaries.md.',
        },
        {
          group: ['../../packages/*', '../../../packages/*', '../../apps/*', '../../../apps/*'],
          message:
            'Use the workspace package name instead of a relative path into another package.',
        },
      ],
    },
  ],
};

export const orvenEslintConfig = tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/coverage/**',
      '**/.turbo/**',
      '**/playwright-report/**',
      '**/test-results/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  ...tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
      globals: { ...globals.node },
      parserOptions: {
        projectService: true,
      },
    },
    rules: {
      ...boundaryRules,
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'inline-type-imports' }],
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-confusing-void-expression': ['error', { ignoreArrowShorthand: true }],
      'no-console': 'error',
      eqeqeq: ['error', 'always'],
    },
  },
  {
    // Browser code (React admin and other UIs).
    files: ['**/*.tsx', 'apps/admin/src/**/*.ts'],
    ...reactHooks.configs.flat.recommended,
    languageOptions: { globals: { ...globals.browser } },
  },
  {
    files: ['**/*.js', '**/*.mjs', '**/*.cjs'],
    ...tseslint.configs.disableTypeChecked,
  },
  {
    files: ['**/*.test.ts', '**/*.test.tsx', 'tests/**/*.ts'],
    rules: {
      '@typescript-eslint/no-non-null-assertion': 'off',
    },
  },
  {
    files: ['scripts/**', '**/scripts/**', '**/*.config.*', 'infrastructure/**/*.mjs'],
    rules: {
      'no-console': 'off',
    },
  },
);

export default orvenEslintConfig;
