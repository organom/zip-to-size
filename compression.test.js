import { describe, it, expect } from 'vitest';
import {
    CONFIG,
    MIME_TYPES,
    decodeFileName,
    isAnimatedPng,
    isAnimatedWebp,
    QUALITY_FORMATS,
    formatFileSize,
    isIgnoredPath,
    trackBestResult,
    outputDimensions,
    fileExtension,
    uniquePngName,
    pathWithParents,
    outputFileName,
    perFileRatio,
    initialRatio,
    nextRatio,
    normalizePath,
    isWithinTarget,
    isUnsafePath,
    stripRoot,
    exportQuality,
    iterationProgress,
    isSupportedArchive,
} from './compression.js';

// ─── CONFIG ─────────────────────────────────────────────────────────────────

describe('CONFIG', () => {
    it('has sane convergence bounds', () => {
        expect(CONFIG.ACCEPTABLE_LOW).toBeLessThan(CONFIG.ACCEPTABLE_HIGH);
        expect(CONFIG.ACCEPTABLE_LOW).toBeGreaterThan(0);
        expect(CONFIG.ACCEPTABLE_HIGH).toBeLessThanOrEqual(1);
    });

    it('ratio decrease is < 1, ratio increase is > 1', () => {
        expect(CONFIG.RATIO_DECREASE).toBeLessThan(1);
        expect(CONFIG.RATIO_INCREASE).toBeGreaterThan(1);
    });

    it('MIN_DIMENSION is less than MAX_DIMENSION', () => {
        expect(CONFIG.MIN_DIMENSION).toBeLessThan(CONFIG.MAX_DIMENSION);
    });

    it('quality bounds are valid', () => {
        expect(CONFIG.QUALITY_MIN).toBeGreaterThan(0);
        expect(CONFIG.QUALITY_MAX).toBeLessThanOrEqual(1);
        expect(CONFIG.QUALITY_MIN).toBeLessThan(CONFIG.QUALITY_MAX);
    });
});

// ─── MIME_TYPES ─────────────────────────────────────────────────────────────

describe('MIME_TYPES', () => {
    it('maps jpeg extensions to image/jpeg', () => {
        expect(MIME_TYPES['.jpg']).toBe('image/jpeg');
        expect(MIME_TYPES['.jpeg']).toBe('image/jpeg');
    });

    it('keeps png and webp', () => {
        expect(MIME_TYPES['.png']).toBe('image/png');
        expect(MIME_TYPES['.webp']).toBe('image/webp');
    });

    it('maps gif and bmp to image/png (canvas fallback)', () => {
        expect(MIME_TYPES['.gif']).toBe('image/png');
        expect(MIME_TYPES['.bmp']).toBe('image/png');
    });

    it('QUALITY_FORMATS only includes jpeg and webp', () => {
        expect(QUALITY_FORMATS.has('image/jpeg')).toBe(true);
        expect(QUALITY_FORMATS.has('image/webp')).toBe(true);
        expect(QUALITY_FORMATS.has('image/png')).toBe(false);
    });
});

// ─── decodeFileName ──────────────────────────────────────────────────────────

describe('decodeFileName', () => {
    it.each([
        ['plain ASCII', [0x61, 0x2e, 0x6a, 0x70, 0x67], 'a.jpg'],
        ['UTF-8', [0xc3, 0xa9], 'é'],
        ['Windows OEM names', [0x53, 0xc6, 0x6f, 0x20, 0x81, 0xe1, 0xff], 'São üß\xa0'],
    ])('reads %s', (_, bytes, expected) => {
        expect(decodeFileName(Uint8Array.from(bytes))).toBe(expected);
    });
});

// ─── Animated images ─────────────────────────────────────────────────────────

