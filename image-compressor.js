import { Archive } from './libarchive.js';
import { t } from './i18n.js';
import {
    CONFIG,
    BYTES_PER_MB,
    ARCHIVE_EXTENSIONS,
    MIME_TYPES,
    IMAGE_EXTENSIONS,
    isSupportedArchive,
    isIgnoredPath,
    isUnsafePath,
    stripRoot,
    normalizePath,
    outputFileName,
    formatFileSize,
    savingsPercent,
    targetImageBytes,
    initialRatio,
    clampRatio,
    nextRatio,
    perFileRatio,
    exportQuality,
    iterationProgress,
    isWithinTarget,
    hasStagnated,
    trackBestResult,
    clampDimensions,
} from './compression.js';

Archive.init({ workerUrl: './worker-bundle.js' });

const ELEMENT_IDS = [
    'uploadArea', 'fileInput', 'maxSize', 'downloadBtn', 'newFileBtn',
    'progressText', 'progressPercent', 'progressFill',
    'fileName', 'fileSize', 'originalSize', 'imagesProcessed', 'compressedSize', 'savingsPercent',
    'finalSize', 'spaceSaved',
    'uploadSection', 'processingSection', 'resultSection',
];

function loadImage(url) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('Failed to load image'));
        img.src = url;
    });
}

function canvasToBlob(canvas, mimeType, quality) {
    return new Promise((resolve, reject) => {
        canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('Failed to export canvas')), mimeType, quality);
    });
}

function withTimeout(promise, ms) {
    let timeoutId;
    const timeout = new Promise((_, reject) => {
        timeoutId = setTimeout(() => reject(new Error(`Timed out after ${ms} ms`)), ms);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timeoutId));
}

export class ImageCompressor {
    processing = false;

    constructor() {
        this.el = Object.fromEntries(ELEMENT_IDS.map(id => [id, document.getElementById(id)]));
        this.el.fileInput.accept = ARCHIVE_EXTENSIONS.join(',');
        this.maxSizeMB = Number.parseFloat(this.el.maxSize.defaultValue);
        this.updateMaxSize();
        this.resetState();
        this.initializeEventListeners();
    }

    resetState() {
        this.sourceZip = null;
        this.imageFiles = [];
        this.processedImages = 0;
        this.finalZipBlob = null;
        this.outputName = null;
        this.originalFileSize = 0;
        this.compressedSize = 0;
    }

    updateMaxSize() {
        const { value, min, max } = this.el.maxSize;
        const sizeMB = Number.parseFloat(value);
        if (sizeMB >= Number(min) && sizeMB <= Number(max)) {
            this.maxSizeMB = sizeMB;
        } else {
            this.el.maxSize.value = this.maxSizeMB;
        }
    }

    initializeEventListeners() {
        this.el.uploadArea.addEventListener('click', () => this.el.fileInput.click());
        this.el.uploadArea.addEventListener('dragover', (e) => { e.preventDefault(); this.el.uploadArea.classList.add('dragover'); });
        this.el.uploadArea.addEventListener('dragleave', (e) => { e.preventDefault(); this.el.uploadArea.classList.remove('dragover'); });
        this.el.uploadArea.addEventListener('drop', (e) => {
            e.preventDefault();
            this.el.uploadArea.classList.remove('dragover');
            const file = e.dataTransfer.files[0];
            if (file) this.processFile(file);
        });
        this.el.fileInput.addEventListener('change', (e) => {
            const file = e.target.files[0];
            e.target.value = '';
            if (file) this.processFile(file);
        });

        this.el.maxSize.addEventListener('change', () => this.updateMaxSize());

        this.el.downloadBtn.addEventListener('click', this.downloadCompressedZip.bind(this));
        this.el.newFileBtn.addEventListener('click', this.resetApplication.bind(this));
    }

    async processFile(file) {
        if (this.processing) return;

        if (!isSupportedArchive(file.name)) {
            this.showError(t('errorUnsupported'));
            return;
        }

        this.processing = true;
        try {
            this.resetState();
            this.outputName = outputFileName(file.name);
            this.originalFileSize = file.size;
            this.el.fileName.textContent = file.name;
            this.el.fileSize.textContent = formatFileSize(file.size);
            this.updateStats();
            this.updateProgress(t('loadingArchive'), 0);
            this.showSection('processingSection');

            this.sourceZip = file.name.toLowerCase().endsWith('.zip')
                ? await JSZip.loadAsync(file)
                : await this.loadViaLibarchive(file);
            this.sanitizeEntryNames();

            await this.extractImageFiles();

            if (this.imageFiles.length === 0) {
                this.showError(t('errorNoImages'));
                return;
            }

            await this.compressImages();
        } catch (error) {
            console.error('Error processing file:', error);
            this.showError(t('errorProcessing'));
        } finally {
            this.processing = false;
        }
    }

