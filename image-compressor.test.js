import JSZip from 'jszip';
import { GifReader, GifWriter } from 'omggif';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ARCHIVE_EXTENSIONS, CONFIG } from './compression.js';
import { Archive } from './libarchive.js';
import { makeCompressor } from './test-helpers.js';

vi.mock('./libarchive.js', () => ({ Archive: { open: vi.fn() } }));
vi.mock('./i18n.js', () => ({ t: (key, ...args) => (args.length ? `${key}:${args.join(',')}` : key) }));

function makeGif(frameCount) {
    const buffer = new Uint8Array(1024);
    const writer = new GifWriter(buffer, 1, 1, { palette: [0x000000, 0xffffff] });
    for (let i = 0; i < frameCount; i++) writer.addFrame(0, 0, 1, 1, [i % 2]);
    return buffer.slice(0, writer.end());
}

const imageFile = { name: 'a.jpg', outputName: 'a.jpg', extension: '.jpg', originalData: new Blob(['abc']), originalSize: 3 };

beforeEach(() => {
    vi.stubGlobal('JSZip', JSZip);
    vi.stubGlobal('GifReader', GifReader);
    vi.stubGlobal('alert', vi.fn());
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('constructor', () => {
    it('sets the file input accept list from ARCHIVE_EXTENSIONS', () => {
        const app = makeCompressor();
        expect(app.el.fileInput.accept).toBe(ARCHIVE_EXTENSIONS.join(','));
    });
});

describe('maxSize input validation', () => {
    it('reads initial value from input', () => {
        const app = makeCompressor('5');
        expect(app.maxSizeMB).toBe(5);
    });

    it.each(['abc', '100'])('falls back to the default in index.html for initial value %s', (value) => {
        const app = makeCompressor(value);
        expect(app.maxSizeMB).toBe(3.5);
        expect(app.el.maxSize.value).toBe('3.5');
    });

    it('updates maxSizeMB on valid change event', () => {
        const app = makeCompressor('2.5');
        const input = document.getElementById('maxSize');
        input.value = '10';
        input.dispatchEvent(new Event('change'));
        expect(app.maxSizeMB).toBe(10);
    });

    it.each(['0.1', '50'])('accepts the limit %s', (value) => {
        const app = makeCompressor(value);
        expect(app.maxSizeMB).toBe(Number(value));
    });

    it('rejects value below minimum and restores previous', () => {
        const app = makeCompressor('2.5');
        const input = document.getElementById('maxSize');
        input.value = '0.05';
        input.dispatchEvent(new Event('change'));
        expect(app.maxSizeMB).toBe(2.5);
        expect(input.value).toBe('2.5');
    });

    it('rejects value above maximum and restores previous', () => {
        const app = makeCompressor('2.5');
        const input = document.getElementById('maxSize');
        input.value = '100';
        input.dispatchEvent(new Event('change'));
        expect(app.maxSizeMB).toBe(2.5);
        expect(input.value).toBe('2.5');
    });

    it('rejects NaN and restores previous', () => {
        const app = makeCompressor('2.5');
        const input = document.getElementById('maxSize');
        input.value = 'not-a-number';
        input.dispatchEvent(new Event('change'));
        expect(app.maxSizeMB).toBe(2.5);
    });
});

describe('totalOriginalSize', () => {
    let app;
    beforeEach(() => { app = makeCompressor(); });

    it('returns 0 with no images', () => {
        expect(app.totalOriginalSize).toBe(0);
    });

    it('sums originalSize across all images', () => {
        app.imageFiles = [
            { originalSize: 100 },
            { originalSize: 200 },
            { originalSize: 300 },
        ];
        expect(app.totalOriginalSize).toBe(600);
    });
});

describe('showSection', () => {
    let app;
    beforeEach(() => { app = makeCompressor(); });

    it('shows the named section and hides others', () => {
        app.showSection('processingSection');
        expect(document.getElementById('processingSection').style.display).toBe('');
        expect(document.getElementById('uploadSection').style.display).toBe('none');
        expect(document.getElementById('resultSection').style.display).toBe('none');
    });

    it('can switch to resultSection', () => {
        app.showSection('resultSection');
        expect(document.getElementById('resultSection').style.display).toBe('');
        expect(document.getElementById('uploadSection').style.display).toBe('none');
    });
});

describe('showResults', () => {
    let app;
    beforeEach(() => { app = makeCompressor(); });

    it('shows space saved as positive when images shrank', () => {
        app.originalFileSize = 2000;
        app.compressedSize = 1000;
        app.showResults();
        expect(document.getElementById('spaceSaved').textContent).toContain('(50.0%)');
        expect(document.getElementById('spaceSaved').textContent).not.toContain('zipOverhead');
    });

    it('shows ZIP overhead message when final size exceeds original', () => {
        app.originalFileSize = 500;
        app.compressedSize = 1000;
        app.showResults();
        expect(document.getElementById('spaceSaved').textContent).toBe('+500 Bytes (zipOverhead)');
        expect(document.querySelector('#spaceSaved [data-i18n]').dataset.i18n).toBe('zipOverhead');
    });
});

describe('over-target warning', () => {
    const shown = (app) => [app.el.resultIcon.className, app.el.resultTitle.textContent, app.el.resultMessage.textContent];

    it.each([
        [1024 * 1024, ['fas fa-check-circle', 'compressionComplete', 'successMsg']],
        [1024 * 1024 + 1, ['fas fa-exclamation-triangle', 'targetNotReached', 'overTargetMsg']],
    ])('for a final size of %i bytes with a 1 MB target shows %j', async (size, expected) => {
        const app = makeCompressor(1);
        vi.spyOn(app, 'trySkipCompression').mockResolvedValue(null);
        vi.spyOn(app, 'compressToTarget').mockResolvedValue({ size });

        await app.compressImages();

        expect(shown(app)).toEqual(expected);
        expect(app.el.resultTitle.dataset.i18n).toBe(expected[1]);
        expect(app.el.resultMessage.dataset.i18n).toBe(expected[2]);
        expect(app.finalZipBlob).toEqual({ size });
        expect(app.el.resultSection.style.display).toBe('');
    });

    it('goes away for the next result within target', () => {
        const app = makeCompressor();
        app.showResults(true);
        app.showResults(false);
        expect(shown(app)).toEqual(['fas fa-check-circle', 'compressionComplete', 'successMsg']);
    });
});

describe('resetApplication', () => {
    let app;
    beforeEach(() => { app = makeCompressor(); });

    it('clears all state and shows upload section', () => {
        app.imageFiles = [{ originalSize: 100 }];
        app.processedImages = 1;
        app.finalZipBlob = new Blob(['x']);
        app.resetApplication();

        expect(app.imageFiles).toHaveLength(0);
        expect(app.processedImages).toBe(0);
        expect(app.finalZipBlob).toBeNull();
        expect(app.sourceZip).toBeNull();
        expect(document.getElementById('uploadSection').style.display).toBe('');
    });
});

describe('upload area and file input events', () => {
    let app;
    beforeEach(() => {
        app = makeCompressor();
        vi.spyOn(app, 'processFile').mockResolvedValue();
    });

    it('opens the file picker on click', () => {
        const click = vi.spyOn(app.el.fileInput, 'click').mockImplementation(() => {});
        app.el.uploadArea.click();
        expect(click).toHaveBeenCalledOnce();
    });

    it.each([['Enter', true], [' ', true], ['Tab', false]])('key %j opens the file picker: %s', (key, opens) => {
        const click = vi.spyOn(app.el.fileInput, 'click').mockImplementation(() => {});
        const e = new KeyboardEvent('keydown', { key, cancelable: true });
        app.el.uploadArea.dispatchEvent(e);
        expect(e.defaultPrevented).toBe(opens);
        expect(click).toHaveBeenCalledTimes(opens ? 1 : 0);
    });

    it('toggles the dragover class on dragover / dragleave', () => {
        const over = new Event('dragover', { cancelable: true });
        app.el.uploadArea.dispatchEvent(over);
        expect(over.defaultPrevented).toBe(true);
        expect(app.el.uploadArea.classList.contains('dragover')).toBe(true);

        const leave = new Event('dragleave', { cancelable: true });
        app.el.uploadArea.dispatchEvent(leave);
        expect(leave.defaultPrevented).toBe(true);
        expect(app.el.uploadArea.classList.contains('dragover')).toBe(false);
    });

    it('processes the first dropped file and clears dragover', () => {
        const file = new File(['x'], 'a.zip');
        app.el.uploadArea.classList.add('dragover');
        const drop = new Event('drop', { cancelable: true });
        drop.dataTransfer = { files: [file] };
        app.el.uploadArea.dispatchEvent(drop);
        expect(drop.defaultPrevented).toBe(true);
        expect(app.el.uploadArea.classList.contains('dragover')).toBe(false);
        expect(app.processFile).toHaveBeenCalledWith(file);
    });

    it('ignores a drop without files', () => {
        const drop = new Event('drop', { cancelable: true });
        drop.dataTransfer = { files: [] };
        app.el.uploadArea.dispatchEvent(drop);
        expect(app.processFile).not.toHaveBeenCalled();
    });

    it('processes the selected file on input change', () => {
        const file = new File(['x'], 'a.zip');
        let files = [file];
        Object.defineProperty(app.el.fileInput, 'files', { get: () => files, configurable: true });
        const clear = vi.spyOn(app.el.fileInput, 'value', 'set').mockImplementation(() => { files = []; });
        app.el.fileInput.dispatchEvent(new Event('change'));
        expect(app.processFile).toHaveBeenCalledWith(file);
        expect(clear).toHaveBeenCalledWith('');
    });

    it('ignores an input change without a file', () => {
        Object.defineProperty(app.el.fileInput, 'files', { value: [], configurable: true });
        app.el.fileInput.dispatchEvent(new Event('change'));
        expect(app.processFile).not.toHaveBeenCalled();
    });

    it('wires the download and new-file buttons', () => {
        const download = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:dl');
        vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
        vi.useFakeTimers();
        app.finalZipBlob = new Blob(['z']);
        app.el.downloadBtn.click();
        expect(download.mock.calls[0][0]).toBe(app.finalZipBlob);

        app.el.newFileBtn.click();
        expect(app.finalZipBlob).toBeNull();
        expect(app.el.uploadSection.style.display).toBe('');
    });
});

describe('processFile', () => {
    let app;
    beforeEach(() => {
        app = makeCompressor();
        vi.spyOn(app, 'showError');
    });

    it('rejects an unsupported file and keeps the finished result', async () => {
        app.finalZipBlob = new Blob(['z']);
        app.showSection('resultSection');
        const file = new File(['data'], 'photo.jpg', { type: 'image/jpeg' });
        await app.processFile(file);
        expect(alert).toHaveBeenCalledWith('errorUnsupported');
        expect(app.finalZipBlob).not.toBeNull();
        expect(app.el.resultSection.style.display).toBe('');
    });

    it('shows an error for a damaged entry that is stored uncompressed', async () => {
        const zip = new JSZip();
        zip.file('a.jpg', 'abc');
        const data = await zip.generateAsync({ type: 'uint8array' });
        data[30 + 'a.jpg'.length] ^= 1;
        await app.processFile(new File([data], 'damaged.zip'));
        expect(app.showError).toHaveBeenCalledWith('errorProcessing');
    });

    it.each(['Photos.ZIP', 'Photos.zip'])('loads %s via JSZip, fills file info and compresses', async (name) => {
        const zip = new JSZip();
        zip.file('a.jpg', 'abc');
        const data = await zip.generateAsync({ type: 'uint8array' });
        const file = new File([data], name);
        const compress = vi.spyOn(app, 'compressImages').mockResolvedValue();

        await app.processFile(file);

        expect(compress).toHaveBeenCalledOnce();
        expect(app.outputName).toBe('Photos-compressed.zip');
        expect(app.originalFileSize).toBe(file.size);
        expect(app.el.fileName.textContent).toBe(name);
        expect(app.el.fileSize.textContent).toBe(`${file.size} Bytes`);
        expect(app.el.originalSize.textContent).toBe(`${file.size} Bytes`);
        expect(app.el.imagesProcessed.textContent).toBe('0/1');
        expect(app.imageFiles.map(f => f.name)).toEqual(['a.jpg']);
        expect(app.el.processingSection.style.display).toBe('');
        expect(app.showError).not.toHaveBeenCalled();
    });

    it('drops entries with unsafe paths from ZIP files', async () => {
        const zip = new JSZip();
        for (const name of ['a.jpg', 'dir\\b.jpg', 'A: photo.jpg', '..\\..\\evil.jpg', 'C:\\evil.txt', 'C:evil.jpg']) zip.file(name, 'x');
        vi.spyOn(app, 'compressImages').mockResolvedValue();

        await app.processFile(new File([await zip.generateAsync({ type: 'uint8array' })], 'in.zip'));

        expect(Object.keys(app.sourceZip.files)).toEqual(['a.jpg', 'dir\\b.jpg', 'A: photo.jpg']);
    });

    it('does not date entries without a timestamp in the future', async () => {
        const zip = new JSZip();
        zip.file('a.jpg', 'x');
        zip.file('notes.txt', 'x');
        const data = await zip.generateAsync({ type: 'uint8array' });
        const view = new DataView(data.buffer, data.byteOffset);
        for (let i = 0; i < data.length - 4; i++) {
            const signature = view.getUint32(i, true);
            if (signature === 0x04034b50) view.setUint32(i + 10, 0, true);
            if (signature === 0x02014b50) view.setUint32(i + 12, 0, true);
        }
        vi.spyOn(app, 'compressImages').mockResolvedValue();

        await app.processFile(new File([data], 'in.zip'));

        const expected = new Date(Date.UTC(1980, 0, 1));
        expect(app.keptFiles[0].date).toEqual(expected);
        const output = await JSZip.loadAsync(await app.sourceZip.generateAsync({ type: 'uint8array' }));
        expect(output.file('notes.txt').date).toEqual(expected);
    });

    it('makes rooted ZIP entries relative without replacing existing ones', async () => {
        const zip = new JSZip();
        for (const name of ['/a.jpg', 'a.jpg', '/dir/b.jpg', '\\c.jpg', '\\\\host\\share\\d.jpg', '/C:/evil.jpg']) zip.file(name, `data of ${name}`);
        vi.spyOn(app, 'compressImages').mockResolvedValue();

        await app.processFile(new File([await zip.generateAsync({ type: 'uint8array' })], 'in.zip'));
        const output = await JSZip.loadAsync(await app.sourceZip.generateAsync({ type: 'uint8array' }));

        const names = Object.keys(output.files).filter(name => !output.files[name].dir);
        expect(names.sort()).toEqual(['a.jpg', 'c.jpg', 'dir/b.jpg', 'host\\share\\d.jpg']);
        expect(await output.file('a.jpg').async('string')).toBe('data of a.jpg');
        expect(await output.file('dir/b.jpg').async('string')).toBe('data of /dir/b.jpg');
        expect(app.imageFiles.map(f => f.name).sort()).toEqual(['a.jpg', 'c.jpg', 'dir/b.jpg', 'host\\share\\d.jpg']);
    });

    it('drops only the unsafe entry when a libarchive path climbs to an existing one', async () => {
        Archive.open.mockResolvedValue({
            extractFiles: vi.fn(),
            getFilesArray: async () => [
                { file: new File(['good'], 'a.jpg'), path: 'dir/' },
                { file: new File(['evil'], 'a.jpg'), path: 'dir/../dir/' },
            ],
            close: vi.fn(),
        });
        vi.spyOn(app, 'compressImages').mockResolvedValue();

        await app.processFile(new File(['x'], 'in.tar'));

        expect(Object.keys(app.sourceZip.files)).toEqual(['dir/', 'dir/a.jpg']);
        expect(await app.sourceZip.file('dir/a.jpg').async('string')).toBe('good');
    });

    it('loads non-ZIP archives via libarchive', async () => {
        const zip = new JSZip();
        zip.file('b.png', 'png');
        const load = vi.spyOn(app, 'loadViaLibarchive').mockResolvedValue(zip);
        vi.spyOn(app, 'compressImages').mockResolvedValue();
        const file = new File(['x'], 'in.rar');

        await app.processFile(file);

        expect(load).toHaveBeenCalledWith(file);
        expect(app.imageFiles.map(f => f.name)).toEqual(['b.png']);
    });

    it('shows errorNoImages when the archive has no images', async () => {
        const zip = new JSZip();
        zip.file('readme.txt', 'hi');
        vi.spyOn(app, 'loadViaLibarchive').mockResolvedValue(zip);
        const compress = vi.spyOn(app, 'compressImages');

        await app.processFile(new File(['x'], 'in.7z'));

        expect(app.showError).toHaveBeenCalledWith('errorNoImages');
        expect(compress).not.toHaveBeenCalled();
        expect(globalThis.alert).toHaveBeenCalledWith('errorNoImages');
    });

    it('shows errorProcessing when loading throws', async () => {
        vi.spyOn(app, 'loadViaLibarchive').mockRejectedValue(new Error('bad'));

        await app.processFile(new File(['x'], 'in.tar'));

        expect(app.showError).toHaveBeenCalledWith('errorProcessing');
        expect(app.el.uploadSection.style.display).toBe('');
    });

    it('shows errorProcessing instead of dropping a damaged entry', async () => {
        const zip = new JSZip();
        zip.file('ok.jpg', 'x');
        zip.file('bad.txt', 'x');
        zip.files['bad.txt'].async = () => Promise.reject(new Error('corrupt'));
        vi.spyOn(app, 'loadViaLibarchive').mockResolvedValue(zip);

        await app.processFile(new File(['x'], 'in.rar'));

        expect(app.showError).toHaveBeenCalledWith('errorProcessing');
        expect(app.finalZipBlob).toBeNull();
    });

    it('reads ZIP entry names written by Windows', async () => {
        const zip = new JSZip();
        zip.file('ma__.jpg', 'x');
        const data = await zip.generateAsync({ type: 'uint8array' });
        for (let i = 0; i < data.length; i++) {
            if (data[i] === 0x5f && data[i + 1] === 0x5f) data.set([0x87, 0xc6], i);
        }
        vi.spyOn(app, 'compressImages').mockResolvedValue();

        await app.processFile(new File([data], 'in.zip'));

        expect(app.imageFiles.map(f => f.name)).toEqual(['maçã.jpg']);
    });

    it('uses a target size that was typed without leaving the field', async () => {
        vi.spyOn(app, 'loadViaLibarchive').mockReturnValue(new Promise(() => {}));
        app.el.maxSize.value = '7';
        app.processFile(new File(['x'], 'in.rar'));
        expect(app.maxSizeMB).toBe(7);
    });

    it('ignores a second file while one is processing, then accepts another', async () => {
        const zip = new JSZip();
        zip.file('a.jpg', 'abc');
        let finishLoading;
        const load = vi.spyOn(app, 'loadViaLibarchive')
            .mockReturnValueOnce(new Promise((r) => { finishLoading = r; }))
            .mockResolvedValue(zip);
        vi.spyOn(app, 'compressImages').mockResolvedValue();

        const first = app.processFile(new File(['x'], 'first.rar'));
        await app.processFile(new File(['x'], 'second.rar'));
        await app.processFile(new File(['x'], 'photo.txt'));

        expect(load).toHaveBeenCalledOnce();
        expect(app.outputName).toBe('first-compressed.zip');
        expect(app.showError).not.toHaveBeenCalled();

        finishLoading(zip);
        await first;
        await app.processFile(new File(['x'], 'third.rar'));
        expect(app.outputName).toBe('third-compressed.zip');
    });

    it('shows an error and accepts files again when libarchive never opens', async () => {
        vi.useFakeTimers();
        Archive.open.mockReturnValue(new Promise(() => {}));

        const run = app.processFile(new File(['x'], 'in.rar'));
        await vi.advanceTimersByTimeAsync(CONFIG.ARCHIVE_OPEN_TIMEOUT_MS);
        await run;

        expect(app.showError).toHaveBeenCalledWith('errorProcessing');
        expect(app.processing).toBe(false);
    });

    it('clears the previous result when a new file starts', async () => {
        app.finalZipBlob = new Blob(['old']);
        app.compressedSize = 3;
        app.updateStats();
        app.updateProgress('complete', 100);
        vi.spyOn(app, 'loadViaLibarchive').mockReturnValue(new Promise(() => {}));

        app.processFile(new File(['x'], 'next.rar'));

        expect(app.finalZipBlob).toBeNull();
        expect(app.el.fileName.textContent).toBe('next.rar');
        expect(app.el.progressText.textContent).toBe('loadingArchive');
        expect(app.el.progressFill.style.width).toBe('0%');
        expect(app.el.compressedSize.textContent).toBe('-');
        expect(app.el.savingsPercent.textContent).toBe('-');
    });
});

describe('loadViaLibarchive', () => {
    it('copies extracted File entries into a JSZip with normalized paths and closes the archive', async () => {
        const app = makeCompressor();
        const close = vi.fn();
        Archive.open.mockResolvedValue({
            extractFiles: vi.fn(),
            getFilesArray: async () => [
                { file: new File(['abc'], 'a.jpg'), path: './dir/' },
                { file: { name: 'stub' }, path: '' },
            ],
            close,
        });

        const progress = vi.spyOn(app, 'updateProgress');
        const file = new File(['x'], 'in.tar');
        const zip = await app.loadViaLibarchive(file);

        expect(Archive.open).toHaveBeenCalledWith(file);
        expect(progress).toHaveBeenCalledWith('extractingArchive', CONFIG.PROGRESS.EXTRACTING);

        expect(Object.keys(zip.files)).toEqual(['dir/', 'dir/a.jpg']);
        expect(await zip.file('dir/a.jpg').async('string')).toBe('abc');
        expect(close).toHaveBeenCalledOnce();
    });

    it('closes the archive when extraction fails', async () => {
        const app = makeCompressor();
        const close = vi.fn();
        Archive.open.mockResolvedValue({ extractFiles: () => Promise.reject(new Error('corrupt')), close });

        await expect(app.loadViaLibarchive(new File(['x'], 'in.rar'))).rejects.toThrow('corrupt');
        expect(close).toHaveBeenCalledOnce();
    });
});

describe('extractFiles', () => {
    async function extract(files) {
        const app = makeCompressor();
        app.sourceZip = new JSZip();
        for (const [name, data] of Object.entries(files)) app.sourceZip.file(name, data);
        await app.extractFiles();
        return app;
    }

    it('converts BMP and still GIF files to unused .png names', async () => {
        const app = await extract({
            'a.bmp': 'x', 'still.GIF': makeGif(1), 'b.bmp': 'x', 'b.gif': makeGif(1), 'B.PNG': 'x', 'c.webp': 'x',
        });
        expect(app.imageFiles.map(f => [f.name, f.outputName])).toEqual([
            ['a.bmp', 'a.png'], ['still.GIF', 'still.png'], ['b.bmp', 'b-1.png'], ['b.gif', 'b-2.png'], ['B.PNG', 'B.PNG'], ['c.webp', 'c.webp'],
        ]);
        expect(app.keptFiles).toEqual([]);
    });

    it('does not give a converted image the name of a folder', async () => {
        const app = await extract({ 'scan.bmp': 'x', 'Scan.png/page.txt': 'x' });
        expect(app.imageFiles[0].outputName).toBe('scan-1.png');
    });

    it('keeps only empty folders', async () => {
        const app = makeCompressor();
        app.sourceZip = new JSZip();
        app.sourceZip.folder('a/empty');
        app.sourceZip.file('b/photo.jpg', 'x');
        await app.extractFiles();
        expect(app.keptFiles.map(f => [f.name, f.dir])).toEqual([['a/empty/', true]]);
    });

    it('warns about a GIF it cannot check', async () => {
        vi.stubGlobal('GifReader', undefined);
        const app = await extract({ 'still.gif': makeGif(1) });
        expect(app.keptFiles.map(f => f.name)).toEqual(['still.gif']);
        expect(console.warn).toHaveBeenCalledOnce();
    });

    it('keeps animated and unreadable GIF files untouched', async () => {
        const app = await extract({ 'move.gif': makeGif(3), 'broken.gif': 'not a gif' });
        expect(app.imageFiles).toEqual([]);
        expect(app.keptFiles.map(f => f.name)).toEqual(['move.gif', 'broken.gif']);
        expect(app.hasImages).toBe(true);
    });

    it('finds no images among other files', async () => {
        const app = await extract({ 'notes.txt': 'x', '.hidden.jpg': 'x' });
        expect(app.hasImages).toBe(false);
    });

    it('separates images from kept files', async () => {
        const app = makeCompressor();
        const zip = new JSZip();
        zip.file('a.jpg', 'a');
        zip.file('b.txt', 'b');
        zip.file('__MACOSX/c.jpg', 'c');
        zip.file('.hidden.png', 'd');
        zip.file('noext', 'e');
        zip.folder('dir');
        zip.file('dir/E.PNG', 'ee');
        zip.file('İzmir.JPG', 'f');
        app.sourceZip = zip;

        await app.extractFiles();

        expect(app.imageFiles.map(f => f.name)).toEqual(['a.jpg', 'dir/E.PNG', 'İzmir.JPG']);
        expect(app.keptFiles.map(f => f.name)).toEqual(['b.txt', '__MACOSX/c.jpg', '.hidden.png', 'noext']);
        expect(app.imageFiles[1].extension).toBe('.png');
        expect(app.imageFiles[1].originalSize).toBe(2);
    });

    it('keeps animated PNG and WebP files untouched', async () => {
        const app = await extract({
            'move.png': '.PNG\r\n\x1a\n\0\0\0\x08acTL', 'move.webp': 'RIFF\0\0\0\0WEBPVP8X\n\0\0\0\x02', 'still.webp': 'RIFF\0\0\0\0WEBPVP8 ',
        });
        expect(app.keptFiles.map(f => f.name)).toEqual(['move.png', 'move.webp']);
        expect(app.imageFiles.map(f => f.name)).toEqual(['still.webp']);
    });
});

describe('kept files', () => {
    it('stay in the compressed output and count toward the target', async () => {
        const app = makeCompressor(0.1);
        const zip = new JSZip();
        const date = new Date(Date.UTC(2020, 0, 2, 3, 4, 6));
        const notes = Array.from({ length: 4000 }, () => Math.random()).join();
        zip.file('photo.jpg', new Uint8Array(200000));
        zip.file('docs/notes.txt', notes, { date });
        zip.file('__MACOSX/._photo.jpg', 'meta');
        zip.file('move.gif', makeGif(2));
        zip.folder('docs/empty');
        const seen = [];
        vi.spyOn(app, 'compressImage').mockImplementation(async (_, ratio) => {
            seen.push(ratio);
            return new Blob([crypto.getRandomValues(new Uint8Array(Math.round(60000 * ratio)))]);
        });

        await app.processFile(new File([await zip.generateAsync({ type: 'uint8array' })], 'in.zip'));

        const output = await JSZip.loadAsync(app.finalZipBlob);
        const names = Object.keys(output.files).filter(name => !output.files[name].dir);
        expect(names.sort()).toEqual(['__MACOSX/._photo.jpg', 'docs/notes.txt', 'move.gif', 'photo.jpg']);
        expect(output.files['docs/empty/'].dir).toBe(true);
        expect(await output.file('docs/notes.txt').async('string')).toBe(notes);
        expect(output.file('docs/notes.txt').date).toEqual(date);
        expect(await output.file('move.gif').async('uint8array')).toEqual(makeGif(2));
        expect(app.keptZipSize).toBeGreaterThan(20000);
        expect(seen[0]).toBeCloseTo((0.1 * 1024 * 1024 - app.keptZipSize) * 0.85 / 200000);
        expect(app.finalZipBlob.size).toBeLessThanOrEqual(0.1 * 1024 * 1024);
    });

    it('do not count folders shared with images', async () => {
        const app = makeCompressor();
        app.keptFiles = [{ name: 'a/b/notes.txt', data: new Blob(['x']), date: new Date() }];
        const generate = vi.spyOn(app, 'generateZipBlob');
        await app.measureKeptFiles();
        expect(Object.keys(generate.mock.calls[0][0].files)).toEqual(['a/b/notes.txt']);
    });

    it('are included in the size shown for each iteration', async () => {
        const app = makeCompressor();
        app.keptZipSize = 1000;
        vi.spyOn(app, 'compressAllImages').mockResolvedValue([]);
        vi.spyOn(app, 'generateZipBlob').mockResolvedValue({ size: 500 });
        expect((await app.runCompressionIteration(0.4, 0)).zipSize).toBe(500);
        expect(app.compressedSize).toBe(1500);
    });
});

describe('compressToTarget', () => {
    it.each([
        ['stops only when the images fit, however large the kept files are', 3],
        ['does not accept images squeezed far below the space left for them', 0.1],
    ])('%s', async (_, growth) => {
        const app = makeCompressor();
        const target = 50 * 1024 * 1024;
        const room = 200000;
        app.keptZipSize = target - room;
        app.imageFiles = [{ originalSize: 1e6 }];
        let imagesSize;
        vi.spyOn(app, 'compressAllImages').mockImplementation(async (ratio) => {
            imagesSize = 1e6 * ratio * growth;
            return [];
        });
        vi.spyOn(app, 'generateZipBlob').mockImplementation(async () => ({ size: imagesSize }));

        await app.compressToTarget(target);

        expect(imagesSize).toBeLessThanOrEqual(room);
        expect(imagesSize).toBeGreaterThan(growth > 1 ? room * CONFIG.ACCEPTABLE_LOW * 0.9 : room * 0.45);
    });

    it('squeezes the images to the minimum when the kept files alone exceed the target', async () => {
        const app = makeCompressor();
        app.keptZipSize = 2000;
        app.imageFiles = [{ originalSize: 1e6 }];
        const run = vi.spyOn(app, 'runCompressionIteration').mockResolvedValue({ zip: new JSZip(), zipSize: 500 });

        await app.compressToTarget(1000);

        expect(run.mock.calls.every(([ratio]) => ratio === CONFIG.MIN_COMPRESSION_RATIO)).toBe(true);
    });
});

describe('generateZipBlob', () => {
    it('deflates at the requested level', async () => {
        const app = makeCompressor();
        const generateAsync = vi.fn();
        app.generateZipBlob({ generateAsync }, 9);
        expect(generateAsync).toHaveBeenCalledWith({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 9 } });
    });
});

describe('trySkipCompression', () => {
    it('returns null without zipping when images exceed the image budget', async () => {
        const app = makeCompressor();
        app.imageFiles = [{ originalSize: 1000 }];
        const gen = vi.spyOn(app, 'generateZipBlob');
        expect(await app.trySkipCompression(1000)).toBeNull();
        expect(gen).not.toHaveBeenCalled();
    });

    it('returns null when the re-zipped archive exceeds the target', async () => {
        const app = makeCompressor();
        app.imageFiles = [{ originalSize: 10 }];
        vi.spyOn(app, 'generateZipBlob').mockResolvedValue({ size: 2000 });
        expect(await app.trySkipCompression(1000)).toBeNull();
    });

    it('returns the source archive re-zipped at the final level when it already fits', async () => {
        const app = makeCompressor();
        app.imageFiles = [{ originalSize: 10 }];
        app.sourceZip = 'source';
        const gen = vi.spyOn(app, 'generateZipBlob').mockResolvedValue({ size: 1000 });
        expect(await app.trySkipCompression(1000)).toEqual({ size: 1000 });
        expect(gen).toHaveBeenCalledWith('source', CONFIG.ZIP_FINAL_LEVEL);
    });

    it('leaves room for the kept files', async () => {
        const app = makeCompressor();
        app.imageFiles = [{ originalSize: 500 }];
        app.keptZipSize = 600;
        const gen = vi.spyOn(app, 'generateZipBlob');
        expect(await app.trySkipCompression(1000)).toBeNull();
        expect(gen).not.toHaveBeenCalled();
    });
});

describe('runCompressionIteration', () => {
    it('zips compressed images and records the size', async () => {
        const app = makeCompressor();
        const compressAll = vi.spyOn(app, 'compressAllImages').mockResolvedValue([{ name: 'a.jpg', data: new Blob(['abc']) }]);

        const generate = vi.spyOn(app, 'generateZipBlob');

        const { zip, zipSize } = await app.runCompressionIteration(0.4, 1);

        expect(generate).toHaveBeenCalledWith(zip, CONFIG.ZIP_TEST_LEVEL);
        expect(app.el.compressedSize.textContent).toBe(`${zipSize} Bytes`);
        expect(app.el.progressPercent.textContent).toBe('18%');
        expect(app.el.progressFill.style.width).toBe('18%');
        expect(compressAll).toHaveBeenCalledWith(0.4);
        expect(Object.keys(zip.files)).toEqual(['a.jpg']);
        expect(app.compressedSize).toBe(zipSize);
        expect(app.el.progressText.textContent).toBe('compressionIteration:2');
        expect({ ...app.el.progressText.dataset }).toEqual({ i18n: 'compressionIteration', i18nArgs: '2' });
    });
});

describe('findBestZip', () => {
    it('gives up after MAX_CONSECUTIVE_FAILURES and reduces ratio after each failure', async () => {
        const app = makeCompressor();
        app.imageFiles = [{ originalSize: 1000 }];
        const spy = vi.spyOn(app, 'runCompressionIteration').mockRejectedValue(new Error('boom'));

        await expect(app.findBestZip(1000)).rejects.toThrow('Failed to create compressed ZIP');

        expect(spy).toHaveBeenCalledTimes(CONFIG.MAX_CONSECUTIVE_FAILURES);
        const [first] = spy.mock.calls[0];
        const [second] = spy.mock.calls[1];
        expect(second).toBeCloseTo(first * CONFIG.RATIO_DECREASE);
    });

    it('keeps the ratio at the minimum after a failure', async () => {
        const app = makeCompressor();
        app.imageFiles = [{ originalSize: 1e9 }];
        const spy = vi.spyOn(app, 'runCompressionIteration')
            .mockRejectedValueOnce(new Error('a'))
            .mockResolvedValueOnce({ zip: 'fit', zipSize: 900 });

        await app.findBestZip(1000);

        expect(spy.mock.calls[1][0]).toBe(CONFIG.MIN_COMPRESSION_RATIO);
    });

    it('returns the best result rather than the last one', async () => {
        const app = makeCompressor();
        app.imageFiles = [{ originalSize: 10000 }];
        const spy = vi.spyOn(app, 'runCompressionIteration').mockResolvedValue({ zip: 'last', zipSize: 1100 })
            .mockResolvedValueOnce({ zip: 'first', zipSize: 5000 })
            .mockResolvedValueOnce({ zip: 'best', zipSize: 700 });

        expect(await app.findBestZip(1000)).toBe('best');
        expect(spy.mock.calls[2][0]).toBeCloseTo(spy.mock.calls[1][0] * CONFIG.RATIO_INCREASE);
    });

    it('stops after MAX_ITERATIONS', async () => {
        const app = makeCompressor();
        app.imageFiles = [{ originalSize: 1000 }];
        const spy = vi.spyOn(app, 'runCompressionIteration')
            .mockImplementation(async (_, iteration) => ({ zip: 'z', zipSize: iteration % 2 ? 500 : 2000 }));

        await app.findBestZip(1000);

        expect(spy).toHaveBeenCalledTimes(CONFIG.MAX_ITERATIONS);
    });

    it.each([
        ['minimum', 5000, 'MIN_COMPRESSION_RATIO'],
        ['maximum', 100, 'MAX_COMPRESSION_RATIO'],
    ])('keeps going while the size does not change until the ratio is at its %s', async (_, zipSize, limit) => {
        const app = makeCompressor();
        app.imageFiles = [{ originalSize: 2000 }];
        const zip = { id: 'z' };
        const spy = vi.spyOn(app, 'runCompressionIteration').mockResolvedValue({ zip, zipSize });

        expect(await app.findBestZip(1000)).toBe(zip);

        const ratios = spy.mock.calls.map(([ratio]) => ratio);
        expect(ratios.at(-1)).toBe(CONFIG[limit]);
        expect(new Set(ratios).size).toBe(ratios.length);
        expect(ratios.length).toBeGreaterThan(5);
    });

    it('stops as soon as a result is within target', async () => {
        const app = makeCompressor();
        app.imageFiles = [{ originalSize: 10000 }];
        const spy = vi.spyOn(app, 'runCompressionIteration')
            .mockResolvedValueOnce({ zip: 'big', zipSize: 5000 })
            .mockResolvedValueOnce({ zip: 'fit', zipSize: 900 });

        expect(await app.findBestZip(1000)).toBe('fit');
        expect(spy).toHaveBeenCalledTimes(2);
        expect(spy.mock.calls[1][0]).toBeCloseTo(spy.mock.calls[0][0] * CONFIG.RATIO_DECREASE);
    });

    it('resets the failure counter after a success', async () => {
        const app = makeCompressor();
        app.imageFiles = [{ originalSize: 10000 }];
        const spy = vi.spyOn(app, 'runCompressionIteration')
            .mockRejectedValueOnce(new Error('a'))
            .mockRejectedValueOnce(new Error('b'))
            .mockResolvedValueOnce({ zip: 'big', zipSize: 5000 })
            .mockRejectedValueOnce(new Error('c'))
            .mockRejectedValueOnce(new Error('d'))
            .mockResolvedValueOnce({ zip: 'fit', zipSize: 950 });

        expect(await app.findBestZip(1000)).toBe('fit');
        expect(spy).toHaveBeenCalledTimes(6);
    });
});

describe('compressImages', () => {
    it('finishes with the source archive when compression can be skipped', async () => {
        const app = makeCompressor();
        app.originalFileSize = 2000;
        app.imageFiles = [imageFile];
        vi.spyOn(app, 'trySkipCompression').mockResolvedValue({ size: 500 });
        const find = vi.spyOn(app, 'findBestZip');

        await app.compressImages();

        expect(find).not.toHaveBeenCalled();
        expect(app.finalZipBlob).toEqual({ size: 500 });
        expect(app.el.imagesProcessed.textContent).toBe('1/1');
        expect(app.el.progressText.textContent).toBe('complete');
        expect(app.el.progressPercent.textContent).toBe('100%');
        expect(app.el.resultSection.style.display).toBe('');
    });

    it('finalizes the best zip at the final level and shows results', async () => {
        const app = makeCompressor(2);
        app.originalFileSize = 4000;
        const skip = vi.spyOn(app, 'trySkipCompression').mockResolvedValue(null);
        const find = vi.spyOn(app, 'findBestZip').mockResolvedValue('best');
        const progress = vi.spyOn(app, 'updateProgress');
        const gen = vi.spyOn(app, 'generateZipBlob').mockResolvedValue({ size: 1000 });

        await app.compressImages();

        expect(skip).toHaveBeenCalledWith(2 * 1024 * 1024);
        expect(find).toHaveBeenCalledWith(2 * 1024 * 1024);
        expect(progress.mock.calls).toEqual([
            ['analyzingImages', CONFIG.PROGRESS.ANALYZING],
            ['finalizing', CONFIG.PROGRESS.FINALIZING],
            ['complete', CONFIG.PROGRESS.COMPLETE],
        ]);
        expect(app.el.finalSize.textContent).toBe('1000 Bytes');
        expect(gen).toHaveBeenCalledWith('best', CONFIG.ZIP_FINAL_LEVEL);
        expect(app.finalZipBlob).toEqual({ size: 1000 });
        expect(app.el.compressedSize.textContent).toBe('1000 Bytes');
        expect(app.el.savingsPercent.textContent).toBe('75.0%');
        expect(app.el.spaceSaved.textContent).toBe('2.93 KB (75.0%)');
        expect(app.el.resultSection.style.display).toBe('');
    });
});

describe('compressAllImages', () => {
    it('keeps the original name when a converted image falls back to its original bytes', async () => {
        const app = makeCompressor();
        app.imageFiles = [{ ...imageFile, name: 'a.bmp', outputName: 'a.png' }];
        vi.spyOn(app, 'compressImage').mockRejectedValue(new Error('x'));

        const [result] = await app.compressAllImages(0.5);

        expect(result).toEqual({ name: 'a.bmp', data: imageFile.originalData });
    });

    it('compresses larger-than-average images more aggressively', async () => {
        const app = makeCompressor();
        app.imageFiles = [{ ...imageFile, originalSize: 300 }, { ...imageFile, originalSize: 100 }];
        const compress = vi.spyOn(app, 'compressImage').mockResolvedValue(new Blob(['ok']));

        await app.compressAllImages(0.6);

        expect(compress.mock.calls[0][1]).toBeCloseTo(0.52);
        expect(compress.mock.calls[1][1]).toBeCloseTo(0.6);
    });

    it('uses the original bytes when an image fails to compress', async () => {
        const app = makeCompressor();
        app.imageFiles = [imageFile, { ...imageFile, name: 'b.bmp', outputName: 'b.png' }];
        vi.spyOn(app, 'compressImage')
            .mockRejectedValueOnce(new Error('x'))
            .mockResolvedValueOnce(new Blob(['ok']));

        app.processedImages = 2;
        const result = await app.compressAllImages(0.5);

        expect(result.map(r => r.name)).toEqual(['a.jpg', 'b.png']);
        expect(result[0].data.size).toBe(3);
        expect(result[1].data.size).toBe(2);
        expect(app.el.imagesProcessed.textContent).toBe('2/2');
    });
});

describe('compressAllImages with a result that is not smaller', () => {
    it.each([
        ['a.png', 'a.png', 'the original'],
        ['a.bmp', 'a.png', 'the converted image'],
    ])('for %s saved as %s uses %s', async (name, outputName, used) => {
        const app = makeCompressor();
        app.imageFiles = [{ ...imageFile, name, outputName }];
        const converted = new Blob(['abc']);
        vi.spyOn(app, 'compressImage').mockResolvedValue(converted);

        const [result] = await app.compressAllImages(0.5);

        expect(result).toEqual({ name: outputName, data: expect.any(Blob) });
        expect(result.data).toBe(used === 'the original' ? imageFile.originalData : converted);
    });
});

describe('compressImage', () => {
    beforeEach(() => {
        vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock');
        vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    });

    function stubLoadingImage() {
        vi.stubGlobal('Image', class {
            width = 100;
            height = 80;
            set src(url) { Promise.resolve().then(() => url === 'blob:mock' ? this.onload() : this.onerror()); }
        });
    }

    it('resolves with the rendered blob on success', async () => {
        vi.useFakeTimers();
        stubLoadingImage();
        const app = makeCompressor();
        const rendered = new Blob(['rendered!']);
        vi.spyOn(app, 'renderToBlob').mockResolvedValue(rendered);

        expect(await app.compressImage(imageFile, 0.5)).toBe(rendered);
        expect(URL.createObjectURL.mock.calls[0][0]).toBe(imageFile.originalData);
        expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock');
        expect(vi.getTimerCount()).toBe(0);
    });

    it('rejects and releases the blob URL when rendering fails', async () => {
        stubLoadingImage();
        const app = makeCompressor();
        vi.spyOn(app, 'renderToBlob').mockRejectedValue(new Error('canvas'));

        await expect(app.compressImage(imageFile, 0.5)).rejects.toThrow('canvas');
        expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock');
    });

    it('rejects and releases the blob URL when the image fails to load', async () => {
        vi.stubGlobal('Image', class {
            set src(_url) { Promise.resolve().then(() => this.onerror()); }
        });
        const app = makeCompressor();

        await expect(app.compressImage(imageFile, 0.5)).rejects.toThrow('Failed to load image');
        expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock');
    });

    it('rejects after IMAGE_TIMEOUT_MS even when rendering finishes late', async () => {
        vi.useFakeTimers();
        stubLoadingImage();
        const app = makeCompressor();
        let finishRender;
        vi.spyOn(app, 'renderToBlob').mockReturnValue(new Promise((r) => { finishRender = r; }));

        const rejection = expect(app.compressImage(imageFile, 0.5)).rejects.toThrow('Timed out');
        await vi.advanceTimersByTimeAsync(CONFIG.IMAGE_TIMEOUT_MS);
        finishRender(new Blob(['late result']));
        await rejection;

        expect(URL.revokeObjectURL).toHaveBeenCalledOnce();
        expect(vi.getTimerCount()).toBe(0);
    });
});

describe('renderToBlob', () => {
    let ctx;
    let toBlob;

    beforeEach(() => {
        ctx = { drawImage: vi.fn() };
        vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx);
        toBlob = vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb, type) => cb(new Blob(['out'], { type })));
    });

    it('scales by sqrt(ratio) and exports with the mapped MIME type and quality', async () => {
        const app = makeCompressor();

        const img = { width: 400, height: 200 };
        const blob = await app.renderToBlob(img, { extension: '.jpg' }, 0.25);

        expect(blob.size).toBe(3);
        expect(ctx.drawImage).toHaveBeenCalledWith(img, 0, 0, 200, 100);
        expect(ctx.imageSmoothingQuality).toBe('high');
        expect(HTMLCanvasElement.prototype.getContext).toHaveBeenCalledWith('2d');
        expect(toBlob.mock.calls[0][1]).toBe('image/jpeg');
        expect(toBlob.mock.calls[0][2]).toBeCloseTo(0.3);
    });

    it('exports PNG without quality', async () => {
        const app = makeCompressor();
        await app.renderToBlob({ width: 100, height: 100 }, { extension: '.png' }, 1);
        expect(toBlob.mock.calls[0][1]).toBe('image/png');
        expect(toBlob.mock.calls[0][2]).toBeUndefined();
    });

    it('rejects when the canvas cannot be exported', async () => {
        toBlob.mockImplementation((cb) => cb(null));
        const app = makeCompressor();
        await expect(app.renderToBlob({ width: 100, height: 100 }, { extension: '.jpg' }, 1)).rejects.toThrow('Failed to export canvas');
    });

    it('rejects a PNG returned by a browser that cannot encode WebP', async () => {
        toBlob.mockImplementation((cb) => cb(new Blob(['out'], { type: 'image/png' })));
        const app = makeCompressor();
        await expect(app.renderToBlob({ width: 100, height: 100 }, { extension: '.webp' }, 1)).rejects.toThrow('Failed to export canvas');
    });
});

