import { Archive } from './libarchive.js';
import { t } from './i18n.js';
import {
    CONFIG,
    MIN_ZIP_DATE,
    BYTES_PER_MB,
    ARCHIVE_EXTENSIONS,
    MIME_TYPES,
    IMAGE_EXTENSIONS,
    PNG_CONVERTED_EXTENSIONS,
    isSupportedArchive,
    isIgnoredPath,
    isUnsafePath,
    stripRoot,
    normalizePath,
    outputFileName,
    fileExtension,
    decodeFileName,
    isAnimatedPng,
    isAnimatedWebp,
    pathWithParents,
    uniquePngName,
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
    trackBestResult,
    outputDimensions,
} from './compression.js';

const ELEMENT_IDS = [
    'uploadArea', 'fileInput', 'maxSize', 'downloadBtn', 'newFileBtn',
    'progressText', 'progressPercent', 'progressFill',
    'fileName', 'fileSize', 'originalSize', 'imagesProcessed', 'compressedSize', 'savingsPercent',
    'finalSize', 'spaceSaved',
    'uploadSection', 'processingSection', 'resultSection',
    'resultIcon', 'resultTitle', 'resultMessage',
];

const ANIMATION_CHECKS = {
    '.gif': (bytes) => new GifReader(bytes).numFrames() !== 1,
    '.png': isAnimatedPng,
    '.webp': isAnimatedWebp,
};

