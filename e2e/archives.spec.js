import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import JSZip from 'jszip';

const TARGET_MB = 0.1;
const TARGET_BYTES = TARGET_MB * 1024 * 1024;
const PNG_SIGNATURE = '89504e470d0a1a0a';
const JPEG_SIGNATURE = 'ffd8ff';
const MAX_COLOR_DIFFERENCE = 10;
const GRID_SIZE = 8;
const FONT_URLS = /fonts\.googleapis\.com|\.woff2/;

const fixture = name => fileURLToPath(new URL(`fixtures/${name}`, import.meta.url));
const hex = (buffer, length) => buffer.subarray(0, length).toString('hex');

function readImage(page, buffer, type) {
    return page.evaluate(async ([base64, type, gridSize]) => {
        const img = new Image();
        img.src = `data:${type};base64,${base64}`;
        await img.decode();
        const { width, height } = img;
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0);
        const { data } = ctx.getImageData(0, 0, width, height);

        const sums = new Array(gridSize * gridSize * 4).fill(0);
        const counts = new Array(sums.length).fill(0);
        data.forEach((value, i) => {
            const pixel = Math.floor(i / 4);
            const column = Math.floor((pixel % width) * gridSize / width);
            const row = Math.floor(Math.floor(pixel / width) * gridSize / height);
            const cell = (row * gridSize + column) * 4 + i % 4;
            sums[cell] += value;
            counts[cell]++;
        });
        return { aspectRatio: width / height, averages: sums.map((sum, i) => sum / counts[i]) };
    }, [buffer.toString('base64'), type, GRID_SIZE]);
}

async function compress(page, file) {
    await page.locator('#maxSize').fill(String(TARGET_MB));
    await page.locator('#fileInput').setInputFiles(file);
    await expect(page.locator('#resultTitle')).toBeVisible({ timeout: 45_000 });
    await expect(page.locator('#resultTitle')).toHaveText('Compression Complete!');

    const downloadPromise = page.waitForEvent('download');
    await page.locator('#downloadBtn').click();
    const bytes = await readFile(await (await downloadPromise).path());
    expect(bytes.length).toBeLessThanOrEqual(TARGET_BYTES);
    expect(bytes.length).toBeGreaterThanOrEqual(TARGET_BYTES * 0.8);
    return JSZip.loadAsync(bytes);
}

test.beforeEach(async ({ page }) => {
    await page.route(FONT_URLS, route => route.abort());
    await page.goto('./');
});

test('serves the expected version', async ({ page }) => {
    await expect(page.locator('#appVersion')).toHaveText(`v${process.env.EXPECTED_VERSION ?? '0.0.0-dev'}`);
});

for (const [format, file] of [
    ['ZIP', 'sample.zip'],
    ['RAR4', 'sample-rar4.rar'],
    ['RAR5', 'sample-rar5.rar'],
]) {
    test(`compresses a ${format} archive to the target size`, async ({ page }) => {
        const original = await JSZip.loadAsync(await readFile(fixture('sample.zip')));
        const originalBytes = name => original.file(name).async('nodebuffer');

        const output = await compress(page, fixture(file));
        const outputBytes = name => output.file(name).async('nodebuffer');
        const names = Object.values(output.files).filter(entry => !entry.dir).map(entry => entry.name).sort();
        expect(names).toEqual(['animated.gif', 'notes.txt', 'photo-1.jpg', 'photo-2.jpg', 'still.png', 'sub/picture.png']);

        for (const name of ['animated.gif', 'notes.txt']) {
            expect(await outputBytes(name)).toEqual(await originalBytes(name));
        }
        for (const [name, originalName, signature, type, originalType] of [
            ['photo-1.jpg', 'photo-1.jpg', JPEG_SIGNATURE, 'image/jpeg', 'image/jpeg'],
            ['photo-2.jpg', 'photo-2.jpg', JPEG_SIGNATURE, 'image/jpeg', 'image/jpeg'],
            ['still.png', 'still.gif', PNG_SIGNATURE, 'image/png', 'image/gif'],
            ['sub/picture.png', 'sub/picture.bmp', PNG_SIGNATURE, 'image/png', 'image/bmp'],
        ]) {
            const bytes = await outputBytes(name);
            expect(hex(bytes, signature.length / 2)).toBe(signature);

            const image = await readImage(page, bytes, type);
            const originalImage = await readImage(page, await originalBytes(originalName), originalType);
            expect(image.aspectRatio).toBeCloseTo(originalImage.aspectRatio, 1);
            const differences = image.averages.map((value, i) => Math.abs(value - originalImage.averages[i]));
            expect(Math.max(...differences), `${name} looks like ${originalName}`).toBeLessThan(MAX_COLOR_DIFFERENCE);
        }
    });
}

test('keeps WebP images in WebP format', async ({ page }) => {
    const archive = await JSZip.loadAsync(await readFile(fixture('sample.zip')));
    archive.file('photo.webp', await readFile(fixture('photo.webp')));
    const buffer = await archive.generateAsync({ type: 'nodebuffer' });

    const output = await compress(page, { name: 'webp.zip', mimeType: 'application/zip', buffer });
    const bytes = await output.file('photo.webp').async('nodebuffer');
    expect(bytes.toString('latin1', 8, 12)).toBe('WEBP');
    await readImage(page, bytes, 'image/webp');
});

test('reaches the target size when one photo dominates the archive', async ({ page }) => {
    const archive = await JSZip.loadAsync(await readFile(fixture('sample.zip')));
    archive.remove('photo-2.jpg');
    const buffer = await archive.generateAsync({ type: 'nodebuffer' });

    await compress(page, { name: 'one-photo.zip', mimeType: 'application/zip', buffer });
});