describe('updateStats', () => {
    it('reports 0.0% savings when there is no base size', () => {
        const app = makeCompressor();
        app.compressedSize = 500;
        app.updateStats();
        expect(app.el.compressedSize.textContent).toBe('500 Bytes');
        expect(app.el.savingsPercent.textContent).toBe('0.0%');
    });

    it('shows a dash when nothing is compressed yet', () => {
        const app = makeCompressor();
        app.el.compressedSize.textContent = '1 MB';
        app.el.savingsPercent.textContent = '50.0%';
        app.updateStats();
        expect(app.el.compressedSize.textContent).toBe('-');
        expect(app.el.savingsPercent.textContent).toBe('-');
        expect(app.el.imagesProcessed.textContent).toBe('0/0');
    });
});

describe('downloadCompressedZip', () => {
    it('does nothing without a final blob', () => {
        const app = makeCompressor();
        const create = vi.spyOn(URL, 'createObjectURL');
        app.downloadCompressedZip();
        expect(create).not.toHaveBeenCalled();
    });

    it('clicks a temporary anchor with the output name and revokes the URL later', () => {
        vi.useFakeTimers();
        const app = makeCompressor();
        app.finalZipBlob = new Blob(['zip']);
        app.outputName = 'out-compressed.zip';
        vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:dl');
        const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
        const clicked = [];
        vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () {
            clicked.push({ href: this.href, download: this.download, attached: this.isConnected });
        });

        app.downloadCompressedZip();

        expect(clicked).toEqual([{ href: 'blob:dl', download: 'out-compressed.zip', attached: true }]);
        expect(document.querySelector('a[download]')).toBeNull();
        expect(revoke).not.toHaveBeenCalled();
        vi.advanceTimersByTime(CONFIG.URL_REVOKE_DELAY_MS);
        expect(revoke).toHaveBeenCalledWith('blob:dl');
    });
});
