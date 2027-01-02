// Compression algorithm constants
export const CONFIG = {
    ZIP_OVERHEAD_FACTOR: 0.15,
    MIN_COMPRESSION_RATIO: 0.05,
    MAX_COMPRESSION_RATIO: 1,
    QUALITY_MIN: 0.1,
    QUALITY_MAX: 0.95,
    QUALITY_MULTIPLIER: 1.2,
    MIN_DIMENSION: 50,
    MAX_DIMENSION: 2048,
    IMAGE_TIMEOUT_MS: 10000,
    ARCHIVE_OPEN_TIMEOUT_MS: 60000,
    URL_REVOKE_DELAY_MS: 40000,
    // Convergence: if result is within this range of target, accept it
    ACCEPTABLE_LOW: 0.8,   // 80% of target
    ACCEPTABLE_HIGH: 1.0,  // 100% of target
    // Ratio adjustments per iteration
    RATIO_DECREASE: 0.85,  // compress more aggressively when over target
    RATIO_INCREASE: 1.1,   // compress less when far under target
    // ZIP compression levels
    ZIP_TEST_LEVEL: 6,
    ZIP_FINAL_LEVEL: 9,
    MAX_ITERATIONS: 50,
    MAX_CONSECUTIVE_FAILURES: 3,
    PROGRESS: {
        EXTRACTING: 2,
        ANALYZING: 5,
        ITERATION_START: 10,
        ITERATION_STEP: 8,
        ITERATION_MAX: 80,
        FINALIZING: 90,
        COMPLETE: 100,
    },
};

export const MIN_ZIP_DATE = new Date(Date.UTC(1980, 0, 1));

export const BYTES_PER_MB = 1024 * 1024;

export const ARCHIVE_EXTENSIONS = ['.zip', '.rar', '.7z', '.tar', '.gz', '.bz2', '.xz'];

// Map extensions to their correct MIME types for canvas export
export const MIME_TYPES = {
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.webp': 'image/webp',
    // GIF and BMP are not supported by canvas.toBlob — fall back to PNG
    '.gif': 'image/png',
    '.bmp': 'image/png',
};

export const PNG_CONVERTED_EXTENSIONS = new Set(['.gif', '.bmp']);

export const IMAGE_EXTENSIONS = new Set(Object.keys(MIME_TYPES));

// Formats that support a quality parameter in canvas.toBlob
export const QUALITY_FORMATS = new Set(['image/jpeg', 'image/webp']);

export function isSupportedArchive(fileName) {
    const name = fileName.toLowerCase();
    return ARCHIVE_EXTENSIONS.some(ext => name.endsWith(ext));
}

export function isIgnoredPath(filename) {
    const parts = filename.split('/');
    return parts.some(part => part === '__MACOSX' || part.startsWith('.'));
}

export function isUnsafePath(path) {
    return path.split(/[\\/]/).includes('..') || /^[a-z]:(?! )/i.test(path);
}

export function stripRoot(path) {
    return path.replace(/^[\\/]+/, '');
}

export function normalizePath(path) {
    return path.split('/').filter(part => part !== '' && part !== '.').join('/');
}

export function outputFileName(inputName) {
    const dot = inputName.lastIndexOf('.');
    const base = dot === -1 ? inputName : inputName.substring(0, dot);
    return `${base}-compressed.zip`;
}

export function fileExtension(filename) {
    return filename.substring(filename.lastIndexOf('.')).toLowerCase();
}

const CP850_UPPER_HALF = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜø£Ø×ƒáíóúñÑªº¿®¬½¼¡«»░▒▓│┤ÁÂÀ©╣║╗╝¢¥┐'
    + '└┴┬├─┼ãÃ╚╔╩╦╠═╬¤ðÐÊËÈıÍÎÏ┘┌█▄¦Ì▀ÓßÔÒõÕµþÞÚÛÙýÝ¯´\xad±‗¾¶§÷¸°¨·¹³²■\xa0';

// For ZIP entry names not flagged as UTF-8: Windows writes them in the OEM code page
export function decodeFileName(bytes) {
    try {
        return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
        return Array.from(bytes, byte => byte < 128 ? String.fromCharCode(byte) : CP850_UPPER_HALF[byte - 128]).join('');
    }
}

const fourCC = (bytes, offset) => String.fromCharCode(...bytes.subarray(offset, offset + 4));

