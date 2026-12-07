import { createReadStream, readFileSync } from "node:fs";
import fs from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { promisify } from "node:util";
import zlib from "node:zlib";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// A Brotli (quality 11) and a gzip (level 9) copy beside every emitted file
// worth compressing, made once per build instead of per request: the backend
// sends the copy a request accepts (gamma/app.py), and so does a reverse proxy
// serving dist itself (docs/dev/debugging.md, "Serving the build").
const COMPRESSIBLE = /\.(js|mjs|css|html|svg)$/;
const MIN_BYTES = 1024;
const brotli = promisify(zlib.brotliCompress);
const gzip = promisify(zlib.gzip);

function precompress() {
  let outDir;
  return {
    name: "gamma-precompress",
    apply: "build",
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    // Rollup calls this after a failed build too, with its error: then there
    // is nothing to compress, and on a fresh checkout no dist to read, whose
    // ENOENT would be the error the build reports in place of the real one.
    async closeBundle(error) {
      if (error) return;
      const entries = await fs.readdir(outDir, { recursive: true, withFileTypes: true });
      const files = entries.filter((e) => e.isFile() && COMPRESSIBLE.test(e.name))
        .map((e) => path.join(e.parentPath, e.name));
      await Promise.all(files.map(async (file) => {
        const data = await fs.readFile(file);
        if (data.length < MIN_BYTES) return;
        const copies = await Promise.all([
          brotli(data, { params: {
            [zlib.constants.BROTLI_PARAM_QUALITY]: 11,
            [zlib.constants.BROTLI_PARAM_SIZE_HINT]: data.length,
          } }).then((body) => [".br", body]),
          gzip(data, { level: 9 }).then((body) => [".gz", body]),
        ]);
        await Promise.all(copies.filter(([, body]) => body.length < data.length)
          .map(([ext, body]) => fs.writeFile(file + ext, body)));
      }));
    },
  };
}

// The App chunk is imported once the locale catalog is in (main.jsx), a
// round trip after the entry. A modulepreload for it in the page's head
// starts that fetch with the entry's own, and its stylesheet goes in the
// head too (Vite's preload helper finds the link and adds no second one).
// Nothing the first screen paints changes, only when its bytes start
// arriving (docs/research/bundle.md).
function preloadApp() {
  return {
    name: "gamma-preload-app",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      handler(html, ctx) {
        const bundle = ctx.bundle;
        if (!bundle) return;
        // By the module it holds: a dynamic entry's facade id is null here.
        const app = Object.values(bundle).find((c) => c.type === "chunk" && c.isDynamicEntry
          && Object.keys(c.modules).some((m) => /[\\/]src[\\/]app[\\/]App\.jsx$/.test(m)));
        if (!app) return;
        const tags = [{ tag: "link", attrs: { rel: "modulepreload", crossorigin: true, href: "/" + app.fileName }, injectTo: "head" }];
        for (const css of app.viteMetadata?.importedCss || []) {
          tags.push({ tag: "link", attrs: { rel: "stylesheet", crossorigin: true, href: "/" + css }, injectTo: "head" });
        }
        return tags;
      },
    },
  };
}

// pdf.js's data files, which it fetches by name from a folder the viewer
// passes to getDocument (pdf/PdfViewer.jsx): the CMaps (cMapUrl), without
// which a CID font with no ToUnicode map, a Chinese, Japanese or Korean one
// above all, fails to load and its text is neither drawn nor selectable
// (#192), and the standard fonts' data (standardFontDataUrl) for a PDF that
// names Symbol or ZapfDingbats without embedding it. The installed package's
// folders, as they are, under assets/pdfjs-<version>/: copied into the build,
// where the static route caches assets/ for good (an upgrade changes the
// folder's name), and served from node_modules by the dev server.
const pdfjsPackage = createRequire(import.meta.url).resolve("pdfjs-dist/package.json");
const pdfjsRoot = path.dirname(pdfjsPackage);
const PDFJS_DATA_DIR = `assets/pdfjs-${JSON.parse(readFileSync(pdfjsPackage, "utf8")).version}`;
const PDFJS_DATA = ["cmaps", "standard_fonts"];

function pdfjsData() {
  return {
    name: "gamma-pdfjs-data",
    configureServer(server) {
      server.middlewares.use(`/${PDFJS_DATA_DIR}/`, (req, res, next) => {
        const [folder, name, ...rest] = req.url.split("?")[0].split("/").filter(Boolean);
        if (!PDFJS_DATA.includes(folder) || !name || rest.length || name.startsWith(".")) return next();
        const file = path.join(pdfjsRoot, folder, name);
        fs.stat(file).then((st) => {
          if (!st.isFile()) return next();
          res.setHeader("Content-Type", "application/octet-stream");
          res.setHeader("Content-Length", st.size);
          createReadStream(file).pipe(res);
        }, () => next());
      });
    },
    async writeBundle({ dir }) {
      await Promise.all(PDFJS_DATA.map((folder) =>
        fs.cp(path.join(pdfjsRoot, folder), path.join(dir, PDFJS_DATA_DIR, folder), { recursive: true })));
    },
  };
}

export default defineConfig({
  plugins: [react(), precompress(), preloadApp(), pdfjsData()],
  server: {
    proxy: {
      // ws: the page's live socket (/api/ws/page/…) rides the same proxy
      "/api": { target: "http://127.0.0.1:9001", ws: true },
    },
  },
});
