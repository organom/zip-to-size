import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import JSZip from 'jszip';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { loadIndexHtml } from './test-helpers.js';

vi.mock('./libarchive.js', () => ({ Archive: { open: vi.fn() } }));

let registered = [];

function track(target) {
    const original = target.addEventListener.bind(target);
    vi.spyOn(target, 'addEventListener').mockImplementation((type, fn, opts) => {
        registered.push({ target, type, fn });
        return original(type, fn, opts);
    });
}

async function boot({ theme = null, lang = null, prefersDark = false, language = 'en-US' } = {}) {
    vi.resetModules();
    localStorage.clear();
    if (theme !== null) localStorage.setItem('ziptosize-theme', theme);
    if (lang !== null) localStorage.setItem('ziptosize-lang', lang);
    vi.spyOn(navigator, 'language', 'get').mockReturnValue(language);
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: prefersDark })));
    loadIndexHtml();
    delete document.documentElement.dataset.theme;
    track(document);
    track(window);
    await import('./theme.js');
    await import('./script.js');
    document.dispatchEvent(new Event('DOMContentLoaded'));
}

const $ = (id) => document.getElementById(id);

beforeEach(() => {
    registered = [];
    vi.stubGlobal('JSZip', JSZip);
    vi.stubGlobal('alert', vi.fn());
});

afterEach(() => {
    vi.restoreAllMocks();
    for (const { target, type, fn } of registered) target.removeEventListener(type, fn);
    vi.unstubAllGlobals();
    localStorage.clear();
});

describe('bootstrap', () => {
    it('shows the app version from the meta tag', async () => {
        await boot();
        const version = document.querySelector('meta[name="app-version"]').content;
        expect($('appVersion').textContent).toBe(`v${version}`);
    });
});

describe('CDN scripts', () => {
    it.each([['jszip', 'dist/jszip.min.js'], ['omggif', 'omggif.js']])('loads the installed version of %s', (name, file) => {
        loadIndexHtml();
        const dir = join(import.meta.dirname, 'node_modules', name);
        const { version } = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
        const integrity = `sha512-${createHash('sha512').update(readFileSync(join(dir, file))).digest('base64')}`;
        const script = document.querySelector(`script[integrity="${integrity}"]`);
        expect(script?.src).toMatch(new RegExp(`/${name}[@/]${version.replaceAll('.', '\\.')}/`));
    });
});

describe('theme', () => {
    it('uses the saved dark theme', async () => {
        await boot({ theme: 'dark' });
        expect(document.documentElement.dataset.theme).toBe('dark');
        expect($('themeBtn').textContent).toBe('☀️');
        expect(localStorage.getItem('ziptosize-theme')).toBe('dark');
    });

    it('uses the saved light theme even when the OS prefers dark', async () => {
        await boot({ theme: 'light', prefersDark: true });
        expect(document.documentElement.dataset.theme).toBe('');
        expect($('themeBtn').textContent).toBe('🌙');
    });

    it('follows prefers-color-scheme when nothing is saved', async () => {
        await boot({ prefersDark: true });
        expect(matchMedia).toHaveBeenCalledWith('(prefers-color-scheme: dark)');
        expect(document.documentElement.dataset.theme).toBe('dark');
        expect(localStorage.getItem('ziptosize-theme')).toBe('dark');
    });

    it('defaults to light when nothing is saved and the OS prefers light', async () => {
        await boot();
        expect(document.documentElement.dataset.theme).toBe('');
        expect(localStorage.getItem('ziptosize-theme')).toBe('light');
    });

    it('toggles on theme button click', async () => {
        await boot();
        $('themeBtn').click();
        expect(document.documentElement.dataset.theme).toBe('dark');
        expect(localStorage.getItem('ziptosize-theme')).toBe('dark');
        $('themeBtn').click();
        expect(document.documentElement.dataset.theme).toBe('');
        expect(localStorage.getItem('ziptosize-theme')).toBe('light');
    });
});

describe('blocked localStorage', () => {
    it('still boots and switches theme and language', async () => {
        const denied = () => { throw new DOMException('denied', 'SecurityError'); };
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        localStorage.clear();
        vi.spyOn(Storage.prototype, 'getItem').mockImplementation(denied);
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(denied);
        await boot({ prefersDark: true });
        expect(document.documentElement.dataset.theme).toBe('dark');

        document.querySelector('.lang-btn[data-lang="de"]').click();
        expect(document.documentElement.lang).toBe('de');
    });
});

