import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const loginThemeScripts = ['ops/mobile-login-theme/ido-consumer/login/resources/js/**/*.js'];

export default tseslint.config(
  {
    // Local evidence and Python caches are not application source. Prune them
    // before directory traversal, including caches with restricted permissions.
    ignores: ['dist', 'coverage', 'node_modules', 'playwright-report', 'test-results', '.tmp/', '**/.pytest_cache/'],
  },
  {
    files: ['**/*.{js,mjs,cjs}'],
    ignores: loginThemeScripts,
    extends: [js.configs.recommended],
    languageOptions: {
      // Node 24 supports the JSON import attributes used by existing scripts.
      ecmaVersion: 2025,
      globals: globals.node,
      sourceType: 'module',
    },
  },
  {
    files: loginThemeScripts,
    extends: [js.configs.recommended],
    languageOptions: {
      ecmaVersion: 2025,
      globals: globals.browser,
      sourceType: 'script',
    },
  },
  {
    files: ['**/*.{ts,tsx,mts,cts}'],
    extends: [
      js.configs.recommended,
      ...tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
    ],
    languageOptions: {
      ecmaVersion: 2023,
      globals: globals.browser,
    },
    plugins: {
      'react-refresh': reactRefresh,
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': 'warn',
      'react-hooks/purity': 'warn',
      'react-hooks/set-state-in-effect': 'warn',
      'react-hooks/static-components': 'warn',
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
    },
  },
  {
    files: ['*.config.ts'],
    languageOptions: {
      globals: globals.node,
    },
  },
  {
    files: ['server/**/*.{ts,mts,cts}'],
    languageOptions: {
      globals: globals.node,
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
    },
  },
  {
    files: ['apps/mobile/**/*.{ts,tsx}'],
    rules: {
      // React Native resolves bundled image assets through static require calls.
      // Keep this exception scoped to mobile source; SDK and network imports stay guarded elsewhere.
      '@typescript-eslint/no-require-imports': 'off',
    },
  },
);
