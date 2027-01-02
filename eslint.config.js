import js from '@eslint/js';
import globals from 'globals';

export default [
    { ignores: ['libarchive.js', 'worker-bundle.js', 'coverage/', 'test-results/'] },
    js.configs.recommended,
    {
        languageOptions: {
            ecmaVersion: 'latest',
            sourceType: 'module',
            globals: { ...globals.browser, JSZip: 'readonly', GifReader: 'readonly' },
        },
    },
    {
        files: ['playwright.config.js', 'e2e/*.js'],
        languageOptions: { globals: globals.node },
    },
];
