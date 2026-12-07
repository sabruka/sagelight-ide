import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import { defineConfig, globalIgnores } from 'eslint/config';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default defineConfig(
  globalIgnores(['out/', 'dist/', 'test-results/', 'playwright-report/', '.audit/']),
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/consistent-type-imports': 'error',
    },
  },
  {
    files: ['src/main/**', 'src/preload/**', 'scripts/**', 'tests/**', '*.config.{js,ts}'],
    languageOptions: { globals: globals.node },
  },
  {
    // OS-level UI steals the owner's focus during tests; it must go through src/main/platform/desktop.ts,
    // which stays silent in background mode.
    files: ['src/main/**'],
    ignores: ['src/main/platform/desktop.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "MemberExpression[object.name='shell'][property.name=/^(openExternal|openPath|showItemInFolder)$/]",
          message: 'Use desktop.openExternal / desktop.openPath from src/main/platform/desktop.ts.',
        },
        {
          selector: "MemberExpression[object.name='dialog'][property.name=/^show/]",
          message: 'Use desktop.pickFolder from src/main/platform/desktop.ts.',
        },
        {
          selector: "NewExpression[callee.name='Notification']",
          message: 'Use desktop.notify from src/main/platform/desktop.ts.',
        },
        {
          selector: "MemberExpression[object.name!='desktop'][property.name='setBadgeCount']",
          message: 'Use desktop.setBadgeCount from src/main/platform/desktop.ts.',
        },
        {
          selector: 'CallExpression[arguments.length=0][callee.property.name=/^(show|showInactive|focus|moveTop)$/]',
          message: 'Use desktop.showWindow from src/main/platform/desktop.ts.',
        },
      ],
    },
  },
  {
    files: ['src/renderer/**'],
    languageOptions: { globals: globals.browser },
    extends: [reactHooks.configs.flat['recommended-latest']],
  },
  prettier,
);
