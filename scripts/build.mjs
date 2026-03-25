import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import esbuild from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const distDir = path.join(rootDir, "dist");
const vendorDir = path.join(rootDir, "vendor", "mupdf");

const [
  htmlTemplate,
  cssSource,
  mupdfModuleSource,
  mupdfWasmModuleSource,
  mupdfWasmBinary,
] = await Promise.all([
  readFile(path.join(rootDir, "index.html"), "utf8"),
  readFile(path.join(rootDir, "styles.css"), "utf8"),
  readFile(path.join(vendorDir, "mupdf.js"), "utf8"),
  readFile(path.join(vendorDir, "mupdf-wasm.js"), "utf8"),
  readFile(path.join(vendorDir, "mupdf-wasm.wasm")),
]);

const [
  bundleResult,
  { code: minifiedCss },
  { code: minifiedMupdfModule },
  { code: minifiedMupdfWasmModule },
] = await Promise.all([
  esbuild.build({
    entryPoints: [path.join(rootDir, "app.js")],
    bundle: true,
    format: "esm",
    minify: true,
    platform: "browser",
    target: ["es2022"],
    write: false,
  }),
  esbuild.transform(cssSource, {
    loader: "css",
    minify: true,
  }),
  esbuild.transform(mupdfModuleSource, {
    loader: "js",
    format: "esm",
    minify: true,
    target: ["es2022"],
  }),
  esbuild.transform(mupdfWasmModuleSource, {
    loader: "js",
    format: "esm",
    minify: true,
    target: ["es2022"],
  }),
]);

const assetBootstrap = `globalThis.__PDF_EDITOR_MUPDF_ASSETS__=${JSON.stringify({
  moduleSource: minifiedMupdfModule,
  wasmModuleSource: minifiedMupdfWasmModule,
  wasmBase64: mupdfWasmBinary.toString("base64"),
})};`;

const finalScript = `${assetBootstrap}\n${bundleResult.outputFiles[0].text}`;
const finalHtml = htmlTemplate
  .replace(
    /<link rel="stylesheet" href="\.\/styles\.css">\s*/,
    `<style>${minifiedCss}</style>\n`,
  )
  .replace(
    /<script type="module" src="\.\/app\.js"><\/script>/,
    `<script type="module">${escapeInlineScript(finalScript)}</script>`,
  );

await mkdir(distDir, { recursive: true });
await writeFile(path.join(distDir, "index.html"), finalHtml);

const outputSizeKb = (Buffer.byteLength(finalHtml) / 1024).toFixed(1);
console.log(`Built dist/index.html (${outputSizeKb} kB)`);

function escapeInlineScript(source) {
  return source.replace(/<\/script/gi, "<\\/script").replace(/<!--/g, "<\\!--");
}
