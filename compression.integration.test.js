import { randomBytes } from 'node:crypto';
import JSZip from 'jszip';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { CONFIG } from './compression.js';
import { makeCompressor } from './test-helpers.js';

vi.mock('./libarchive.js', () => ({ Archive: { open: vi.fn() } }));
vi.mock('./i18n.js', () => ({ t: (key) => key }));

async function buildTestZip(imageCount, imageSize) {
    const zip = new JSZip();
    for (let i = 0; i < imageCount; i++) zip.file(`image_${i}.jpg`, randomBytes(imageSize));
    return zip.generateAsync({ type: 'arraybuffer' });
}

// ─── Browser globals: JSZip, Image, canvas and object URLs are mocked ─────────
class MockImage {
    width = 800;
    height = 800;
    set src(_url) { Promise.resolve().then(() => this.onload()); }
}

const realCreateElement = document.createElement.bind(document);

function makeMockCanvas() {
    const canvas = { width: 0, height: 0 };
    canvas.getContext = () => ({ drawImage: () => {} });
    // JSZip 3.x doesn't support Node's Blob — return a Uint8Array instead.
    // Use crypto random bytes so DEFLATE can't compress them away; size is
    // proportional to canvas area so the convergence loop can adjust it.
    canvas.toBlob = (callback, type) => {
        const size = Math.max(1, Math.floor(canvas.width * canvas.height * 4 / 10));
        callback(Object.assign(randomBytes(size), { type, size }));
    };
    return canvas;
}

vi.stubGlobal('JSZip', JSZip);
vi.stubGlobal('Image', MockImage);
vi.spyOn(document, 'createElement').mockImplementation((tag) => tag === 'canvas' ? makeMockCanvas() : realCreateElement(tag));
URL.createObjectURL = () => 'blob:mock';
URL.revokeObjectURL = () => {};

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('compressImages — convergence', () => {
    beforeEach(() => {
        vi.spyOn(console, 'log').mockImplementation(() => {});
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        vi.spyOn(console, 'error').mockImplementation(() => {});
    });

    it('final ZIP size is within 80–100% of target when images need compression', async () => {
        // 5 images of 50 KB → 250 KB in total
        const zipArrayBuffer = await buildTestZip(5, 50_000);
        const targetMB = 0.1; // 100 KB target — well below the ~250 KB originals
        const targetBytes = targetMB * 1024 * 1024;

        const app = makeCompressor(targetMB);
        app.sourceZip = await JSZip.loadAsync(zipArrayBuffer);
        await app.extractFiles();
        await app.compressImages();

        const finalSize = app.finalZipBlob.size;
        expect(finalSize).toBeGreaterThanOrEqual(targetBytes * CONFIG.ACCEPTABLE_LOW);
        expect(finalSize).toBeLessThanOrEqual(targetBytes * CONFIG.ACCEPTABLE_HIGH);
    }, 30_000);

    it('converges on a larger ZIP with many bigger images', async () => {
        // 20 images of 200 KB → 4 MB in total
        const zipArrayBuffer = await buildTestZip(20, 200_000);
        const targetMB = 1; // 1 MB target — well below the ~4 MB originals
        const targetBytes = targetMB * 1024 * 1024;

        const app = makeCompressor(targetMB);
        app.sourceZip = await JSZip.loadAsync(zipArrayBuffer);
        await app.extractFiles();
        await app.compressImages();

        const finalSize = app.finalZipBlob.size;
        expect(finalSize).toBeGreaterThanOrEqual(targetBytes * CONFIG.ACCEPTABLE_LOW);
        expect(finalSize).toBeLessThanOrEqual(targetBytes * CONFIG.ACCEPTABLE_HIGH);
    }, 60_000);

    it('skips compression and returns original ZIP when images already fit', async () => {
        const zipArrayBuffer = await buildTestZip(2, 300);
        const targetMB = 1; // 1 MB target — much larger than 600 bytes of images

        const app = makeCompressor(targetMB);
        app.sourceZip = await JSZip.loadAsync(zipArrayBuffer);
        await app.extractFiles();
        const findBestZip = vi.spyOn(app, 'findBestZip');
        await app.compressImages();

        // Should have skipped iteration entirely
        expect(findBestZip).not.toHaveBeenCalled();
        expect(app.finalZipBlob.size).toBeLessThanOrEqual(targetMB * 1024 * 1024);
    }, 10_000);
});
