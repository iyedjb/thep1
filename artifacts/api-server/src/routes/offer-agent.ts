import { Router, type IRouter } from "express";
import { requireAuth } from "./auth";
import { logger } from "../lib/logger";
import { maskSecret } from "../lib/secret-box";
import fs from "fs";
import {
  addMusic,
  deleteMusic,
  deleteVideoRow,
  findVitrineOwner,
  getHistory,
  getSettings,
  getVideo,
  isVitrineSlugTaken,
  listMusic,
  listVideos,
  listVitrineOffers,
  saveSettings,
} from "../lib/offer-agent/store";
import { parseVideoOffer, startVideoJob, STALE_PROCESSING_MS } from "../lib/offer-agent/video-jobs";
import { videoFilePath } from "../lib/offer-agent/video";
import { hasDestination, hasShopee, hasTelegram, hasVitrine, runOfferAgent } from "../lib/offer-agent/runner";
import { sendTelegramTest, verifyTelegram } from "../lib/offer-agent/telegram";
import { renderVitrineNotFound, renderVitrinePage } from "../lib/offer-agent/vitrine-page";
import { OfferAgentUserError, type OfferAgentSettings } from "../lib/offer-agent/types";

const router: IRouter = Router();

const TELEGRAM_TOKEN_RE = /^\d{5,15}:[A-Za-z0-9_-]{20,80}$/;
const TELEGRAM_CHAT_RE = /^(@[A-Za-z][A-Za-z0-9_]{3,63}|-?\d{5,20})$/;
const SHOPEE_APP_ID_RE = /^[A-Za-z0-9_-]{3,40}$/;
const VITRINE_SLUG_RE = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;
const VITRINE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

function publicSettings(s: OfferAgentSettings) {
  return {
    enabled: s.enabled,
    intervalHours: s.intervalHours,
    minDiscount: s.minDiscount,
    minSales: s.minSales,
    minRating: s.minRating,
    maxPostsPerRun: s.maxPostsPerRun,
    keywords: s.keywords,
    shopeeAppId: s.shopeeAppId,
    hasShopeeSecret: !!s.shopeeSecret,
    telegramChatId: s.telegramChatId,
    hasTelegramToken: !!s.telegramBotToken,
    telegramTokenMasked: maskSecret(s.telegramBotToken),
    vitrineEnabled: s.vitrineEnabled,
    vitrineSlug: s.vitrineSlug,
    vitrineTitle: s.vitrineTitle,
    videoAuto: s.videoAuto,
    videoCta: s.videoCta,
    lastRunAt: s.lastRunAt,
    ready: { shopee: hasShopee(s), telegram: hasTelegram(s), vitrine: hasVitrine(s) },
  };
}

