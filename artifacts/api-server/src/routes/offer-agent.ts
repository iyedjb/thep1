import { Router, type IRouter } from "express";
import { requireAuth } from "./auth";
import { logger } from "../lib/logger";
import { maskSecret } from "../lib/secret-box";
import { getHistory, getSettings, saveSettings } from "../lib/offer-agent/store";
import { hasShopee, hasTelegram, runOfferAgent } from "../lib/offer-agent/runner";
import { sendTelegramTest, verifyTelegram } from "../lib/offer-agent/telegram";
import { OfferAgentUserError, type OfferAgentSettings } from "../lib/offer-agent/types";

const router: IRouter = Router();

const TELEGRAM_TOKEN_RE = /^\d{5,15}:[A-Za-z0-9_-]{20,80}$/;
const TELEGRAM_CHAT_RE = /^(@[A-Za-z][A-Za-z0-9_]{3,63}|-?\d{5,20})$/;
const SHOPEE_APP_ID_RE = /^[A-Za-z0-9_-]{3,40}$/;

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
    lastRunAt: s.lastRunAt,
    ready: { shopee: hasShopee(s), telegram: hasTelegram(s) },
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

    if (body.enabled !== undefined) next.enabled = !!body.enabled;
    if (next.enabled && (!hasShopee(next) || !hasTelegram(next))) {
      throw new OfferAgentUserError("Para ativar o agendamento, configure a Shopee e o Telegram primeiro.");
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

export default router;
