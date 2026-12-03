import { spawn } from "child_process";
import { createRequire } from "module";
import fs from "fs";
import os from "os";
import path from "path";
import puppeteer from "puppeteer";
import { logger } from "../logger";
import { OfferAgentUserError } from "./types";

// Vertical 9:16 product video: blurred product photo as background, the sharp photo with a slow
// zoom in the middle, and a transparent overlay (name, prices, discount, CTA) drawn by headless
// Chromium on top — then muxed with an optional royalty-free track by ffmpeg.
export const VIDEO_WIDTH = 1080;
export const VIDEO_HEIGHT = 1920;
const DURATION_S = 10;
const FPS = 30;
const PRODUCT_BOX = 900;
const PRODUCT_Y = 380;
const RENDER_TIMEOUT_MS = 120_000;

// Product images are fetched server-side, so only marketplace CDNs are allowed (no SSRF into the
// internal network through a crafted image URL).
const ALLOWED_IMAGE_HOSTS = [/\.susercontent\.com$/i, /\.shopee\.com\.br$/i, /^shopee\.com\.br$/i, /\.shopeemobile\.com$/i, /\.shopee\.io$/i];

export type VideoOffer = {
  name: string;
  imageUrl: string;
  price: number;
  originalPrice: number | null;
  discount: number;
  rating: number;
  sales: number;
};

const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const integer = new Intl.NumberFormat("pt-BR");

export function mediaRoot(): string {
  return process.env["OFFER_AGENT_MEDIA_DIR"] || path.join(os.tmpdir(), "clicqlab-offer-agent");
}

export function videoFilePath(userId: number, fileName: string): string {
  return path.join(mediaRoot(), "videos", String(userId), path.basename(fileName));
}

function ffmpegBinary(): string {
  if (process.env["FFMPEG_PATH"]) return process.env["FFMPEG_PATH"];
  try {
    const require = createRequire(import.meta.url);
    return require("@ffmpeg-installer/ffmpeg").path as string;
  } catch {
    return "ffmpeg";
  }
}

export function isAllowedImageUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && ALLOWED_IMAGE_HOSTS.some((re) => re.test(url.hostname));
  } catch {
    return false;
  }
}