    sanitizeEntryNames() {
        const { files } = this.sourceZip;
        for (const [name, entry] of Object.entries(files)) {
            const safeName = stripRoot(name);
            if (safeName === name && !isUnsafePath(name)) continue;
            delete files[name];
            if (safeName && !isUnsafePath(safeName)) files[safeName] ??= entry;
        }
    }

    async loadViaLibarchive(file) {
        this.updateProgress(t('extractingArchive'), CONFIG.PROGRESS.EXTRACTING);
        const archive = await withTimeout(Archive.open(file), CONFIG.ARCHIVE_OPEN_TIMEOUT_MS);
        // extractFiles() extracts all entries and returns nested { path: File } object.
        // getFilesArray() then flattens it to [{ file: File, path: "dir/" }].
        // Must call extractFiles() first so entries are File objects, not ArchiveReader stubs.
        try {
            await archive.extractFiles();
            const zip = new JSZip();
            for (const { file: entry, path } of await archive.getFilesArray()) {
                if (entry instanceof File) zip.file(normalizePath(path + entry.name), entry);
            }
            return zip;
        } finally {
            await archive.close();
        }
    }

    get totalOriginalSize() {
        return this.imageFiles.reduce((sum, img) => sum + img.originalSize, 0);
    }

    generateZipBlob(zip, level) {
        return zip.generateAsync({
            type: 'blob',
            compression: 'DEFLATE',
            compressionOptions: { level },
        });
    }

    showSection(name) {
        for (const section of ['uploadSection', 'processingSection', 'resultSection']) {
            this.el[section].style.display = section === name ? 'block' : 'none';
        }
    }

    async extractImageFiles() {
        this.imageFiles = [];

        for (const [filename, zipEntry] of Object.entries(this.sourceZip.files)) {
            if (zipEntry.dir || isIgnoredPath(filename)) {
                continue;
            }

            const extension = filename.substring(filename.lastIndexOf('.')).toLowerCase();
            if (!IMAGE_EXTENSIONS.has(extension)) {
                continue;
            }

            try {
                const originalData = await zipEntry.async('blob');
                this.imageFiles.push({
                    name: filename,
                    originalData,
                    extension,
                    originalSize: originalData.size,
                });
            } catch (error) {
                console.warn(`Failed to extract ${filename}:`, error);
            }
        }

        this.updateStats();
    }

    async trySkipCompression(targetZipSizeBytes) {
        if (this.totalOriginalSize > targetImageBytes(targetZipSizeBytes)) return null;

        const zipBlob = await this.generateZipBlob(this.sourceZip, CONFIG.ZIP_FINAL_LEVEL);
        return zipBlob.size <= targetZipSizeBytes ? zipBlob : null;
    }

    async runCompressionIteration(ratio, iteration) {
        this.updateProgress(t('compressionIteration', iteration + 1), iterationProgress(iteration));

        console.log(`Iteration ${iteration + 1}: ratio=${ratio.toFixed(3)}`);

        const compressedImages = await this.compressAllImages(ratio);
        const testZip = new JSZip();
        for (const img of compressedImages) testZip.file(img.name, img.data);

        const zipBlob = await this.generateZipBlob(testZip, CONFIG.ZIP_TEST_LEVEL);

        console.log(`Iteration ${iteration + 1}: ZIP size ${(zipBlob.size / BYTES_PER_MB).toFixed(2)} MB`);
        this.compressedSize = zipBlob.size;
        this.updateStats();
        return { zip: testZip, zipSize: zipBlob.size };
    }

    async findBestZip(targetZipSizeBytes) {
        let compressionRatio = initialRatio(targetZipSizeBytes, this.totalOriginalSize);
        let best = { zip: null, zipSize: Infinity };

        let consecutiveFailures = 0;
        let prevSize = Infinity;
        let stagnationCount = 0;
        for (let iteration = 0; iteration < CONFIG.MAX_ITERATIONS; iteration++) {
            let result;
            try {
                result = await this.runCompressionIteration(compressionRatio, iteration);
                consecutiveFailures = 0;
            } catch (error) {
                console.error(`Failed ZIP generation in iteration ${iteration + 1}:`, error);
                consecutiveFailures++;
                if (consecutiveFailures >= CONFIG.MAX_CONSECUTIVE_FAILURES) break;
                compressionRatio = clampRatio(compressionRatio * CONFIG.RATIO_DECREASE);
                continue;
            }

            best = trackBestResult(best, result, targetZipSizeBytes);

            if (isWithinTarget(result.zipSize, targetZipSizeBytes)) break;

            stagnationCount = hasStagnated(result.zipSize, prevSize) ? stagnationCount + 1 : 0;
            if (stagnationCount >= CONFIG.MAX_STAGNANT_ITERATIONS) break;
            prevSize = result.zipSize;

            compressionRatio = nextRatio(compressionRatio, result.zipSize, targetZipSizeBytes);
        }

        if (!best.zip) throw new Error('Failed to create compressed ZIP');
        return best.zip;
    }

