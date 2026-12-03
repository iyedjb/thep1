import fs from "fs";
import { logger } from "../logger";
import { createVideo, finishVideo, getSettings, pickMusic } from "./store";
import { OfferAgentUserError } from "./types";
import { isAllowedImageUrl, renderOfferVideo, videoFilePath, type VideoOffer } from "./video";

// A "processing" row older than this belongs to a render that died with the server.
export const STALE_PROCESSING_MS = 10 * 60_000;

function slugify(value: string): string {
  return value
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toLowerCase().replace(/^\[[^\]]*\]\s*/, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "oferta";
}

/** Validates offer data coming from the client (preview results are not stored server-side). */
export function parseVideoOffer(raw: any): { itemId: string; offer: VideoOffer } {
  const num = (v: unknown, min: number, max: number) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : 0;
  };
  const name = String(raw?.name || "").trim().slice(0, 200);
  const itemId = String(raw?.itemId || "").trim().slice(0, 80);
  const price = num(raw?.price, 0, 1_000_000);
  if (!name || !itemId || price <= 0) throw new OfferAgentUserError("Dados da oferta incompletos para gerar o vídeo.");
  const imageUrl = String(raw?.imageUrl || "").trim();
  const originalPrice = raw?.originalPrice == null ? null : num(raw.originalPrice, 0, 1_000_000) || null;
  return {
    itemId,
    offer: {
      name,
      // Unknown hosts are ignored (placeholder art is used) instead of being fetched server-side.
      imageUrl: imageUrl && isAllowedImageUrl(imageUrl) ? imageUrl : "",
      price,
      originalPrice,
      discount: Math.round(num(raw?.discount, 0, 99)),
      rating: num(raw?.rating, 0, 5),
      sales: Math.round(num(raw?.sales, 0, 100_000_000)),
    },
  };
}

/** Creates the video row right away and renders in the background; the client polls the list. */
export async function startVideoJob(userId: number, itemId: string, offer: VideoOffer): Promise<number> {
  const videoId = await createVideo(userId, itemId, offer.name);
  const fileName = `${videoId}-${slugify(offer.name)}.mp4`;
  void (async () => {
    try {
      const settings = await getSettings(userId);
      const music = await pickMusic(userId);
      await renderOfferVideo(offer, { cta: settings.videoCta, music, outputPath: videoFilePath(userId, fileName) });
      await finishVideo(videoId, { status: "ready", fileName });
    } catch (err: any) {
      const message = err instanceof OfferAgentUserError ? err.message : "Falha ao gerar o vídeo.";
      logger.warn({ userId, videoId, err: err?.message }, "Offer agent: video job failed");
      try { fs.rmSync(videoFilePath(userId, fileName), { force: true }); } catch { /* nothing to clean */ }
      await finishVideo(videoId, { status: "failed", error: message }).catch(() => undefined);
    }
  })();
  return videoId;
}