describe('isAnimatedPng / isAnimatedWebp', () => {
    const bytes = (text) => Uint8Array.from(text, char => char.charCodeAt(0));
    const PNG_START = '\x89PNG\r\n\x1a\n\0\0\0\x01IHDRxcrc4';

    it.each([
        ['acTL before the image data', `${PNG_START}\0\0\0\0acTLcrc4\0\0\0\0IDAT`, true],
        ['image data first', `${PNG_START}\0\0\0\0IDATcrc4\0\0\0\0acTL`, false],
        ['neither', PNG_START, false],
        ['nothing', '', false],
    ])('PNG with %s', (_, text, expected) => {
        expect(isAnimatedPng(bytes(text))).toBe(expected);
    });

    it.each([
        ['the animation flag', 'RIFF1234WEBPVP8X1234\x12', true],
        ['other flags only', 'RIFF1234WEBPVP8X1234\x10', false],
        ['the simple format', 'RIFF1234WEBPVP8 1234\x02', false],
    ])('WebP with %s', (_, text, expected) => {
        expect(isAnimatedWebp(bytes(text))).toBe(expected);
    });
});

// ─── formatFileSize ──────────────────────────────────────────────────────────

describe('formatFileSize', () => {
    it('returns "0 Bytes" for 0', () => {
        expect(formatFileSize(0)).toBe('0 Bytes');
    });

    it('formats bytes', () => {
        expect(formatFileSize(512)).toBe('512 Bytes');
    });

    it('formats kilobytes', () => {
        expect(formatFileSize(1024)).toBe('1 KB');
    });

    it('formats megabytes', () => {
        expect(formatFileSize(1024 * 1024)).toBe('1 MB');
    });

    it('formats gigabytes', () => {
        expect(formatFileSize(1024 * 1024 * 1024)).toBe('1 GB');
    });

    it('rounds to 2 decimal places', () => {
        expect(formatFileSize(1500)).toBe('1.46 KB');
    });

    it('formats terabytes and caps the unit there', () => {
        expect(formatFileSize(1024 ** 4)).toBe('1 TB');
        expect(formatFileSize(1024 ** 5)).toBe('1024 TB');
    });
});

// ─── isIgnoredPath ───────────────────────────────────────────────────────────

describe('isIgnoredPath', () => {
    it('ignores __MACOSX paths', () => {
        expect(isIgnoredPath('__MACOSX/image.jpg')).toBe(true);
    });

    it('ignores dot-prefixed files', () => {
        expect(isIgnoredPath('.DS_Store')).toBe(true);
        expect(isIgnoredPath('folder/.hidden')).toBe(true);
    });

    it('allows normal paths', () => {
        expect(isIgnoredPath('photos/image.jpg')).toBe(false);
        expect(isIgnoredPath('image.png')).toBe(false);
    });
});

// ─── trackBestResult ─────────────────────────────────────────────────────────

describe('trackBestResult', () => {
    const target = 1000;
    const pick = (bestSize, candidateSize) =>
        trackBestResult({ zipSize: bestSize }, { zipSize: candidateSize }, target).zipSize;

    it('prefers under-target over over-target', () => {
        expect(pick(1100, 900)).toBe(900);
        expect(pick(900, 1100)).toBe(900);
    });

    it('prefers the larger result when both fit', () => {
        expect(pick(800, 950)).toBe(950);
        expect(pick(950, 800)).toBe(950);
    });

    it('prefers the smaller result when nothing fits', () => {
        expect(pick(1200, 1050)).toBe(1050);
        expect(pick(1050, 1200)).toBe(1050);
    });

    it('treats a result of exactly the target size as fitting', () => {
        expect(pick(900, 1000)).toBe(1000);
    });

    it('replaces the initial Infinity', () => {
        expect(pick(Infinity, 1200)).toBe(1200);
    });
});

// ─── outputDimensions ─────────────────────────────────────────────────────────