describe('translations', () => {
    it('applies the detected language to data-i18n elements, title, lang and active button', async () => {
        await boot({ language: 'pt-PT' });
        expect(document.documentElement.lang).toBe('pt');
        expect(document.title).toBe('ZipToSize - Comprimir imagens em qualquer arquivo para um tamanho alvo');
        expect(document.querySelector('[data-i18n="downloadBtn"]').textContent).toBe('Descarregar ZIP Comprimido');
        expect($('themeBtn').getAttribute('aria-label')).toBe('Alternar modo escuro');
        const active = [...document.querySelectorAll('.lang-btn[aria-pressed="true"]')].map(b => b.dataset.lang);
        expect(active).toEqual(['pt']);
    });

    it('switches language on lang button click and persists it', async () => {
        await boot();
        expect(document.querySelector('[data-i18n="finalSize"]').textContent).toBe('Final Size');

        document.querySelector('.lang-btn[data-lang="de"]').click();

        expect(document.querySelector('[data-i18n="finalSize"]').textContent).toBe('Endgröße');
        expect(document.documentElement.lang).toBe('de');
        expect(localStorage.getItem('ziptosize-lang')).toBe('de');
        const active = [...document.querySelectorAll('.lang-btn[aria-pressed="true"]')].map(b => b.dataset.lang);
        expect(active).toEqual(['de']);
    });

    it('switches the language of a text with a number', async () => {
        await boot();
        Object.assign($('progressText').dataset, { i18n: 'compressionIteration', i18nArgs: '3' });
        document.querySelector('.lang-btn[data-lang="pt"]').click();
        expect($('progressText').textContent).toBe('Iteração de compressão 3...');
    });

    it('translates every data-i18n element in index.html', async () => {
        await boot({ lang: 'de' });
        const { TRANSLATIONS } = await import('./i18n.js');
        for (const el of document.querySelectorAll('[data-i18n]')) {
            expect(el.textContent).toBe(TRANSLATIONS.de[el.dataset.i18n]);
        }
    });
});

describe('beforeunload', () => {
    function fireBeforeUnload() {
        const e = new Event('beforeunload', { cancelable: true });
        Object.defineProperty(e, 'returnValue', { value: '', writable: true });
        window.dispatchEvent(e);
        return e;
    }

    it('blocks unload while processing', async () => {
        await boot();
        $('processingSection').style.display = 'block';
        const e = fireBeforeUnload();
        expect(e.defaultPrevented).toBe(true);
        expect(e.returnValue).toBe(true);
    });

    it('allows unload when not processing', async () => {
        await boot();
        $('processingSection').style.display = 'none';
        expect(fireBeforeUnload().defaultPrevented).toBe(false);
    });
});

describe('dropping a file outside the upload area', () => {
    it.each(['dragover', 'drop'])('prevents the browser default for %s', async (type) => {
        await boot();
        const e = new Event(type, { bubbles: true, cancelable: true });
        $('maxSize').dispatchEvent(e);
        expect(e.defaultPrevented).toBe(true);
    });
});

describe('keyboard shortcuts', () => {
    function press(key, mods) {
        const e = new KeyboardEvent('keydown', { key, cancelable: true, ...mods });
        document.dispatchEvent(e);
        return e;
    }

    it('Ctrl+O opens the file picker', async () => {
        await boot();
        const click = vi.spyOn($('fileInput'), 'click').mockImplementation(() => {});
        expect(press('o', { ctrlKey: true }).defaultPrevented).toBe(true);
        expect(click).toHaveBeenCalledOnce();
    });

    it('Cmd+S clicks download when the button is visible', async () => {
        await boot();
        Object.defineProperty($('downloadBtn'), 'offsetParent', { get: () => document.body });
        const click = vi.spyOn($('downloadBtn'), 'click').mockImplementation(() => {});
        expect(press('s', { metaKey: true }).defaultPrevented).toBe(true);
        expect(click).toHaveBeenCalledOnce();
    });

    it('works with Caps Lock on, but leaves Shift combinations to the browser', async () => {
        await boot();
        const click = vi.spyOn($('fileInput'), 'click').mockImplementation(() => {});
        expect(press('O', { ctrlKey: true, shiftKey: true }).defaultPrevented).toBe(false);
        expect(click).not.toHaveBeenCalled();
        expect(press('O', { ctrlKey: true }).defaultPrevented).toBe(true);
        expect(click).toHaveBeenCalledOnce();
    });

    it('Ctrl+S does not click download when the button is hidden', async () => {
        await boot();
        const click = vi.spyOn($('downloadBtn'), 'click').mockImplementation(() => {});
        expect(press('s', { ctrlKey: true }).defaultPrevented).toBe(true);
        expect(click).not.toHaveBeenCalled();
    });

    it('ignores other Ctrl keys and unmodified keys', async () => {
        await boot();
        const click = vi.spyOn($('fileInput'), 'click').mockImplementation(() => {});
        expect(press('x', { ctrlKey: true }).defaultPrevented).toBe(false);
        expect(press('o', {}).defaultPrevented).toBe(false);
        expect(click).not.toHaveBeenCalled();
    });
});
