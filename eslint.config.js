import js from '@eslint/js';
import globals from 'globals';

export default [
    { ignores: ['libarchive.js', 'worker-bundle.js', 'node_modules/', 'coverage/', 'test-results/'] },
    js.configs.recommended,
    {
        languageOptions: {
            ecmaVersion: 'latest',
            sourceType: 'module',
            globals: { ...globals.browser, JSZip: 'readonly', GifReader: 'readonly' },
        },
    },
    {
        files: ['*.test.js', 'test-helpers.js', 'vitest.config.js', 'playwright.config.js', 'e2e/*.js', 'eslint.config.js'],
        languageOptions: { globals: { ...globals.node, ...globals.vitest } },
    },
];
