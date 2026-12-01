import { getDb } from "../sqlite";
import { decryptSecret, encryptSecret } from "../secret-box";
import type { OfferAgentSettings, PreparedOffer } from "./types";

const DEFAULTS = {
  enabled: false,
  intervalHours: 2,
  minDiscount: 20,
  minSales: 100,
  minRating: 4.5,
  maxPostsPerRun: 3,
};

function rowToSettings(userId: number, row: any): OfferAgentSettings {
  if (!row) {
    return {
      userId,
      ...DEFAULTS,
      keywords: [],
      shopeeAppId: "",
      shopeeSecret: "",
      telegramBotToken: "",
      telegramChatId: "",
      lastRunAt: null,
    };
  }
  return {
    userId,
    enabled: Number(row.enabled) === 1,
    intervalHours: Number(row.interval_hours) || DEFAULTS.intervalHours,
    minDiscount: Number(row.min_discount ?? DEFAULTS.minDiscount),
    minSales: Number(row.min_sales ?? DEFAULTS.minSales),
    minRating: Number(row.min_rating ?? DEFAULTS.minRating),
    maxPostsPerRun: Number(row.max_posts_per_run) || DEFAULTS.maxPostsPerRun,
    keywords: String(row.keywords || "").split(",").map((k) => k.trim()).filter(Boolean),
    shopeeAppId: row.shopee_app_id || "",
    shopeeSecret: decryptSecret(row.shopee_secret_encrypted),
    telegramBotToken: decryptSecret(row.telegram_bot_token_encrypted),
    telegramChatId: row.telegram_chat_id || "",
    lastRunAt: row.last_run_at || null,
  };
}

export async function getSettings(userId: number): Promise<OfferAgentSettings> {
  const row = await getDb().prepare("SELECT * FROM offer_agent_settings WHERE user_id = ?").get(userId);
  return rowToSettings(userId, row);
}

/** Persists a full settings object. Secrets are encrypted at rest; empty strings clear them. */
export async function saveSettings(s: OfferAgentSettings): Promise<void> {
  const now = new Date().toISOString();
  await getDb().prepare(`
    INSERT INTO offer_agent_settings
      (user_id, enabled, interval_hours, min_discount, min_sales, min_rating, max_posts_per_run, keywords,
       shopee_app_id, shopee_secret_encrypted, telegram_bot_token_encrypted, telegram_chat_id, last_run_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (user_id) DO UPDATE SET
      enabled = excluded.enabled,
      interval_hours = excluded.interval_hours,
      min_discount = excluded.min_discount,
      min_sales = excluded.min_sales,
      min_rating = excluded.min_rating,
      max_posts_per_run = excluded.max_posts_per_run,
      keywords = excluded.keywords,
      shopee_app_id = excluded.shopee_app_id,
      shopee_secret_encrypted = excluded.shopee_secret_encrypted,
      telegram_bot_token_encrypted = excluded.telegram_bot_token_encrypted,
      telegram_chat_id = excluded.telegram_chat_id,
      updated_at = excluded.updated_at
  `).run(
    s.userId,
    s.enabled ? 1 : 0,
    s.intervalHours,
    s.minDiscount,
    s.minSales,
    s.minRating,
    s.maxPostsPerRun,
    s.keywords.join(","),
    s.shopeeAppId || null,
    s.shopeeSecret ? encryptSecret(s.shopeeSecret) : null,
    s.telegramBotToken ? encryptSecret(s.telegramBotToken) : null,
    s.telegramChatId || null,
    s.lastRunAt,
    now,
  );
}

export async function markLastRun(userId: number, at: string): Promise<void> {
  await getDb().prepare("UPDATE offer_agent_settings SET last_run_at = ? WHERE user_id = ?").run(at, userId);
}

export async function listEnabledSettings(): Promise<OfferAgentSettings[]> {
  // Paused/banned accounts keep their settings but must stop posting.
  const rows = await getDb().prepare(
    "SELECT s.* FROM offer_agent_settings s JOIN users u ON u.id = s.user_id WHERE s.enabled = 1 AND (u.account_status IS NULL OR u.account_status = 'active')",
  ).all();
  return rows.map((row: any) => rowToSettings(Number(row.user_id), row));
}

export async function createRun(userId: number, triggerType: string, source: string): Promise<number> {
  const result = await getDb().prepare(
    "INSERT INTO offer_agent_runs (user_id, trigger_type, source, status, started_at) VALUES (?, ?, ?, 'running', ?)",
  ).run(userId, triggerType, source, new Date().toISOString());
  return Number(result.lastInsertRowid);
}

export async function finishRun(
  runId: number,
  data: { status: string; found: number; selected: number; posted: number; error?: string | null },
): Promise<void> {
  await getDb().prepare(
    "UPDATE offer_agent_runs SET status = ?, found = ?, selected = ?, posted = ?, error = ?, finished_at = ? WHERE id = ?",
  ).run(data.status, data.found, data.selected, data.posted, data.error ?? null, new Date().toISOString(), runId);
}

export async function recordPost(
  userId: number,
  runId: number,
  offer: PreparedOffer,
  channel: string,
  status: "posted" | "failed",
  error?: string,
): Promise<void> {
  await getDb().prepare(`
    INSERT INTO offer_agent_posts
      (user_id, run_id, marketplace, item_id, product_name, image_url, price, original_price, discount, sales,
       rating, commission_rate, affiliate_url, channel, copy_text, status, error, posted_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    userId, runId, offer.marketplace, offer.itemId, offer.name, offer.imageUrl, offer.price, offer.originalPrice,
    offer.discount, offer.sales, offer.rating, offer.commissionRate, offer.affiliateUrl, channel, offer.caption,
    status, error ?? null, new Date().toISOString(),
  );
}

/** Item ids successfully posted since `sinceIso` — used to avoid repeating the same offer. */
export async function recentlyPostedItemIds(userId: number, sinceIso: string): Promise<Set<string>> {
  const rows = await getDb().prepare(
    "SELECT DISTINCT item_id FROM offer_agent_posts WHERE user_id = ? AND status = 'posted' AND posted_at >= ?",
  ).all(userId, sinceIso);
  return new Set(rows.map((row: any) => String(row.item_id)));
}

export async function getHistory(userId: number) {
  const db = getDb();
  const runs = await db.prepare(
    "SELECT id, trigger_type, source, status, found, selected, posted, error, started_at, finished_at FROM offer_agent_runs WHERE user_id = ? ORDER BY id DESC LIMIT 20",
  ).all(userId);
  const posts = await db.prepare(
    "SELECT id, run_id, marketplace, item_id, product_name, image_url, price, discount, affiliate_url, channel, status, error, posted_at FROM offer_agent_posts WHERE user_id = ? ORDER BY id DESC LIMIT 50",
  ).all(userId);
  return { runs, posts };
}
