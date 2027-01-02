import { t, setLang, getLang } from './i18n.js';
import { ImageCompressor } from './image-compressor.js';
import { readSetting, writeSetting } from './storage.js';

function applyTheme(dark) {
    document.documentElement.dataset.theme = dark ? 'dark' : '';
    document.getElementById('themeBtn').textContent = dark ? '☀️' : '🌙';
    writeSetting('theme', dark ? 'dark' : 'light');
}

function applyTranslations() {
    document.querySelectorAll('[data-i18n]').forEach(el => {
        el.textContent = t(el.dataset.i18n, el.dataset.i18nArgs);
    });
    document.documentElement.lang = getLang();
    document.title = t('title');
    document.getElementById('themeBtn').setAttribute('aria-label', t('toggleTheme'));
    document.querySelectorAll('.lang-btn').forEach(btn => {
        btn.setAttribute('aria-pressed', btn.dataset.lang === getLang());
    });
}

// Initialize the application
document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('appVersion').textContent = `v${document.querySelector('meta[name="app-version"]').content}`;

    const savedTheme = readSetting('theme');
    applyTheme(savedTheme ? savedTheme === 'dark' : globalThis.matchMedia('(prefers-color-scheme: dark)').matches);

    document.getElementById('themeBtn').addEventListener('click', () => {
        applyTheme(document.documentElement.dataset.theme !== 'dark');
    });

    applyTranslations();

    document.querySelectorAll('.lang-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            setLang(btn.dataset.lang);
            applyTranslations();
        });
    });

    const app = new ImageCompressor();

    window.addEventListener('beforeunload', (e) => {
        if (app.el.processingSection.style.display !== 'none') {
            e.preventDefault();
            e.returnValue = true;
        }
    });

    // A file dropped outside the upload area must not replace the page
    for (const type of ['dragover', 'drop']) window.addEventListener(type, (e) => e.preventDefault());

    document.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && !e.shiftKey) {
            switch (e.key.toLowerCase()) {
                case 'o':
                    e.preventDefault();
                    app.el.fileInput.click();
                    break;
                case 's':
                    e.preventDefault();
                    if (app.el.downloadBtn.offsetParent !== null) {
                        app.el.downloadBtn.click();
                    }
                    break;
            }
        }
    });
});
