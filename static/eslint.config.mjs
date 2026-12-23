// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Coding standard for static/ (CONTRIBUTING.md, "Coding standards"):
// ESLint's recommended rules for the pure logic and tests. The .astro
// components are type-checked by `npm run check` (tsconfig strict) instead.
import js from '@eslint/js';
import globals from 'globals';

export default [
  { ignores: ['dist/', '.astro/', 'node_modules/'] },
  js.configs.recommended,
  {
    files: ['**/*.{js,mjs}'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: { ...globals.browser, ...globals.node },
    },
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    rules: {
      // `const { omitted, ...rest } = obj` is how fields are dropped here;
      // `catch (e) {}` stays valid in the ES5-style public/js scripts.
      'no-unused-vars': ['error', { ignoreRestSiblings: true, caughtErrors: 'none' }],
    },
  },
];
