import { randomBytes } from 'node:crypto';
import JSZip from 'jszip';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { CONFIG } from './compression.js';
import { makeCompressor } from './test-helpers.js';

vi.mock('./libarchive.js', () => ({ Archive: { init: () => {}, open: vi.fn() } }));
vi.mock('./i18n.js', () => ({ t: (key) => key, setLang: () => {}, getLang: () => 'en' }));

// ─── Minimal valid JPEG (1×1 red pixel, 332 bytes) ───────────────────────────
const JPEG_1X1 = Uint8Array.from([
    0xff,0xd8,0xff,0xe0,0x00,0x10,0x4a,0x46,0x49,0x46,0x00,0x01,0x01,0x00,0x00,0x01,
    0x00,0x01,0x00,0x00,0xff,0xdb,0x00,0x43,0x00,0x08,0x06,0x06,0x07,0x06,0x05,0x08,
    0x07,0x07,0x07,0x09,0x09,0x08,0x0a,0x0c,0x14,0x0d,0x0c,0x0b,0x0b,0x0c,0x19,0x12,
    0x13,0x0f,0x14,0x1d,0x1a,0x1f,0x1e,0x1d,0x1a,0x1c,0x1c,0x20,0x24,0x2e,0x27,0x20,
    0x22,0x2c,0x23,0x1c,0x1c,0x28,0x37,0x29,0x2c,0x30,0x31,0x34,0x34,0x34,0x1f,0x27,
    0x39,0x3d,0x38,0x32,0x3c,0x2e,0x33,0x34,0x32,0xff,0xc0,0x00,0x0b,0x08,0x00,0x01,
    0x00,0x01,0x01,0x01,0x11,0x00,0xff,0xc4,0x00,0x1f,0x00,0x00,0x01,0x05,0x01,0x01,
    0x01,0x01,0x01,0x01,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x01,0x02,0x03,0x04,
    0x05,0x06,0x07,0x08,0x09,0x0a,0x0b,0xff,0xc4,0x00,0xb5,0x10,0x00,0x02,0x01,0x03,
    0x03,0x02,0x04,0x03,0x05,0x05,0x04,0x04,0x00,0x00,0x01,0x7d,0x01,0x02,0x03,0x00,
    0x04,0x11,0x05,0x12,0x21,0x31,0x41,0x06,0x13,0x51,0x61,0x07,0x22,0x71,0x14,0x32,
    0x81,0x91,0xa1,0x08,0x23,0x42,0xb1,0xc1,0x15,0x52,0xd1,0xf0,0x24,0x33,0x62,0x72,
    0x82,0x09,0x0a,0x16,0x17,0x18,0x19,0x1a,0x25,0x26,0x27,0x28,0x29,0x2a,0x34,0x35,
    0x36,0x37,0x38,0x39,0x3a,0x43,0x44,0x45,0x46,0x47,0x48,0x49,0x4a,0x53,0x54,0x55,
    0x56,0x57,0x58,0x59,0x5a,0x63,0x64,0x65,0x66,0x67,0x68,0x69,0x6a,0x73,0x74,0x75,
    0x76,0x77,0x78,0x79,0x7a,0x83,0x84,0x85,0x86,0x87,0x88,0x89,0x8a,0x92,0x93,0x94,
    0x95,0x96,0x97,0x98,0x99,0x9a,0xa2,0xa3,0xa4,0xa5,0xa6,0xa7,0xa8,0xa9,0xaa,0xb2,
    0xb3,0xb4,0xb5,0xb6,0xb7,0xb8,0xb9,0xba,0xc2,0xc3,0xc4,0xc5,0xc6,0xc7,0xc8,0xc9,
    0xca,0xd2,0xd3,0xd4,0xd5,0xd6,0xd7,0xd8,0xd9,0xda,0xe1,0xe2,0xe3,0xe4,0xe5,0xe6,
    0xe7,0xe8,0xe9,0xea,0xf1,0xf2,0xf3,0xf4,0xf5,0xf6,0xf7,0xf8,0xf9,0xfa,0xff,0xda,
    0x00,0x08,0x01,0x01,0x00,0x00,0x3f,0x00,0xfb,0xd5,0xff,0xd9,
]);

// ─── Build a ZIP containing N copies of the JPEG with padded data ─────────────
async function buildTestZip(imageCount, paddingBytesEach) {
    const zip = new JSZip();
    for (let i = 0; i < imageCount; i++) {
        // Pad the JPEG to simulate a larger image file
        const data = new Uint8Array(JPEG_1X1.length + paddingBytesEach);
        data.set(JPEG_1X1);
        zip.file(`image_${i}.jpg`, data);
    }
    return zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE', compressionOptions: { level: 1 } });
}

async function buildDominantImageZip() {
    const zip = new JSZip();
    for (const [name, padding] of [['dominant.jpg', 227_000], ['small-1.jpg', 9_000], ['small-2.jpg', 137], ['small-3.jpg', 295]]) {
        const data = new Uint8Array(JPEG_1X1.length + padding);
        data.set(JPEG_1X1);
        zip.file(name, data);
    }
    zip.file('notes.txt', '12345678');
    return zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE', compressionOptions: { level: 1 } });
}

// ─── Browser globals: JSZip, Image, canvas and object URLs are mocked ─────────
class MockImage {
    width = 0;
    height = 0;
    onload = null;
    onerror = null;
    set src(_url) {
        Promise.resolve().then(() => {
            this.width = 800;
            this.height = 800;
            if (this.onload) this.onload();
        });
    }
}

const realCreateElement = document.createElement.bind(document);

function makeMockCanvas() {
    const canvas = { width: 0, height: 0 };
    canvas.getContext = () => ({
        imageSmoothingEnabled: true,
        imageSmoothingQuality: 'high',
        drawImage: () => {},
    });
    // JSZip 3.x doesn't support Node's Blob — return a Uint8Array instead.
    // Use crypto random bytes so DEFLATE can't compress them away; size is
    // proportional to canvas area so the convergence loop can adjust it.
    canvas.toBlob = (callback) => {
        const size = Math.max(1, Math.floor(canvas.width * canvas.height * 4 / 10));
        callback(randomBytes(size));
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
        // Build a ZIP with 5 images, each ~50 KB of padding → ~250 KB total uncompressed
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
        // Build a ZIP with 20 images, each ~200 KB of padding → ~4 MB total uncompressed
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

    it('keeps a dominant image near the target instead of stopping far below it', async () => {
        const zipArrayBuffer = await buildDominantImageZip();
        const targetMB = 0.1;
        const targetBytes = targetMB * 1024 * 1024;

        const app = makeCompressor(targetMB);
        app.sourceZip = await JSZip.loadAsync(zipArrayBuffer);
        await app.extractFiles();
        await app.compressImages();

        expect(app.finalZipBlob.size).toBeGreaterThanOrEqual(targetBytes * CONFIG.ACCEPTABLE_LOW);
        expect(app.finalZipBlob.size).toBeLessThanOrEqual(targetBytes * CONFIG.ACCEPTABLE_HIGH);
    }, 30_000);

    it('skips compression and returns original ZIP when images already fit', async () => {
        // Build a tiny ZIP — 2 images with no padding (just the 1×1 JPEG, 332 bytes each)
        const zipArrayBuffer = await buildTestZip(2, 0);
        const targetMB = 1; // 1 MB target — much larger than 664 bytes of images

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
