import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

/** Which folders each part of the core may import from. Anything not listed is an error. */
const LAYERS = {
  domain: [],
  storage: ['domain'],
  backup: ['domain', 'storage'],
  services: ['domain', 'storage', 'backup'],
  drive: ['domain', 'storage', 'backup', 'services'],
  ui: [],
  features: ['services', 'domain', 'storage', 'backup', 'ui'],
};
const OUTSIDE = { group: ['**/app/**', '**/test-versions/**'], message: 'The core may not know about any app. Pass it in through startCore.' };

const layerRules = Object.entries(LAYERS).map(([layer, allowed]) => ({
  files: [`src/core/${layer}/**/*.{ts,tsx}`],
  ignores: ['**/*.test.{ts,tsx}'],
  rules: {
    'no-restricted-imports': ['error', {
      patterns: [OUTSIDE, ...Object.keys(LAYERS).filter((other) => other !== layer && !allowed.includes(other)).map((other) => ({
        group: [`**/${other}`, `**/${other}/**`], message: `src/core/${layer} may not import from src/core/${other}.`,
      }))],
    }],
  },
}));

export default tseslint.config(
  { ignores: ['dist', 'dist-locked', 'builds', 'node_modules', 'public', 'test-results'] },
  ...tseslint.configs.strict,
  {
    files: ['src/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'no-console': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { varsIgnorePattern: '^_', argsIgnorePattern: '^_' }],
    },
  },
  ...layerRules,
);
