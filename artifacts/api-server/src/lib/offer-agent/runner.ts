import { logger } from "../logger";
import { demoProducts } from "./demo";
import { fetchShopeeOffers, resolveShopeeAffiliateLink } from "./shopee";
import { sendTelegramOffer } from "./telegram";
import { writeCaptions } from "./copywriter";
import { startVideoJob } from "./video-jobs";
import {
  createRun,
  finishRun,
  getSettings,
  listEnabledSettings,
  markLastRun,
  recentlyPostedItemIds,
  recordPost,
} from "./store";
import type { OfferAgentSettings, OfferProduct, PreparedOffer } from "./types";
import { OfferAgentUserError } from "./types";

const REPOST_COOLDOWN_MS = 72 * 60 * 60 * 1000;
const DELAY_BETWEEN_POSTS_MS = 3000;
const running = new Set<number>();

export type OfferAgentRunResult = {
  dryRun: boolean;
  source: "shopee" | "demo";
  found: number;
  selected: number;
  posted: number;
  failed: number;
  copyProvider: string;
  offers: Array<PreparedOffer & { postStatus?: "posted" | "failed"; postError?: string }>;
};

function score(p: OfferProduct): number {
  return p.discount + Math.log10(p.sales + 1) * 15 + (p.rating - 4) * 20 + p.commissionRate * 50;
}

export function curate(products: OfferProduct[], settings: OfferAgentSettings, exclude: Set<string>): Array<OfferProduct & { score: number }> {
  return products
    .filter((p) => !exclude.has(p.itemId))
    .filter((p) => p.discount >= settings.minDiscount && p.sales >= settings.minSales && p.rating >= settings.minRating)
    .map((p) => ({ ...p, score: Math.round(score(p) * 10) / 10 }))
    .sort((a, b) => b.score - a.score)
    .slice(0, settings.maxPostsPerRun);
}

export function hasShopee(s: OfferAgentSettings) {
  return !!(s.shopeeAppId && s.shopeeSecret);
}

export function hasTelegram(s: OfferAgentSettings) {
  return !!(s.telegramBotToken && s.telegramChatId);
}

export function hasVitrine(s: OfferAgentSettings) {
  return !!(s.vitrineEnabled && s.vitrineSlug);
}

/** At least one place to publish to. */
export function hasDestination(s: OfferAgentSettings) {
  return hasTelegram(s) || hasVitrine(s);
}

