#!/usr/bin/env node
/**
 * Programmatic Remotion renderer invoked by Rainy's wrapped_worker.py.
 *
 * Usage:
 *   node render.mjs --props <props.json> --assets <stagingDir> --out <output.mp4> [--still <frame> --still-out <img.png>]
 *
 * Emits newline-delimited JSON progress events on stdout:
 *   {"type":"progress","percent":42,"stage":"rendering"}
 *   {"type":"done","output":"...","durationSec":46.5}
 */
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { fileURLToPath } from "node:url";
import { bundle } from "@remotion/bundler";
import { ensureBrowser, renderMedia, renderStill, selectComposition } from "@remotion/renderer";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function emit(payload) {
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

function parseArgs(argv) {
  const args = {};
  for (let i = 2; i < argv.length; i++) {
    const key = argv[i];
    if (key.startsWith("--")) {
      args[key.slice(2)] = argv[i + 1];
      i++;
    }
  }
  return args;
}

const MIME = {
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
  ".ogg": "audio/ogg",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".json": "application/json",
};

function startAssetServer(assetsDir) {
  return new Promise((resolve, reject) => {
    const root = path.resolve(assetsDir);
    const server = http.createServer((req, res) => {
      try {
        const cleanPath = decodeURIComponent((req.url || "/").split("?")[0]);
        const target = path.resolve(root, cleanPath.replace(/^\/+/, ""));
        if (!target.startsWith(root) || !fs.existsSync(target) || !fs.statSync(target).isFile()) {
          res.writeHead(404);
          res.end("Not found");
          return;
        }
        const stat = fs.statSync(target);
        const ext = path.extname(target).toLowerCase();
        const contentType = MIME[ext] || "application/octet-stream";
        const range = req.headers.range;

        if (range) {
          const match = /bytes=(\d*)-(\d*)/.exec(range);
          const start = match && match[1] ? parseInt(match[1], 10) : 0;
          const end = match && match[2] ? Math.min(parseInt(match[2], 10), stat.size - 1) : stat.size - 1;
          if (start > end || start >= stat.size) {
            res.writeHead(416, { "Content-Range": `bytes */${stat.size}` });
            res.end();
            return;
          }
          res.writeHead(206, {
            "Content-Range": `bytes ${start}-${end}/${stat.size}`,
            "Accept-Ranges": "bytes",
            "Content-Length": end - start + 1,
            "Content-Type": contentType,
            "Access-Control-Allow-Origin": "*",
          });
          fs.createReadStream(target, { start, end }).pipe(res);
        } else {
          res.writeHead(200, {
            "Accept-Ranges": "bytes",
            "Content-Length": stat.size,
            "Content-Type": contentType,
            "Access-Control-Allow-Origin": "*",
          });
          fs.createReadStream(target).pipe(res);
        }
      } catch (err) {
        res.writeHead(500);
        res.end(String(err));
      }
    });
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

function rewriteStagedUrls(obj, baseUrl) {
  if (typeof obj === "string") {
    if (obj.startsWith("staged://")) {
      const file = obj.slice("staged://".length);
      return `${baseUrl}/${encodeURIComponent(file)}`;
    }
    return obj;
  }
  if (Array.isArray(obj)) {
    return obj.map((item) => rewriteStagedUrls(item, baseUrl));
  }
  if (obj && typeof obj === "object") {
    const out = {};
    for (const [k, v] of Object.entries(obj)) {
      out[k] = rewriteStagedUrls(v, baseUrl);
    }
    return out;
  }
  return obj;
}

function getLatestSrcMtime(dir) {
  let latest = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      latest = Math.max(latest, getLatestSrcMtime(full));
    } else {
      latest = Math.max(latest, fs.statSync(full).mtimeMs);
    }
  }
  return latest;
}

async function getOrBuildBundle() {
  const cacheDir = path.join(__dirname, ".bundle-cache");
  const stampFile = path.join(cacheDir, ".build-stamp");
  const srcMtime = getLatestSrcMtime(path.join(__dirname, "src"));
  const pkgMtime = fs.statSync(path.join(__dirname, "package.json")).mtimeMs;
  const needed = String(Math.floor(Math.max(srcMtime, pkgMtime)));

  if (fs.existsSync(stampFile) && fs.readFileSync(stampFile, "utf8").trim() === needed) {
    return cacheDir;
  }

  emit({ type: "progress", percent: 18, stage: "bundling" });
  const outDir = await bundle({
    entryPoint: path.join(__dirname, "src", "index.ts"),
    outDir: cacheDir,
    onProgress: (p) => {
      const frac = p > 1 ? p / 100 : p;
      emit({ type: "progress", percent: 18 + Math.round(frac * 12), stage: "bundling" });
    },
  });
  fs.writeFileSync(stampFile, needed, "utf8");
  return outDir;
}

async function main() {
  const args = parseArgs(process.argv);
  if (!args.props || !args.assets) {
    throw new Error("Missing required arguments: --props and --assets");
  }

  const rawProps = JSON.parse(fs.readFileSync(args.props, "utf8"));
  const { server, baseUrl } = await startAssetServer(args.assets);

  try {
    const inputProps = rewriteStagedUrls(rawProps, baseUrl);
    const serveUrl = await getOrBuildBundle();

    emit({ type: "progress", percent: 31, stage: "browser" });
    await ensureBrowser({
      onBrowserDownload: () => ({
        version: null,
        onProgress: ({ percent }) => {
          const frac = typeof percent === "number" ? (percent > 1 ? percent / 100 : percent) : 0;
          emit({
            type: "progress",
            percent: Math.min(33, 31 + Math.round(frac * 2)),
            stage: "browser",
          });
        },
      }),
    });

    emit({ type: "progress", percent: 33, stage: "preparing" });
    const composition = await selectComposition({
      serveUrl,
      id: "RainyWrapped",
      inputProps,
    });

    if (args.still !== undefined) {
      const frame = parseInt(args.still, 10) || 0;
      const outPath = path.resolve(args["still-out"] || "still.png");
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      await renderStill({
        composition,
        serveUrl,
        output: outPath,
        frame,
        inputProps,
        imageFormat: "png",
      });
      emit({ type: "done", output: outPath, frame });
      return;
    }

    if (!args.out) {
      throw new Error("Missing required argument: --out");
    }
    const outPath = path.resolve(args.out);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });

    let lastReported = 32;
    await renderMedia({
      composition,
      serveUrl,
      codec: "h264",
      audioCodec: "aac",
      outputLocation: outPath,
      inputProps,
      crf: 20,
      pixelFormat: "yuv420p",
      onProgress: ({ progress }) => {
        const pct = Math.min(99, 34 + Math.round(progress * 65));
        if (pct > lastReported) {
          lastReported = pct;
          emit({ type: "progress", percent: pct, stage: "rendering" });
        }
      },
    });

    const durationSec = Math.round((composition.durationInFrames / composition.fps) * 10) / 10;
    emit({ type: "done", output: outPath, durationSec });
  } finally {
    server.close();
  }
}

main().catch((err) => {
  process.stderr.write(`${err?.stack || err}\n`);
  process.exit(1);
});