    async compressToTarget(targetZipSizeBytes) {
        const bestZip = await this.findBestZip(targetZipSizeBytes);
        this.updateProgress(t('finalizing'), CONFIG.PROGRESS.FINALIZING);
        return this.generateZipBlob(bestZip, CONFIG.ZIP_FINAL_LEVEL);
    }

    async compressImages() {
        this.updateProgress(t('analyzingImages'), CONFIG.PROGRESS.ANALYZING);

        const targetZipSizeBytes = this.maxSizeMB * BYTES_PER_MB;
        this.finalZipBlob = await this.trySkipCompression(targetZipSizeBytes)
            ?? await this.compressToTarget(targetZipSizeBytes);
        this.compressedSize = this.finalZipBlob.size;
        this.processedImages = this.imageFiles.length;

        console.log(`Final ZIP size: ${(this.compressedSize / BYTES_PER_MB).toFixed(2)} MB`);

        this.updateProgress(t('complete'), CONFIG.PROGRESS.COMPLETE);
        this.updateStats();
        this.showResults();
    }

    async compressAllImages(ratio) {
        const compressedImages = [];
        this.processedImages = 0;

        const avgSize = this.totalOriginalSize / this.imageFiles.length;

        for (const imageFile of this.imageFiles) {
            try {
                const compressedData = await this.compressImage(imageFile, perFileRatio(ratio, avgSize, imageFile.originalSize));
                compressedImages.push({ name: imageFile.name, data: compressedData });
            } catch (error) {
                console.warn(`Failed to compress ${imageFile.name}, using original:`, error);
                compressedImages.push({ name: imageFile.name, data: imageFile.originalData });
            }

            this.processedImages++;
            this.updateStats();
        }

        return compressedImages;
    }

    renderToBlob(img, imageFile, compressionRatio) {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        const scale = Math.sqrt(compressionRatio);
        const { w, h } = clampDimensions(Math.floor(img.width * scale), Math.floor(img.height * scale));

        canvas.width = w;
        canvas.height = h;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, w, h);

        const mimeType = MIME_TYPES[imageFile.extension];
        return canvasToBlob(canvas, mimeType, exportQuality(mimeType, compressionRatio));
    }

    async compressImage(imageFile, compressionRatio) {
        const blobUrl = URL.createObjectURL(imageFile.originalData);
        try {
            return await withTimeout(
                loadImage(blobUrl).then(img => this.renderToBlob(img, imageFile, compressionRatio)),
                CONFIG.IMAGE_TIMEOUT_MS,
            );
        } finally {
            URL.revokeObjectURL(blobUrl);
        }
    }

    updateProgress(text, percent) {
        this.el.progressText.textContent = text;
        this.el.progressPercent.textContent = `${Math.round(percent)}%`;
        this.el.progressFill.style.width = `${percent}%`;
    }

    updateStats() {
        const { originalFileSize, compressedSize } = this;
        this.el.originalSize.textContent = formatFileSize(originalFileSize);
        this.el.imagesProcessed.textContent = `${this.processedImages}/${this.imageFiles.length}`;
        this.el.compressedSize.textContent = compressedSize > 0 ? formatFileSize(compressedSize) : '-';
        this.el.savingsPercent.textContent = compressedSize > 0 ? `${savingsPercent(originalFileSize, compressedSize)}%` : '-';
    }

    showResults() {
        const { originalFileSize, compressedSize } = this;
        const spaceSaved = originalFileSize - compressedSize;

        this.el.finalSize.textContent = formatFileSize(compressedSize);
        this.el.spaceSaved.textContent = spaceSaved >= 0
            ? `${formatFileSize(spaceSaved)} (${savingsPercent(originalFileSize, compressedSize)}%)`
            : `+${formatFileSize(-spaceSaved)} (${t('zipOverhead')})`;

        this.showSection('resultSection');
    }

    downloadCompressedZip() {
        if (!this.finalZipBlob) return;

        const url = URL.createObjectURL(this.finalZipBlob);
        const a = document.createElement('a');
        a.href = url;
        a.download = this.outputName;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), CONFIG.URL_REVOKE_DELAY_MS);
    }

    resetApplication() {
        this.resetState();
        this.showSection('uploadSection');
    }

    showError(message) {
        console.error('Error:', message);
        alert(message);
        this.resetApplication();
    }
}