async function isAnimated(name, extension, blob) {
    const check = ANIMATION_CHECKS[extension];
    if (!check) return false;
    try {
        return check(new Uint8Array(await blob.arrayBuffer()));
    } catch (error) {
        console.warn(`Failed to read ${name}, keeping it untouched:`, error);
        return true;
    }
}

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
        // Browsers that cannot encode the type (WebP in Safari) return a PNG instead
        canvas.toBlob((blob) => blob?.type === mimeType ? resolve(blob) : reject(new Error('Failed to export canvas')), mimeType, quality);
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
        this.keptFiles = [];
        this.keptZipSize = 0;
        this.hasImages = false;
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
        this.el.uploadArea.addEventListener('keydown', (e) => {
            if (e.key !== 'Enter' && e.key !== ' ') return;
            e.preventDefault();
            this.el.fileInput.click();
        });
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
            alert(t('errorUnsupported'));
            return;
        }

        this.processing = true;
        try {
            this.resetState();
            this.updateMaxSize();
            this.outputName = outputFileName(file.name);
            this.originalFileSize = file.size;
            this.el.fileName.textContent = file.name;
            this.el.fileSize.textContent = formatFileSize(file.size);
            this.updateStats();
            this.updateProgress('loadingArchive', 0);
            this.showSection('processingSection');

            this.sourceZip = file.name.toLowerCase().endsWith('.zip')
                ? await JSZip.loadAsync(file, { decodeFileName, checkCRC32: true })
                : await this.loadViaLibarchive(file);
            this.sanitizeEntries();

            await this.extractFiles();

            if (!this.hasImages) {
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

    sanitizeEntries() {
        const { files } = this.sourceZip;
        for (const [name, entry] of Object.entries(files)) {
            const safeName = stripRoot(name);
            if (entry.date < MIN_ZIP_DATE) entry.date = MIN_ZIP_DATE;
            delete files[name];
            if (safeName && !isUnsafePath(safeName)) files[safeName] ??= entry;
        }
    }

    async loadViaLibarchive(file) {
        this.updateProgress('extractingArchive', CONFIG.PROGRESS.EXTRACTING);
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
            this.el[section].style.display = section === name ? '' : 'none';
        }
    }

    async extractFiles() {
        const entries = Object.entries(this.sourceZip.files);
        const takenNames = new Set(entries.flatMap(([name]) => pathWithParents(name.toLowerCase())));

        for (const [name, entry] of entries) {
            if (entry.dir) {
                const isEmpty = !entries.some(([other]) => other !== name && other.startsWith(name));
                if (isEmpty) this.keptFiles.push({ name, data: null, date: entry.date, dir: true });
                continue;
            }

            const data = await entry.async('blob');
            const extension = fileExtension(name);
            const isImage = IMAGE_EXTENSIONS.has(extension) && !isIgnoredPath(name);
            this.hasImages ||= isImage;

            if (!isImage || await isAnimated(name, extension, data)) {
                this.keptFiles.push({ name, data, date: entry.date });
                continue;
            }

            const outputName = PNG_CONVERTED_EXTENSIONS.has(extension) ? uniquePngName(name, takenNames) : name;
            takenNames.add(outputName.toLowerCase());
            this.imageFiles.push({ name, outputName, originalData: data, extension, originalSize: data.size });
        }

        this.updateStats();
    }

    async trySkipCompression(targetZipSizeBytes) {
        if (this.totalOriginalSize > targetImageBytes(targetZipSizeBytes - this.keptZipSize)) return null;

        const zipBlob = await this.generateZipBlob(this.sourceZip, CONFIG.ZIP_FINAL_LEVEL);
        return zipBlob.size <= targetZipSizeBytes ? zipBlob : null;
    }

    async runCompressionIteration(ratio, iteration) {
        this.updateProgress('compressionIteration', iterationProgress(iteration), iteration + 1);

        console.log(`Iteration ${iteration + 1}: ratio=${ratio.toFixed(3)}`);

        const compressedImages = await this.compressAllImages(ratio);
        const testZip = new JSZip();
        for (const img of compressedImages) testZip.file(img.name, img.data);

        const zipBlob = await this.generateZipBlob(testZip, CONFIG.ZIP_TEST_LEVEL);

        this.compressedSize = zipBlob.size + this.keptZipSize;

        console.log(`Iteration ${iteration + 1}: ZIP size ${(this.compressedSize / BYTES_PER_MB).toFixed(2)} MB`);
        this.updateStats();
        return { zip: testZip, zipSize: zipBlob.size };
    }

    async findBestZip(targetZipSizeBytes) {
        let compressionRatio = initialRatio(targetZipSizeBytes, this.totalOriginalSize);
        let best = { zip: null, zipSize: Infinity };

        let consecutiveFailures = 0;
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

            const ratio = nextRatio(compressionRatio, result.zipSize, targetZipSizeBytes);
            if (ratio === compressionRatio) break;
            compressionRatio = ratio;
        }

        if (!best.zip) throw new Error('Failed to create compressed ZIP');
        return best.zip;
    }

    addKeptFiles(zip) {
        for (const { name, data, date, dir } of this.keptFiles) zip.file(name, data, { date, dir, createFolders: false });
    }

    async measureKeptFiles() {
        if (this.keptFiles.length === 0) return 0;
        const zip = new JSZip();
        this.addKeptFiles(zip);
        return (await this.generateZipBlob(zip, CONFIG.ZIP_TEST_LEVEL)).size;
    }

    async compressToTarget(targetZipSizeBytes) {
        const bestZip = await this.findBestZip(targetZipSizeBytes - this.keptZipSize);
        this.addKeptFiles(bestZip);
        this.updateProgress('finalizing', CONFIG.PROGRESS.FINALIZING);
        return this.generateZipBlob(bestZip, CONFIG.ZIP_FINAL_LEVEL);
    }

    async compressImages() {
        this.updateProgress('analyzingImages', CONFIG.PROGRESS.ANALYZING);

        const targetZipSizeBytes = this.maxSizeMB * BYTES_PER_MB;
        this.keptZipSize = await this.measureKeptFiles();
        this.finalZipBlob = await this.trySkipCompression(targetZipSizeBytes)
            ?? await this.compressToTarget(targetZipSizeBytes);
        this.compressedSize = this.finalZipBlob.size;
        this.processedImages = this.imageFiles.length;

        console.log(`Final ZIP size: ${(this.compressedSize / BYTES_PER_MB).toFixed(2)} MB`);

        this.updateProgress('complete', CONFIG.PROGRESS.COMPLETE);
        this.updateStats();
        this.showResults(this.compressedSize > targetZipSizeBytes);
    }

    async compressAllImages(ratio) {
        const compressedImages = [];
        this.processedImages = 0;

        const avgSize = this.totalOriginalSize / this.imageFiles.length;

        for (const imageFile of this.imageFiles) {
            const { name, outputName, originalData, originalSize } = imageFile;
            let result = { name, data: originalData };
            try {
                const data = await this.compressImage(imageFile, perFileRatio(ratio, avgSize, originalSize));
                if (outputName !== name || data.size < originalSize) result = { name: outputName, data };
            } catch (error) {
                console.warn(`Failed to compress ${name}, using original:`, error);
            }
            compressedImages.push(result);

            this.processedImages++;
            this.updateStats();
        }

        return compressedImages;
    }

    renderToBlob(img, imageFile, compressionRatio) {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        const { w, h } = outputDimensions(img.width, img.height, compressionRatio);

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

    updateProgress(key, percent, ...args) {
        this.setTranslatedText(this.el.progressText, key, ...args);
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

    showResults(overTarget) {
        const { originalFileSize, compressedSize } = this;
        const spaceSaved = originalFileSize - compressedSize;

        this.el.finalSize.textContent = formatFileSize(compressedSize);
        this.el.spaceSaved.innerHTML = spaceSaved >= 0
            ? `${formatFileSize(spaceSaved)} (${savingsPercent(originalFileSize, compressedSize)}%)`
            : `+${formatFileSize(-spaceSaved)} (<span data-i18n="zipOverhead">${t('zipOverhead')}</span>)`;

        this.el.resultIcon.className = overTarget ? 'fas fa-exclamation-triangle' : 'fas fa-check-circle';
        this.setTranslatedText(this.el.resultTitle, overTarget ? 'targetNotReached' : 'compressionComplete');
        this.setTranslatedText(this.el.resultMessage, overTarget ? 'overTargetMsg' : 'successMsg');

        this.showSection('resultSection');
        this.el.resultTitle.focus();
    }

    setTranslatedText(element, key, ...args) {
        element.dataset.i18n = key;
        element.dataset.i18nArgs = args;
        element.textContent = t(key, ...args);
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
        this.el.uploadArea.focus();
    }

    showError(message) {
        console.error('Error:', message);
        alert(message);
        this.resetApplication();
    }
}
