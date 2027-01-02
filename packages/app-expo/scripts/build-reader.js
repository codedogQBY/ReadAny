/**
 * Build script to bundle foliate-js into a self-contained reader.html
 * for use in React Native WebView.
 *
 * Run: node scripts/build-reader.js
 */
const esbuild = require("esbuild");
const fs = require("node:fs");
const path = require("node:path");

const FOLIATE_DIR = path.resolve(__dirname, "../../foliate-js");
const CORE_READER = path.resolve(__dirname, "../../core/src/reader");
const CORE_HIGHLIGHTS = path.resolve(__dirname, "../../core/src/import/highlights");
const ASSETS_DIR = path.resolve(__dirname, "../assets/reader");
const TEMPLATE = path.resolve(ASSETS_DIR, "reader.template.html");
const OUTPUT = path.resolve(ASSETS_DIR, "reader.html");

async function buildReader() {
  // Create a temporary entry point
  const entryContent = `
    // Report the WebView's own UA (plus the full build via Client Hints —
    // this page is served from the local server, a secure context, so the
    // high-entropy value is readable) to RN once at startup — Settings →
    // About shows it as the "WebView version" (RN itself has no real UA).
    (async () => {
      let fullVersion = null;
      try {
        const uaData = navigator.userAgentData;
        if (uaData && typeof uaData.getHighEntropyValues === "function") {
          const { fullVersionList } = await uaData.getHighEntropyValues(["fullVersionList"]);
          const hit = (fullVersionList || []).find((b) => /Android WebView|Microsoft Edge/i.test(b.brand));
          if (hit) fullVersion = hit.version;
        }
      } catch (e) {}
      if (window.ReactNativeWebView) {
        window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'readany-ua', ua: navigator.userAgent, fullVersion }));
      }
    })();

    import { makeBook, View } from "${FOLIATE_DIR.replace(/\\/g, "/")}/view.js";
    import { Overlayer } from "${FOLIATE_DIR.replace(/\\/g, "/")}/overlayer.js";
    import * as CFI from "${FOLIATE_DIR.replace(/\\/g, "/")}/epubcfi.js";
    window.makeBook = makeBook;
    window.Overlayer = Overlayer;
    window.CFI = CFI;

    if (!customElements.get('foliate-view')) {
      customElements.define('foliate-view', View);
    }

    if (window.ReactNativeWebView) {
      window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'foliate-loaded' }));
    }

    // Expose zip.js, EPUB and PDF helpers for lazy Range-based loading. Load
    // them asynchronously after window.makeBook is installed so a failure in
    // one heavy engine (e.g. pdf.js on an old WebView) cannot prevent the core
    // reader from starting up.
    (async () => {
      const zipImport = import("${FOLIATE_DIR.replace(/\\/g, "/")}/vendor/zip.js")
        .then((mod) => {
          window._zipJs = {
            configure: mod.configure,
            ZipReader: mod.ZipReader,
            BlobReader: mod.BlobReader,
            TextWriter: mod.TextWriter,
            BlobWriter: mod.BlobWriter,
          };
        })
        .catch((error) => {
          console.warn('[Reader] zip.js module failed to initialize:', error);
        });
      const epubImport = import("${FOLIATE_DIR.replace(/\\/g, "/")}/epub.js")
        .then((mod) => {
          window._EPUB = mod.EPUB;
        })
        .catch((error) => {
          console.warn('[Reader] EPUB module failed to initialize:', error);
        });
      const pdfImport = import("${FOLIATE_DIR.replace(/\\/g, "/")}/pdf.js")
        .then((mod) => {
          window._makePDFFromURL = mod.makePDFFromURL;
          window._extractPDFChapters = mod.extractPDFChapters;
        })
        .catch((error) => {
          console.warn('[Reader] PDF module failed to initialize:', error);
        });
      await Promise.all([zipImport, epubImport, pdfImport]);
    })();
  `;

  const entryFile = path.resolve(__dirname, "../.foliate-entry.mjs");
  fs.writeFileSync(entryFile, entryContent);

  try {
    const result = await esbuild.build({
      entryPoints: [entryFile],
      bundle: true,
      format: "iife",
      target: "es2020",
      minify: true,
      write: false,
      resolveExtensions: [".js", ".mjs"],
    });

    const bundledJS = result.outputFiles[0].text;

    // Bundle the shared justified-text engine from core — the exact same
    // implementation the desktop viewer imports — and install it on the
    // reader's globalThis (unminified so the logic stays auditable).
    // The highlight-import locator (also shared with desktop) rides along.
    const justifyResult = await esbuild.build({
      stdin: {
        contents: `
          import { installReadAnyJustifiedText } from "${CORE_READER.replace(/\\/g, "/")}/justified-text";
          import { installHighlightLocator } from "${CORE_HIGHLIGHTS.replace(/\\/g, "/")}/locate";
          installReadAnyJustifiedText(globalThis);
          installHighlightLocator(globalThis);
        `,
        resolveDir: path.resolve(__dirname, "../../core/src/reader"),
        sourcefile: "justified-text-entry.ts",
      },
      bundle: true,
      format: "iife",
      target: "es2020",
      write: false,
    });
    const justifiedText = justifyResult.outputFiles[0].text;

    // Read the template HTML and reader-side helper sources (never modified)
    const template = fs.readFileSync(TEMPLATE, "utf-8");

    const JUSTIFIED_TEXT_MARKER = "<!-- __READANY_JUSTIFIED_TEXT_INSERT_POINT_6c18f4d2__ -->";
    const justifiedTextParts = template.split(JUSTIFIED_TEXT_MARKER);
    if (justifiedTextParts.length !== 2) {
      throw new Error("Reader template must contain exactly one justified-text marker");
    }
    const templateWithJustifiedText = `${justifiedTextParts[0]}<script>\n${justifiedText}\n</script>${justifiedTextParts[1]}`;

    // Replace the placeholder with the bundled code
    // Use split/join instead of replace to avoid $ replacement patterns in JS bundle
    const MARKER = "<!-- __READANY_FOLIATE_BUNDLE_INSERT_POINT_7f3a9b2e__ -->";
    const parts = templateWithJustifiedText.split(MARKER);
    if (parts.length !== 2) {
      throw new Error("Reader template must contain exactly one Foliate bundle marker");
    }
    const html = `${parts[0]}<script>\n${bundledJS}\n</script>${parts.slice(1).join(MARKER)}`;

    // Write to output file (separate from template)
    fs.writeFileSync(OUTPUT, html);
    console.log(`Built reader.html (${Math.round(html.length / 1024)}KB)`);
  } finally {
    if (fs.existsSync(entryFile)) fs.unlinkSync(entryFile);
  }
}

buildReader().catch((err) => {
  console.error("Build failed:", err);
  process.exit(1);
});
