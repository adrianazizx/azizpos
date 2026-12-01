import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/out/**',
      '**/release/**',
      '**/coverage/**',
      '**/.next/**',
      '**/next-env.d.ts',
      '**/drizzle/**',
      '**/*.config.{js,ts,mjs,cjs}',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node } },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/consistent-type-imports': 'error',
      eqeqeq: ['error', 'always'],
      'no-restricted-syntax': [
        'error',
        {
          selector: "CallExpression[callee.name='parseFloat']",
          message: 'No floating-point money: use parseDecimal/parseMoney from @azizpos/core.',
        },
        {
          selector: "MemberExpression[object.name='Math'][property.name='round']",
          message: 'No floating-point rounding: use divRound from @azizpos/core.',
        },
        {
          selector: "CallExpression[callee.property.name='toFixed']",
          message: 'No floating-point formatting of money: use formatMoney from @azizpos/core.',
        },
      ],
    },
  },
  {
    // packages/core is pure domain logic: no I/O of any kind.
    files: ['packages/core/src/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['node:*', 'fs', 'path', 'os', 'child_process', 'net', 'http', 'https'], message: 'core must not do I/O' },
            { group: ['electron', 'better-sqlite3', 'drizzle-orm', 'drizzle-orm/*', 'pg', 'react', 'react-dom'], message: 'core must not depend on platform libraries' },
          ],
        },
      ],
    },
  },
  {
    files: ['**/*.test.ts', '**/test/**/*.ts', 'apps/*/e2e/**/*.ts'],
    rules: { '@typescript-eslint/no-non-null-assertion': 'off' },
  },
  {
    // Timing measurements, not money.
    files: ['apps/desktop/test/perf.test.ts'],
    rules: { 'no-restricted-syntax': 'off' },
  },
);
