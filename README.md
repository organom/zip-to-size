# ZipToSize

[![Build](https://github.com/organom/zip-to-size/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/organom/zip-to-size/actions/workflows/ci.yml)
[![Deploy](https://img.shields.io/github/deployments/organom/zip-to-size/github-pages?label=deploy)](https://github.com/organom/zip-to-size/deployments/github-pages)

A modern, client-side image compression tool that allows users to upload ZIP, RAR, 7z, TAR and other archives containing images and compress them to a target size while maintaining proportions.

Initial commit generated in Manus (https://manus.ai) and improved upon mainly with the help of Claude (claude.ai)

## 🌟 Features

- **Client-side Processing**: All compression happens in your browser - no server uploads required
- **Multi-format Archive Support**: Upload ZIP, RAR, 7z and TAR archives (also GZ, BZ2 or XZ compressed TAR) containing images
- **Smart Compression**: Iteratively adjusts image dimensions and quality to fit within the target ZIP size (converges to 80–100% of target); larger-than-average files are compressed more aggressively
- **Format Preservation**: Maintains original file formats (JPEG, PNG, WebP). BMP and still GIF images are converted to PNG (Canvas API limitation) and renamed to `.png`; animated GIF, PNG and WebP images are left untouched. Safari cannot create WebP, so there WebP images keep their original size
- **Other Files Kept**: Non-image files stay in the archive, and their size counts toward the target
- **Always outputs ZIP**: Output is always a standard ZIP file named `<original>-compressed.zip`
- **Modern UI**: Clean, responsive design with smooth animations
- **Real-time Progress**: Live progress tracking and compression statistics
- **Mobile Friendly**: Fully responsive design that works on all devices

## 🚀 Live Demo

The application is deployed and available at: **https://ricardo.heptasoft.com/zip-to-size/**

## 🛠️ Technology Stack

- **Frontend**: HTML5, CSS3, JavaScript (ES6+)
- **Libraries**: 
  - JSZip for ZIP input and output
  - omggif for telling animated GIFs from still ones
  - libarchive.js (WebAssembly) for reading RAR, 7z, TAR and other formats
  - Canvas API for image compression
  - Font Awesome for icons
  - Google Fonts (Inter)
- **Hosting**: Static hosting compatible with GitHub Pages

## 📋 How It Works

1. **Upload**: Drag and drop or click to select an archive (ZIP, RAR, 7z, TAR…) containing images
2. **Configure**: Set your target ZIP file size (default: 3.5 MB)
3. **Process**: The tool iteratively compresses images to converge on the target size
4. **Download**: Get your compressed ZIP file with optimized images

## 🔧 Technical Details

### Compression Algorithm

The tool uses an iterative convergence approach:

1. **Extraction**: Reads all images from the archive and records their sizes
2. **Skip check**: If the images total at most 85% of the space left by the other files and the re-zipped archive fits the target, uses it as is and finishes immediately, without recompressing any image
3. **Initial ratio**: Calculates a starting compression ratio (`85% of (target size - other files) / total image size`)
4. **Iterative passes**: Each pass compresses every image — scaling dimensions by `sqrt(ratio)` and limiting the longest side to 2048 px, and adjusting JPEG/WebP quality proportionally — with larger-than-average files receiving a more aggressive per-file ratio, the more so the lower the overall ratio; an image that would not get smaller keeps its original file (except BMP and GIF images, which always become PNG); then test-zips the result and checks its size
5. **Ratio adjustment**: If the result is over target, the ratio is reduced by 15%; if under, it is increased by 10%, never past the original image size. Images are not shrunk below 50 px and never enlarged
6. **Convergence**: The loop stops when the result lands between 80–100% of the space left for images, when the ratio reaches its limit (5% or 100%), after 3 consecutive failed iterations, or after 50 iterations
7. **Final assembly**: Adds the non-image files and animated images, and re-zips the best result at maximum compression level. If it is still over the target, the result screen shows a warning and the ZIP can be downloaded anyway

### Supported Formats

- **Archive input**: ZIP, RAR (v4/v5), 7z, TAR, TAR.GZ, TAR.BZ2, TAR.XZ and more (via libarchive WebAssembly)
- **Archive output**: always ZIP (`<original>-compressed.zip`)
- **Image formats (input)**: JPEG, PNG, GIF, BMP, WebP
- **Image formats (output)**: JPEG, PNG, WebP preserved as-is; BMP and still GIF converted to PNG; animated GIF, PNG and WebP untouched

## 🎨 Design Features

- **Modern Gradient Design**: Beautiful purple gradient header and accents
- **Smooth Animations**: Floating icons, progress bars with shimmer effects
- **Hover Effects**: Interactive elements with smooth transitions
- **Responsive Layout**: Adapts to desktop, tablet, and mobile screens
- **Accessibility**: Keyboard operation with shortcuts for common actions, progress announced to screen readers

## ⌨️ Keyboard Shortcuts

- `Ctrl/Cmd + O`: Open file dialog
- `Ctrl/Cmd + S`: Download compressed file (only when the download button is visible)

## 🔒 Privacy & Security

- **100% Client-side**: No files are uploaded to any server
- **Local Processing**: All compression happens in your browser
- **No Data Collection**: No user data is stored or transmitted
- **Secure**: ZIP files work offline after the initial page load; for other formats libarchive is loaded on first use (JSZip, omggif, Font Awesome and Google Fonts are loaded from CDNs)

## 📱 Browser Compatibility

- Chrome 88+
- Firefox 114+
- Safari 15+
- Edge 88+
- Mobile browsers with modern JavaScript support

Archives other than ZIP need Chrome or Edge 119+, Firefox 121+ or Safari 17.4+.

## 🚀 Deployment

This is a static website that can be hosted on:

- GitHub Pages
- Netlify
- Vercel
- Any static hosting service

Simply upload the files to your hosting provider - no server configuration required.

Pushing to `main` deploys to GitHub Pages. CI sets the version to `0.0.<run number>` and tags the deployed commit with it, after running the end-to-end tests against the live site.

## 🧪 Testing

Install dependencies and run the test suite:

```bash
npm install
npm test
```

Other test commands:

```bash
npm run test:watch      # watch mode
npm run test:coverage   # with coverage report
npx playwright install chromium firefox webkit  # once, downloads the test browsers
npm run test:e2e        # end-to-end tests in Chromium, Firefox and WebKit (needs Python 3)
```

The suite includes:
- **Unit tests** (`compression.test.js`, `i18n.test.js`) — pure logic: formatting, path filtering, best-result selection, translations
- **DOM tests** (`image-compressor.test.js`, `script.dom.test.js`) — archive loading, compression loop, UI state, theme, language, shortcuts
- **Integration tests** (`compression.integration.test.js`) — full compression loop against a real ZIP, asserting the final size lands within 80–100% of the target
- **End-to-end tests** (`e2e/archives.spec.js`) — ZIP, RAR4 and RAR5 archives compressed and downloaded in real browsers; run separately with `npm run test:e2e`

## 📁 Project Structure

```
zip-to-size/
├── index.html                          # Main HTML file
├── styles.css                          # CSS styles and animations
├── theme.js                            # Sets the theme before the first paint
├── script.js                           # UI bootstrap: theme, language, shortcuts
├── image-compressor.js                 # ImageCompressor: archive loading, compression loop, DOM updates
├── compression.js                      # Pure compression logic and constants
├── i18n.js                             # Translations (en, pt, de)
├── storage.js                          # Theme and language settings in localStorage
├── libarchive.js                       # libarchive.js (local copy)
├── worker-bundle.js                    # libarchive WebWorker bundle (local copy)
├── libarchive.wasm                     # libarchive WebAssembly binary (local copy)
├── test-helpers.js                     # Shared test setup, loads index.html
├── compression.test.js                 # Pure logic unit tests (Vitest + jsdom)
├── image-compressor.test.js            # ImageCompressor tests
├── script.dom.test.js                  # UI bootstrap tests
├── i18n.test.js                        # Translation key parity tests
├── compression.integration.test.js     # Integration tests
├── e2e/                                # Playwright end-to-end tests and sample archives
├── vitest.config.js                    # Vitest configuration
├── eslint.config.js                    # ESLint configuration
├── playwright.config.js                # Playwright configuration
├── package.json                        # Node dependencies (dev/test only)
└── README.md                           # This file
```

## 🤝 Contributing

This project is designed to be simple and self-contained. If you'd like to contribute:

1. Fork the repository
2. Create a feature branch
3. Make your changes
4. Test thoroughly
5. Submit a pull request

## 📄 License

This project is open source and available under the GNU General Public License v3.0.

## 🙏 Acknowledgments

- JSZip library for ZIP input and output
- omggif library for reading GIF frames
- libarchive.js for multi-format archive reading (WebAssembly port of libarchive)
- Font Awesome for beautiful icons
- Google Fonts for the Inter typeface
- Canvas API for image processing capabilities
- [Manus](https://manus.ai) for initial project scaffolding
- [Claude Code](https://claude.ai/code) for iterative improvements, test suite, and bug fixes

---

**Made with ❤️ for efficient image compression**