export async function runOfferAgent(
  userId: number,
  options: { dryRun: boolean; trigger: "manual" | "schedule" | "preview" },
): Promise<OfferAgentRunResult> {
  if (running.has(userId)) throw new OfferAgentUserError("O agente já está rodando. Aguarde terminar.", 409);
  running.add(userId);
  try {
    const settings = await getSettings(userId);
    const useShopee = hasShopee(settings);
    if (!options.dryRun) {
      if (!useShopee) throw new OfferAgentUserError("Configure o AppID e o Secret da Shopee antes de publicar.");
      if (!hasDestination(settings)) throw new OfferAgentUserError("Ative a vitrine ou configure o Telegram antes de publicar.");
    }
    const source: "shopee" | "demo" = useShopee ? "shopee" : "demo";

    const products = useShopee
      ? await fetchShopeeOffers(settings.shopeeAppId, settings.shopeeSecret, settings.keywords)
      : demoProducts();
    const exclude = await recentlyPostedItemIds(userId, new Date(Date.now() - REPOST_COOLDOWN_MS).toISOString());
    const curated = curate(products, settings, exclude);

    if (useShopee) {
      for (const offer of curated) {
        offer.affiliateUrl = await resolveShopeeAffiliateLink(settings.shopeeAppId, settings.shopeeSecret, offer);
      }
    }

    const { captions, provider } = await writeCaptions(curated);
    const prepared: OfferAgentRunResult["offers"] = curated.map((offer) => ({ ...offer, caption: captions.get(offer.itemId) || "" }));
    const result: OfferAgentRunResult = {
      dryRun: options.dryRun,
      source,
      found: products.length,
      selected: prepared.length,
      posted: 0,
      failed: 0,
      copyProvider: provider,
      offers: prepared,
    };
    if (options.dryRun) return result;

    await markLastRun(userId, new Date().toISOString());
    const runId = await createRun(userId, options.trigger, source);
    try {
      const toTelegram = hasTelegram(settings);
      const toVitrine = hasVitrine(settings);
      for (let i = 0; i < prepared.length; i++) {
        const offer = prepared[i];
        let published = false;
        if (toVitrine) {
          // The vitrine page reads straight from the posts table, so recording it is the publication.
          await recordPost(userId, runId, offer, "vitrine", "posted");
          published = true;
        }
        if (toTelegram) {
          if (i > 0) await new Promise((resolve) => setTimeout(resolve, DELAY_BETWEEN_POSTS_MS));
          try {
            await sendTelegramOffer(settings.telegramBotToken, settings.telegramChatId, offer);
            await recordPost(userId, runId, offer, "telegram", "posted");
            published = true;
          } catch (err: any) {
            offer.postError = err instanceof OfferAgentUserError ? err.message : "Falha ao publicar.";
            await recordPost(userId, runId, offer, "telegram", "failed", offer.postError);
          }
        }
        offer.postStatus = published ? "posted" : "failed";
        if (published) result.posted++;
        if (offer.postError) result.failed++;
      }
      if (settings.videoAuto) {
        // Queued in the background (one render at a time); the run itself doesn't wait for them.
        for (const offer of prepared.filter((o) => o.postStatus === "posted")) {
          await startVideoJob(userId, offer.itemId, {
            name: offer.name,
            imageUrl: offer.imageUrl,
            price: offer.price,
            originalPrice: offer.originalPrice,
            discount: offer.discount,
            rating: offer.rating,
            sales: offer.sales,
          }).catch((err) => logger.warn({ userId, err: err?.message }, "Offer agent: could not queue video"));
        }
      }
      const status = result.failed === 0 ? "success" : result.posted > 0 ? "partial" : "error";
      await finishRun(runId, {
        status,
        found: result.found,
        selected: result.selected,
        posted: result.posted,
        error: result.failed > 0 ? prepared.find((o) => o.postError)?.postError : null,
      });
    } catch (err: any) {
      await finishRun(runId, { status: "error", found: result.found, selected: result.selected, posted: result.posted, error: err?.message || "Erro inesperado" });
      throw err;
    }
    return result;
  } finally {
    running.delete(userId);
  }
}

let schedulerStarted = false;

/** Runs every user whose schedule is due. One process only — set OFFER_AGENT_SCHEDULER=off on extra instances. */
export function startOfferAgentScheduler() {
  if (schedulerStarted || process.env["OFFER_AGENT_SCHEDULER"] === "off") return;
  schedulerStarted = true;

  const tick = async () => {
    try {
      const now = Date.now();
      const due = (await listEnabledSettings()).filter((s) => {
        if (!hasShopee(s) || !hasDestination(s)) return false;
        const last = s.lastRunAt ? Date.parse(s.lastRunAt) : 0;
        return !last || now - last >= s.intervalHours * 60 * 60 * 1000;
      });
      for (const s of due) {
        // Mark before running so a slow or failing run isn't retried on every tick.
        await markLastRun(s.userId, new Date().toISOString());
        try {
          const result = await runOfferAgent(s.userId, { dryRun: false, trigger: "schedule" });
          logger.info({ userId: s.userId, posted: result.posted, failed: result.failed }, "Offer agent scheduled run finished");
        } catch (err: any) {
          logger.warn({ userId: s.userId, err: err?.message }, "Offer agent scheduled run failed");
        }
      }
    } catch (err: any) {
      logger.error({ err: err?.message }, "Offer agent scheduler tick failed");
    }
  };

  setTimeout(tick, 60_000).unref();
  setInterval(tick, 5 * 60_000).unref();
  logger.info("Offer agent scheduler started");
}