describe('outputDimensions', () => {
    it('scales both sides by sqrt(ratio)', () => {
        expect(outputDimensions(800, 600, 0.25)).toEqual({ w: 400, h: 300 });
        expect(outputDimensions(800, 600, 1)).toEqual({ w: 800, h: 600 });
    });

    it('caps the longest side at MAX_DIMENSION', () => {
        expect(outputDimensions(4096, 2048, 1)).toEqual({ w: CONFIG.MAX_DIMENSION, h: 1024 });
        expect(outputDimensions(1000, 4000, 1)).toEqual({ w: 512, h: CONFIG.MAX_DIMENSION });
    });

    it('does not shrink the shortest side below MIN_DIMENSION', () => {
        expect(outputDimensions(400, 200, 0.01)).toEqual({ w: 100, h: CONFIG.MIN_DIMENSION });
        expect(outputDimensions(200, 400, 0.01)).toEqual({ w: CONFIG.MIN_DIMENSION, h: 100 });
    });

    it.each([[16, 16], [40, 20], [1000, 30], [50, 50]])('keeps a %i×%i image at its size', (width, height) => {
        expect(outputDimensions(width, height, 0.05)).toEqual({ w: width, h: height });
    });

    it('stays within bounds for extreme aspect ratios', () => {
        expect(outputDimensions(100000, 10, 0.5)).toEqual({ w: CONFIG.MAX_DIMENSION, h: 1 });
        expect(outputDimensions(10, 100000, 0.5)).toEqual({ w: 1, h: CONFIG.MAX_DIMENSION });
    });
});

describe('fileExtension', () => {
    it('returns the lowercased last extension', () => {
        expect(fileExtension('a.b/İzmir.JPG')).toBe('.jpg');
    });
});

describe('pathWithParents', () => {
    it('lists the path and every folder above it', () => {
        expect(pathWithParents('a/b/c.jpg')).toEqual(['a', 'a/b', 'a/b/c.jpg']);
    });
});

describe('uniquePngName', () => {
    it('replaces the extension', () => {
        expect(uniquePngName('dir/a.b.BMP', new Set())).toBe('dir/a.b.png');
    });

    it('avoids taken names, ignoring case', () => {
        expect(uniquePngName('A.gif', new Set(['a.png', 'a-1.png']))).toBe('A-2.png');
    });
});

describe('initialRatio', () => {
    it('divides the image budget by the original size', () => {
        expect(initialRatio(1000, 850)).toBeCloseTo(1);
    });

    it('stays between the minimum and maximum ratio', () => {
        expect(initialRatio(1000, 100)).toBe(CONFIG.MAX_COMPRESSION_RATIO);
        expect(initialRatio(1000, 1e9)).toBe(CONFIG.MIN_COMPRESSION_RATIO);
    });

    it('uses MIN_COMPRESSION_RATIO when there are no original bytes', () => {
        expect(initialRatio(1000, 0)).toBe(CONFIG.MIN_COMPRESSION_RATIO);
    });
});

describe('nextRatio', () => {
    it('decreases over target and increases under target', () => {
        expect(nextRatio(0.5, 1100, 1000)).toBeCloseTo(0.5 * CONFIG.RATIO_DECREASE);
        expect(nextRatio(0.5, 700, 1000)).toBeCloseTo(0.5 * CONFIG.RATIO_INCREASE);
    });

    it('never upscales nor drops below the minimum', () => {
        expect(nextRatio(1, 700, 1000)).toBe(CONFIG.MAX_COMPRESSION_RATIO);
        expect(nextRatio(CONFIG.MIN_COMPRESSION_RATIO, 1100, 1000)).toBe(CONFIG.MIN_COMPRESSION_RATIO);
    });
});

describe('isWithinTarget', () => {
    it('accepts 80–100% of the target only', () => {
        expect([799, 800, 1000, 1001].map(size => isWithinTarget(size, 1000))).toEqual([false, true, true, false]);
    });
});