function esc(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function overlayHtml(offer: VideoOffer, cta: string): string {
  const proof: string[] = [];
  if (offer.rating > 0) proof.push(`&#9733; ${offer.rating.toFixed(1).replace(".", ",")}`);
  if (offer.sales > 0) proof.push(`${integer.format(offer.sales)} vendidos`);
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
    *{box-sizing:border-box;margin:0;padding:0}
    html,body{width:${VIDEO_WIDTH}px;height:${VIDEO_HEIGHT}px;background:transparent;font-family:"Segoe UI",Roboto,"Helvetica Neue",Arial,"FreeSans",sans-serif;color:#0f172a}
    .top{position:absolute;top:150px;left:90px;right:90px;display:flex;justify-content:space-between;align-items:center}
    .pill{background:#0ea5e9;color:#fff;font-size:44px;font-weight:800;letter-spacing:.08em;padding:18px 36px;border-radius:999px}
    .off{background:#e11d48;color:#fff;font-size:64px;font-weight:900;padding:14px 34px;border-radius:999px}
    .frame{position:absolute;top:${PRODUCT_Y - 10}px;left:${(VIDEO_WIDTH - PRODUCT_BOX) / 2 - 10}px;width:${PRODUCT_BOX + 20}px;height:${PRODUCT_BOX + 20}px;border:10px solid #fff;border-radius:28px;box-shadow:0 30px 80px rgba(0,0,0,.35)}
    .card{position:absolute;left:60px;right:60px;top:1330px;background:#fff;border-radius:44px;padding:44px 52px 48px;box-shadow:0 30px 80px rgba(0,0,0,.35)}
    .name{font-size:50px;font-weight:700;line-height:1.18;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
    .prices{display:flex;align-items:baseline;gap:28px;margin-top:22px}
    .old{font-size:44px;color:#64748b;text-decoration:line-through}
    .new{font-size:104px;font-weight:900;letter-spacing:-.02em}
    .proof{font-size:38px;color:#64748b;margin-top:6px}
    .cta{margin-top:30px;background:#0ea5e9;color:#fff;font-size:50px;font-weight:800;text-align:center;padding:26px;border-radius:999px}
  </style></head><body>
    <div class="top"><span class="pill">OFERTA</span>${offer.discount > 0 ? `<span class="off">-${offer.discount}%</span>` : ""}</div>
    <div class="frame"></div>
    <div class="card">
      <p class="name">${esc(offer.name)}</p>
      <div class="prices">${offer.originalPrice && offer.discount > 0 ? `<span class="old">${brl.format(offer.originalPrice)}</span>` : ""}<span class="new">${brl.format(offer.price)}</span></div>
      ${proof.length ? `<p class="proof">${proof.join(" &middot; ")}</p>` : ""}
      <div class="cta">${esc(cta)}</div>
    </div>
  </body></html>`;
}

function placeholderHtml(name: string): string {
  const initial = esc((name.replace(/^\[[^\]]*\]\s*/, "").trim()[0] || "?").toUpperCase());
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
    html,body{margin:0;width:${PRODUCT_BOX}px;height:${PRODUCT_BOX}px}
    body{display:flex;align-items:center;justify-content:center;background:linear-gradient(135deg,#e0f2fe,#bae6fd 55%,#7dd3fc);font-family:Arial,sans-serif;color:#0369a1;font-size:420px;font-weight:900}
  </style></head><body>${initial}</body></html>`;
}

// Launching Chromium costs ~15s; one shared instance is reused between renders and closed after
// a few idle minutes so it doesn't hold memory on the VPS when nobody is generating videos.
let sharedBrowser: Promise<any> | null = null;
let idleTimer: NodeJS.Timeout | null = null;
const BROWSER_IDLE_MS = 3 * 60_000;

async function getBrowser(): Promise<any> {
  if (idleTimer) clearTimeout(idleTimer);
  if (!sharedBrowser) {
    sharedBrowser = puppeteer.launch({ headless: true, args: ["--no-sandbox", "--disable-setuid-sandbox"] }).then((browser: any) => {
      browser.on("disconnected", () => { sharedBrowser = null; });
      return browser;
    });
    sharedBrowser.catch(() => { sharedBrowser = null; });
  }
  return sharedBrowser;
}

function releaseBrowserLater() {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(async () => {
    const current = sharedBrowser;
    sharedBrowser = null;
    try { await (await current)?.close(); } catch { /* already gone */ }
  }, BROWSER_IDLE_MS);
  idleTimer.unref();
}

async function renderStills(offer: VideoOffer, cta: string, overlayPath: string, placeholderPath: string | null) {
  const browser = await getBrowser();
  const page = await browser.newPage();
  try {
    await page.setViewport({ width: VIDEO_WIDTH, height: VIDEO_HEIGHT, deviceScaleFactor: 1 });
    await page.setContent(overlayHtml(offer, cta), { waitUntil: "load" });
    await page.screenshot({ path: overlayPath as `${string}.png`, type: "png", omitBackground: true });
    if (placeholderPath) {
      await page.setViewport({ width: PRODUCT_BOX, height: PRODUCT_BOX, deviceScaleFactor: 1 });
      await page.setContent(placeholderHtml(offer.name), { waitUntil: "load" });
      await page.screenshot({ path: placeholderPath as `${string}.png`, type: "png" });
    }
  } finally {
    await page.close().catch(() => undefined);
    releaseBrowserLater();
  }
}

async function downloadImage(url: string, target: string) {
  const response = await fetch(url, {
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      Accept: "image/avif,image/webp,image/jpeg,image/png,image/*;q=0.8",
    },
    redirect: "error",
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok || !String(response.headers.get("content-type") || "").startsWith("image/")) {
    throw new OfferAgentUserError("Não foi possível baixar a imagem do produto.", 502);
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length > 10 * 1024 * 1024) throw new OfferAgentUserError("A imagem do produto é grande demais.", 502);
  fs.writeFileSync(target, buffer);
}

function runFfmpeg(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegBinary(), args, { stdio: ["ignore", "ignore", "pipe"], windowsHide: true });
    let stderr = "";
    child.stderr.on("data", (chunk) => {
      stderr = (stderr + chunk.toString()).slice(-4000);
    });
    const timer = setTimeout(() => child.kill("SIGKILL"), RENDER_TIMEOUT_MS);
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg exited with code ${code}: ${stderr.split("\n").slice(-6).join(" | ")}`));
    });
  });
}

// One render at a time: ffmpeg + Chromium are CPU-heavy and the VPS also serves the app.
let queue: Promise<unknown> = Promise.resolve();

export function renderOfferVideo(
  offer: VideoOffer,
  options: { cta: string; music: { data: Buffer; mime: string } | null; outputPath: string },
): Promise<void> {
  const job = queue.then(() => renderNow(offer, options));
  queue = job.catch(() => undefined);
  return job;
}

async function renderNow(
  offer: VideoOffer,
  options: { cta: string; music: { data: Buffer; mime: string } | null; outputPath: string },
) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "offer-video-"));
  const timings: Record<string, number> = {};
  let mark = Date.now();
  const lap = (name: string) => { timings[name] = Date.now() - mark; mark = Date.now(); };
  try {
    const overlayPath = path.join(work, "overlay.png");
    let productPath = path.join(work, "product.img");
    const useImage = offer.imageUrl && isAllowedImageUrl(offer.imageUrl);
    if (useImage) await downloadImage(offer.imageUrl, productPath);
    else productPath = path.join(work, "placeholder.png");
    lap("image");
    await renderStills(offer, options.cta, overlayPath, useImage ? null : productPath);
    lap("stills");

    // Blur the background once as a still instead of on every one of the 300 frames.
    const backgroundPath = path.join(work, "background.png");
    await runFfmpeg([
      "-y", "-hide_banner", "-loglevel", "error", "-i", productPath,
      "-vf", `scale=${VIDEO_WIDTH / 4}:${VIDEO_HEIGHT / 4}:force_original_aspect_ratio=increase,crop=${VIDEO_WIDTH / 4}:${VIDEO_HEIGHT / 4},boxblur=12:2,eq=brightness=-0.12,scale=${VIDEO_WIDTH}:${VIDEO_HEIGHT}`,
      "-frames:v", "1", backgroundPath,
    ]);
    lap("background");

    const frames = DURATION_S * FPS;
    const args = [
      "-y", "-hide_banner", "-loglevel", "error",
      "-loop", "1", "-framerate", String(FPS), "-t", String(DURATION_S), "-i", backgroundPath,
      "-i", productPath,
      "-loop", "1", "-framerate", String(FPS), "-t", String(DURATION_S), "-i", overlayPath,
    ];
    let audioMap: string[] = [];
    let audioFilter = "";
    if (options.music) {
      const ext = options.music.mime.includes("mp4") || options.music.mime.includes("aac") ? "m4a" : options.music.mime.includes("ogg") ? "ogg" : "mp3";
      const musicPath = path.join(work, `music.${ext}`);
      fs.writeFileSync(musicPath, options.music.data);
      args.push("-stream_loop", "-1", "-i", musicPath);
      audioFilter = `;[3:a]atrim=0:${DURATION_S},asetpts=PTS-STARTPTS,afade=t=in:st=0:d=0.4,afade=t=out:st=${DURATION_S - 1.2}:d=1.2[a]`;
      audioMap = ["-map", "[a]", "-c:a", "aac", "-b:a", "128k"];
    }
    const zoom = `zoompan=z='min(zoom+0.0005,1.12)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=${PRODUCT_BOX}x${PRODUCT_BOX}:fps=${FPS}`;
    // zoompan's cost scales with its input size; 1.4x the output box keeps the zoom smooth enough.
    // Must be even: with an odd size, scale and pad round differently (1035 vs 1034) and ffmpeg aborts.
    const zoomInput = Math.round((PRODUCT_BOX * 1.4) / 2) * 2;
    const filter =
      `[0:v]setsar=1[bg];` +
      `[1:v]scale=${zoomInput}:${zoomInput}:force_original_aspect_ratio=decrease,pad=${zoomInput}:${zoomInput}:(ow-iw)/2:(oh-ih)/2:color=white,setsar=1,${zoom}[fg];` +
      `[bg][fg]overlay=${(VIDEO_WIDTH - PRODUCT_BOX) / 2}:${PRODUCT_Y}:shortest=1[base];` +
      `[base][2:v]overlay=0:0:shortest=1,format=yuv420p[v]` +
      audioFilter;
    args.push(
      "-filter_complex", filter,
      "-map", "[v]", ...audioMap,
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-r", String(FPS),
      "-t", String(DURATION_S), "-movflags", "+faststart",
      options.outputPath,
    );

    fs.mkdirSync(path.dirname(options.outputPath), { recursive: true });
    await runFfmpeg(args);
    lap("encode");
    logger.info({ timings }, "Offer agent: video rendered");
  } catch (err: any) {
    if (err instanceof OfferAgentUserError) throw err;
    logger.error({ err: err?.message }, "Offer agent: video render failed");
    throw new OfferAgentUserError("Não foi possível gerar o vídeo. Tente novamente.", 500);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}