// Animated PNGs have an acTL chunk before the image data
export function isAnimatedPng(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let offset = 8; offset + 8 <= bytes.length; offset += 12 + view.getUint32(offset)) {
        const type = fourCC(bytes, offset + 4);
        if (type === 'acTL') return true;
        if (type === 'IDAT') return false;
    }
    return false;
}

export function isAnimatedWebp(bytes) {
    return fourCC(bytes, 12) === 'VP8X' && (bytes[20] & 2) !== 0;
}

export function pathWithParents(path) {
    const parts = path.split('/');
    return parts.map((_, i) => parts.slice(0, i + 1).join('/'));
}

export function uniquePngName(filename, takenNames) {
    const base = filename.substring(0, filename.lastIndexOf('.'));
    let name = `${base}.png`;
    for (let n = 1; takenNames.has(name.toLowerCase()); n++) name = `${base}-${n}.png`;
    return name;
}

export function formatFileSize(bytes) {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.min(Math.floor(Math.log(bytes) / Math.log(k)), sizes.length - 1);
    return Number.parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

export function savingsPercent(originalSize, compressedSize) {
    return originalSize > 0
        ? ((originalSize - compressedSize) / originalSize * 100).toFixed(1)
        : '0.0';
}

export function targetImageBytes(targetZipSizeBytes) {
    return targetZipSizeBytes * (1 - CONFIG.ZIP_OVERHEAD_FACTOR);
}

export function clampRatio(ratio) {
    return Math.min(CONFIG.MAX_COMPRESSION_RATIO, Math.max(CONFIG.MIN_COMPRESSION_RATIO, ratio));
}

export function initialRatio(targetZipSizeBytes, totalOriginalSize) {
    return totalOriginalSize > 0
        ? clampRatio(targetImageBytes(targetZipSizeBytes) / totalOriginalSize)
        : CONFIG.MIN_COMPRESSION_RATIO;
}

export function nextRatio(ratio, zipSize, targetZipSizeBytes) {
    return clampRatio(ratio * (zipSize > targetZipSizeBytes ? CONFIG.RATIO_DECREASE : CONFIG.RATIO_INCREASE));
}

// Files larger than average get a more aggressive per-file ratio; smaller files
// get the global one. The lower the global ratio, the stronger the effect;
// at the maximum ratio of 1 every file gets the global one.
export function perFileRatio(ratio, avgSize, originalSize) {
    const sizeRatio = avgSize / originalSize; // < 1 for big files, > 1 for small
    return Math.min(ratio, ratio * (ratio + (1 - ratio) * sizeRatio));
}

export function exportQuality(mimeType, ratio) {
    return QUALITY_FORMATS.has(mimeType)
        ? Math.max(CONFIG.QUALITY_MIN, Math.min(CONFIG.QUALITY_MAX, ratio * CONFIG.QUALITY_MULTIPLIER))
        : undefined;
}

export function iterationProgress(iteration) {
    const { ITERATION_START, ITERATION_STEP, ITERATION_MAX } = CONFIG.PROGRESS;
    return Math.min(ITERATION_START + iteration * ITERATION_STEP, ITERATION_MAX);
}

export function isWithinTarget(zipSize, targetZipSizeBytes) {
    const relativeSize = zipSize / targetZipSizeBytes;
    return relativeSize >= CONFIG.ACCEPTABLE_LOW && relativeSize <= CONFIG.ACCEPTABLE_HIGH;
}

// Prefer the largest result that fits the target, else the smallest that does not
export function trackBestResult(best, candidate, targetZipSizeBytes) {
    const fits = candidate.zipSize <= targetZipSizeBytes;
    const bestFits = best.zipSize <= targetZipSizeBytes;
    if (fits !== bestFits) return fits ? candidate : best;

    const isBetter = fits ? candidate.zipSize > best.zipSize : candidate.zipSize < best.zipSize;
    return isBetter ? candidate : best;
}

export function outputDimensions(width, height, ratio) {
    const scale = Math.min(
        1,
        CONFIG.MAX_DIMENSION / Math.max(width, height),
        Math.max(Math.sqrt(ratio), CONFIG.MIN_DIMENSION / Math.min(width, height)),
    );
    return {
        w: Math.max(1, Math.round(width * scale)),
        h: Math.max(1, Math.round(height * scale)),
    };
}
