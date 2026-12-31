import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ImageCompressor } from './image-compressor.js';

const INDEX_HTML = readFileSync(join(import.meta.dirname, 'index.html'), 'utf8');

export function loadIndexHtml() {
    document.documentElement.innerHTML = new DOMParser().parseFromString(INDEX_HTML, 'text/html').documentElement.innerHTML;
}

export function makeCompressor(maxSizeMB) {
    loadIndexHtml();
    if (maxSizeMB !== undefined) document.getElementById('maxSize').value = maxSizeMB;
    return new ImageCompressor();
}