function clampInt(value: unknown, min: number, max: number, fallback: number) {
  const n = Math.round(Number(value));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

function handleError(res: any, err: any, context: string) {
  if (err instanceof OfferAgentUserError) {
    res.status(err.status).json({ error: err.message });
    return;
  }
  logger.error({ err: err?.message }, context);
  res.status(500).json({ error: "Erro inesperado no Agente de Ofertas." });
}

router.get("/offer-agent/settings", requireAuth, async (req: any, res) => {
  try {
    res.json(publicSettings(await getSettings(req.userId)));
  } catch (err) {
    handleError(res, err, "Offer agent: failed to load settings");
  }
});

router.put("/offer-agent/settings", requireAuth, async (req: any, res) => {
  try {
    const body = req.body || {};
    const current = await getSettings(req.userId);
    const next: OfferAgentSettings = { ...current };

    next.intervalHours = clampInt(body.intervalHours, 1, 24, current.intervalHours);
    next.minDiscount = clampInt(body.minDiscount, 0, 90, current.minDiscount);
    next.minSales = clampInt(body.minSales, 0, 100000, current.minSales);
    next.maxPostsPerRun = clampInt(body.maxPostsPerRun, 1, 10, current.maxPostsPerRun);
    const rating = Number(body.minRating);
    next.minRating = Number.isFinite(rating) ? Math.min(5, Math.max(0, Math.round(rating * 10) / 10)) : current.minRating;

    if (body.keywords !== undefined) {
      const raw: string[] = Array.isArray(body.keywords) ? body.keywords : String(body.keywords || "").split(",");
      next.keywords = raw
        .map((k) => String(k).replace(/,/g, " ").trim().slice(0, 40))
        .filter(Boolean)
        .slice(0, 5);
    }

    if (body.shopeeAppId !== undefined) {
      const appId = String(body.shopeeAppId || "").trim();
      if (appId && !SHOPEE_APP_ID_RE.test(appId)) throw new OfferAgentUserError("AppID da Shopee inválido.");
      next.shopeeAppId = appId;
    }
    const shopeeSecret = String(body.shopeeSecret || "").trim();
    if (shopeeSecret) {
      if (shopeeSecret.length > 200) throw new OfferAgentUserError("Secret da Shopee inválido.");
      next.shopeeSecret = shopeeSecret;
    }
    if (body.removeShopee) {
      next.shopeeAppId = "";
      next.shopeeSecret = "";
    }

    if (body.telegramChatId !== undefined) {
      const chatId = String(body.telegramChatId || "").trim();
      if (chatId && !TELEGRAM_CHAT_RE.test(chatId)) {
        throw new OfferAgentUserError('ID do canal inválido. Use "@nomedocanal" ou o ID numérico (ex: -1001234567890).');
      }
      next.telegramChatId = chatId;
    }
    const telegramToken = String(body.telegramBotToken || "").trim();
    if (telegramToken) {
      if (!TELEGRAM_TOKEN_RE.test(telegramToken)) throw new OfferAgentUserError("Token do bot inválido. Copie o token completo enviado pelo @BotFather.");
      next.telegramBotToken = telegramToken;
    }
    if (body.removeTelegram) {
      next.telegramBotToken = "";
      next.telegramChatId = "";
    }

    if (body.vitrineSlug !== undefined) {
      const slug = String(body.vitrineSlug || "").trim().toLowerCase();
      if (slug && !VITRINE_SLUG_RE.test(slug)) {
        throw new OfferAgentUserError("Endereço da vitrine inválido. Use de 3 a 40 letras minúsculas, números ou hífen (ex: ofertas-do-joao).");
      }
      if (slug && (await isVitrineSlugTaken(slug, next.userId))) {
        throw new OfferAgentUserError("Esse endereço de vitrine já está em uso. Escolha outro.", 409);
      }
      next.vitrineSlug = slug;
    }
    if (body.vitrineTitle !== undefined) next.vitrineTitle = String(body.vitrineTitle || "").trim().slice(0, 60);
    if (body.videoCta !== undefined) next.videoCta = String(body.videoCta || "").trim().slice(0, 40) || "Link na bio";
    if (body.videoAuto !== undefined) next.videoAuto = !!body.videoAuto;
    if (body.vitrineEnabled !== undefined) next.vitrineEnabled = !!body.vitrineEnabled;
    if (next.vitrineEnabled && !next.vitrineSlug) throw new OfferAgentUserError("Escolha o endereço da vitrine para ativá-la.");

    if (body.enabled !== undefined) next.enabled = !!body.enabled;
    if (next.enabled && (!hasShopee(next) || !hasDestination(next))) {
      throw new OfferAgentUserError("Para ativar o agendamento, configure a Shopee e ative a vitrine ou o Telegram.");
    }

    await saveSettings(next);
    res.json(publicSettings(next));
  } catch (err) {
    handleError(res, err, "Offer agent: failed to save settings");
  }
});

router.post("/offer-agent/telegram/test", requireAuth, async (req: any, res) => {
  try {
    const s = await getSettings(req.userId);
    if (!hasTelegram(s)) throw new OfferAgentUserError("Salve o token do bot e o ID do canal antes de testar.");
    const info = await verifyTelegram(s.telegramBotToken, s.telegramChatId);
    await sendTelegramTest(s.telegramBotToken, s.telegramChatId);
    res.json({ ok: true, ...info });
  } catch (err) {
    handleError(res, err, "Offer agent: telegram test failed");
  }
});

router.post("/offer-agent/preview", requireAuth, async (req: any, res) => {
  try {
    res.json(await runOfferAgent(req.userId, { dryRun: true, trigger: "preview" }));
  } catch (err) {
    handleError(res, err, "Offer agent: preview failed");
  }
});

router.post("/offer-agent/run", requireAuth, async (req: any, res) => {
  try {
    res.json(await runOfferAgent(req.userId, { dryRun: false, trigger: "manual" }));
  } catch (err) {
    handleError(res, err, "Offer agent: manual run failed");
  }
});

router.get("/offer-agent/history", requireAuth, async (req: any, res) => {
  try {
    res.json(await getHistory(req.userId));
  } catch (err) {
    handleError(res, err, "Offer agent: failed to load history");
  }
});

// ---- Videos ----

router.post("/offer-agent/videos", requireAuth, async (req: any, res) => {
  try {
    const { itemId, offer } = parseVideoOffer(req.body?.offer);
    const id = await startVideoJob(req.userId, itemId, offer);
    res.status(202).json({ id, status: "processing" });
  } catch (err) {
    handleError(res, err, "Offer agent: failed to start video");
  }
});

router.get("/offer-agent/videos", requireAuth, async (req: any, res) => {
  try {
    const rows = await listVideos(req.userId);
    const now = Date.now();
    res.json(rows.map((row: any) => {
      let status = row.status;
      let error = row.error;
      if (status === "processing" && now - Date.parse(row.created_at) > STALE_PROCESSING_MS) {
        status = "failed";
        error = "A geração foi interrompida. Gere novamente.";
      }
      // Files live in temporary storage (regenerable); a redeploy or cleanup can remove them.
      if (status === "ready" && (!row.file_name || !fs.existsSync(videoFilePath(req.userId, row.file_name)))) {
        status = "expired";
        error = "O arquivo expirou. Gere novamente.";
      }
      return { id: Number(row.id), itemId: row.item_id, productName: row.product_name, status, error, createdAt: row.created_at };
    }));
  } catch (err) {
    handleError(res, err, "Offer agent: failed to list videos");
  }
});

router.get("/offer-agent/videos/:id/file", requireAuth, async (req: any, res) => {
  try {
    const video = await getVideo(req.userId, Number(req.params.id));
    const filePath = video?.file_name ? videoFilePath(req.userId, video.file_name) : "";
    if (!video || video.status !== "ready" || !filePath || !fs.existsSync(filePath)) {
      res.status(404).json({ error: "Vídeo não encontrado." });
      return;
    }
    res.download(filePath, video.file_name.replace(/^\d+-/, ""));
  } catch (err) {
    handleError(res, err, "Offer agent: failed to download video");
  }
});

router.delete("/offer-agent/videos/:id", requireAuth, async (req: any, res) => {
  try {
    const video = await getVideo(req.userId, Number(req.params.id));
    if (video?.file_name) fs.rmSync(videoFilePath(req.userId, video.file_name), { force: true });
    await deleteVideoRow(req.userId, Number(req.params.id));
    res.json({ ok: true });
  } catch (err) {
    handleError(res, err, "Offer agent: failed to delete video");
  }
});

// ---- Music (royalty-free tracks) ----

const MAX_MUSIC_BYTES = 8 * 1024 * 1024;
const MAX_MUSIC_TRACKS = 5;

// Trust the file's own bytes, not the browser-reported type.
function detectAudioMime(data: Buffer): string | null {
  if (data.length < 12) return null;
  if (data.subarray(0, 3).toString("latin1") === "ID3" || (data[0] === 0xff && (data[1] & 0xe0) === 0xe0)) return "audio/mpeg";
  if (data.subarray(4, 8).toString("latin1") === "ftyp") return "audio/mp4";
  if (data.subarray(0, 4).toString("latin1") === "OggS") return "audio/ogg";
  return null;
}

router.get("/offer-agent/music", requireAuth, async (req: any, res) => {
  try {
    res.json(await listMusic(req.userId));
  } catch (err) {
    handleError(res, err, "Offer agent: failed to list music");
  }
});

router.post("/offer-agent/music", requireAuth, async (req: any, res) => {
  try {
    const name = String(req.body?.name || "").trim().slice(0, 80) || "Trilha";
    const base64 = String(req.body?.dataBase64 || "").replace(/^data:[^,]*,/, "");
    const data = Buffer.from(base64, "base64");
    if (data.length === 0) throw new OfferAgentUserError("Arquivo de áudio vazio.");
    if (data.length > MAX_MUSIC_BYTES) throw new OfferAgentUserError("A trilha pode ter no máximo 8 MB.");
    const mime = detectAudioMime(data);
    if (!mime) throw new OfferAgentUserError("Formato não suportado. Envie MP3, M4A ou OGG.");
    if ((await listMusic(req.userId)).length >= MAX_MUSIC_TRACKS) {
      throw new OfferAgentUserError(`Você pode ter até ${MAX_MUSIC_TRACKS} trilhas. Remova uma antes de enviar outra.`);
    }
    const id = await addMusic(req.userId, name, mime, data);
    res.status(201).json({ id, name, mime, size: data.length });
  } catch (err) {
    handleError(res, err, "Offer agent: failed to upload music");
  }
});

router.delete("/offer-agent/music/:id", requireAuth, async (req: any, res) => {
  try {
    const removed = await deleteMusic(req.userId, Number(req.params.id));
    if (!removed) {
      res.status(404).json({ error: "Trilha não encontrada." });
      return;
    }
    res.json({ ok: true });
  } catch (err) {
    handleError(res, err, "Offer agent: failed to delete music");
  }
});

// Public "link na bio" page. Mounted before generator.ts, whose catch-all /public/:slug handler
// would otherwise treat "ofertas" as a presell slug.
export const offerAgentPublicRouter: IRouter = Router();

offerAgentPublicRouter.get("/public/ofertas/:handle", async (req, res) => {
  res.type("html");
  try {
    const handle = String(req.params.handle || "").toLowerCase();
    const owner = VITRINE_SLUG_RE.test(handle) ? await findVitrineOwner(handle) : null;
    if (!owner) {
      res.status(404).set("Cache-Control", "no-store").send(renderVitrineNotFound());
      return;
    }
    const offers = await listVitrineOffers(owner.userId, new Date(Date.now() - VITRINE_WINDOW_MS).toISOString());
    const forwardedHost = String(req.headers["x-forwarded-host"] || "").split(",")[0].trim();
    const forwardedProto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim();
    const base = String(process.env["PUBLIC_APP_URL"] || `${forwardedProto || req.protocol}://${forwardedHost || req.get("host")}`).replace(/\/$/, "");
    const firstName = owner.ownerName.split(" ")[0];
    res.set("Cache-Control", "public, max-age=60").send(renderVitrinePage({
      title: owner.title || (firstName ? `Ofertas de ${firstName}` : "Ofertas do dia"),
      offers,
      canonicalUrl: `${base}/ofertas/${handle}`,
    }));
  } catch (err: any) {
    logger.error({ err: err?.message }, "Offer agent: vitrine render failed");
    res.status(500).set("Cache-Control", "no-store").send(renderVitrineNotFound());
  }
});

export default router;