describe('isUnsafePath', () => {
    it.each(['../a.jpg', 'a/../b.jpg', '..\\..\\a.jpg', 'a\\../b.jpg', 'C:\\a.jpg', 'c:/a.jpg', 'C:a.jpg'])('rejects %s', (path) => {
        expect(isUnsafePath(path)).toBe(true);
    });

    it.each(['a/b.jpg', 'a\\b.jpg', 'a../..b/c.jpg', 'A: photo.jpg', 'dir/ab:c.jpg'])('accepts %s', (path) => {
        expect(isUnsafePath(path)).toBe(false);
    });
});

describe('isSupportedArchive', () => {
    it.each(['a.zip', 'a.RAR', 'a.7z', 'a.tar', 'a.gz', 'a.bz2', 'a.xz', 'a.tar.gz', 'a.tar.bz2', 'a.tar.xz'])('accepts %s', (name) => {
        expect(isSupportedArchive(name)).toBe(true);
    });

    it.each(['a.txt', 'a.jpg', 'zip', 'a.zip.txt'])('rejects %s', (name) => {
        expect(isSupportedArchive(name)).toBe(false);
    });
});

describe('exportQuality', () => {
    it('scales with the ratio between the quality bounds', () => {
        expect(exportQuality('image/jpeg', 0.5)).toBeCloseTo(0.6);
        expect(exportQuality('image/webp', 1)).toBe(0.95);
        expect(exportQuality('image/jpeg', 0.05)).toBe(0.1);
    });

    it('is undefined for formats without a quality setting', () => {
        expect(exportQuality('image/png', 0.5)).toBeUndefined();
    });
});

describe('iterationProgress', () => {
    it('grows per iteration up to the maximum', () => {
        expect([0, 1, 8, 9, 49].map(iterationProgress)).toEqual([10, 18, 74, 80, 80]);
    });
});

describe('stripRoot', () => {
    it.each([['/a/b.jpg', 'a/b.jpg'], ['\\a.jpg', 'a.jpg'], ['\\\\host\\share\\a.jpg', 'host\\share\\a.jpg'], ['a/b.jpg', 'a/b.jpg']])('turns %s into %s', (path, expected) => {
        expect(stripRoot(path)).toBe(expected);
    });
});

describe('normalizePath', () => {
    it('drops empty and current directory segments', () => {
        expect(normalizePath('./a/./b//c.jpg')).toBe('a/b/c.jpg');
        expect(normalizePath('/etc/x.png')).toBe('etc/x.png');
    });
});

// ─── outputFileName ──────────────────────────────────────────────────────────

describe('outputFileName', () => {
    it('replaces the extension with -compressed.zip', () => {
        expect(outputFileName('photos.rar')).toBe('photos-compressed.zip');
    });

    it('strips only the last extension', () => {
        expect(outputFileName('photos.tar.gz')).toBe('photos.tar-compressed.zip');
    });

    it('appends suffix when there is no extension', () => {
        expect(outputFileName('photos')).toBe('photos-compressed.zip');
    });
});

// ─── perFileRatio ────────────────────────────────────────────────────────────

describe('perFileRatio', () => {
    it('uses the global ratio for average-sized files', () => {
        expect(perFileRatio(0.5, 1000, 1000)).toBe(0.5);
    });

    it('is more aggressive for files larger than average', () => {
        expect(perFileRatio(0.5, 1000, 2000)).toBe(0.375);
    });

    it('is less aggressive for larger files the higher the global ratio', () => {
        const relative = [0.1, 0.5, 0.9].map(ratio => perFileRatio(ratio, 1000, 10000) / ratio);
        expect(relative).toEqual([expect.closeTo(0.19), expect.closeTo(0.55), expect.closeTo(0.91)]);
    });

    it('lets even the largest file reach the maximum ratio', () => {
        expect(perFileRatio(1, 1000, 100000)).toBe(1);
    });

    it('never exceeds the global ratio for smaller files', () => {
        expect(perFileRatio(0.5, 1000, 500)).toBe(0.5);
    });
});
