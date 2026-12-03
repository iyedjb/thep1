import { getDb } from "../sqlite";
import { decryptSecret, encryptSecret } from "../secret-box";
import type { OfferAgentSettings, PreparedOffer } from "./types";

export const DEFAULT_VIDEO_CTA = "Link na bio";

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
      vitrineEnabled: false,
      vitrineSlug: "",
      vitrineTitle: "",
      videoAuto: false,
      videoCta: DEFAULT_VIDEO_CTA,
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
    vitrineEnabled: Number(row.vitrine_enabled) === 1,
    vitrineSlug: row.vitrine_slug || "",
    vitrineTitle: row.vitrine_title || "",
    videoAuto: Number(row.video_auto) === 1,
    videoCta: row.video_cta || DEFAULT_VIDEO_CTA,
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
       shopee_app_id, shopee_secret_encrypted, telegram_bot_token_encrypted, telegram_chat_id,
       vitrine_enabled, vitrine_slug, vitrine_title, video_auto, video_cta, last_run_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
      vitrine_enabled = excluded.vitrine_enabled,
      vitrine_slug = excluded.vitrine_slug,
      vitrine_title = excluded.vitrine_title,
      video_auto = excluded.video_auto,
      video_cta = excluded.video_cta,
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
    s.vitrineEnabled ? 1 : 0,
    s.vitrineSlug || null,
    s.vitrineTitle || null,
    s.videoAuto ? 1 : 0,
    s.videoCta || null,
    s.lastRunAt,
    now,
  );
}

// ---- Music (royalty-free tracks uploaded by the user) ----

export async function listMusic(userId: number) {
  const rows = await getDb().prepare(
    "SELECT id, name, mime, size, created_at FROM offer_agent_music WHERE user_id = ? ORDER BY id DESC",
  ).all(userId);
  return rows.map((r: any) => ({ id: Number(r.id), name: r.name, mime: r.mime, size: Number(r.size), createdAt: r.created_at }));
}

export async function addMusic(userId: number, name: string, mime: string, data: Buffer): Promise<number> {
  const result = await getDb().prepare(
    "INSERT INTO offer_agent_music (user_id, name, mime, size, data, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  ).run(userId, name, mime, data.length, data, new Date().toISOString());
  return Number(result.lastInsertRowid);
}

export async function deleteMusic(userId: number, id: number): Promise<boolean> {
  const result = await getDb().prepare("DELETE FROM offer_agent_music WHERE id = ? AND user_id = ?").run(id, userId);
  return result.changes > 0;
}

/** A random track of the user's, or null when they have none. */
export async function pickMusic(userId: number): Promise<{ data: Buffer; mime: string } | null> {
  const ids = await getDb().prepare("SELECT id FROM offer_agent_music WHERE user_id = ?").all(userId);
  if (ids.length === 0) return null;
  const chosen = (ids[Math.floor(Math.random() * ids.length)] as any).id;
  const row: any = await getDb().prepare("SELECT data, mime FROM offer_agent_music WHERE id = ?").get(chosen);
  if (!row?.data) return null;
  return { data: Buffer.isBuffer(row.data) ? row.data : Buffer.from(row.data), mime: row.mime };
}

// ---- Rendered videos (files on disk, indexed here) ----

export async function createVideo(userId: number, itemId: string, productName: string): Promise<number> {
  const result = await getDb().prepare(
    "INSERT INTO offer_agent_videos (user_id, item_id, product_name, status, created_at) VALUES (?, ?, ?, 'processing', ?)",
  ).run(userId, itemId, productName, new Date().toISOString());
  return Number(result.lastInsertRowid);
}

export async function finishVideo(id: number, data: { status: "ready" | "failed"; fileName?: string; error?: string }) {
  await getDb().prepare("UPDATE offer_agent_videos SET status = ?, file_name = ?, error = ? WHERE id = ?")
    .run(data.status, data.fileName ?? null, data.error ?? null, id);
}

export async function listVideos(userId: number) {
  return getDb().prepare(
    "SELECT id, item_id, product_name, file_name, status, error, created_at FROM offer_agent_videos WHERE user_id = ? ORDER BY id DESC LIMIT 30",
  ).all(userId);
}

export async function getVideo(userId: number, id: number): Promise<any> {
  return getDb().prepare("SELECT * FROM offer_agent_videos WHERE id = ? AND user_id = ?").get(id, userId);
}

export async function deleteVideoRow(userId: number, id: number): Promise<void> {
  await getDb().prepare("DELETE FROM offer_agent_videos WHERE id = ? AND user_id = ?").run(id, userId);
}

export async function isVitrineSlugTaken(slug: string, exceptUserId: number): Promise<boolean> {
  const row = await getDb().prepare("SELECT user_id FROM offer_agent_settings WHERE vitrine_slug = ? AND user_id <> ?").get(slug, exceptUserId);
  return !!row;
}

/** Owner of an enabled vitrine, or null (unknown slug, disabled, or paused/banned account). */
export async function findVitrineOwner(slug: string): Promise<{ userId: number; title: string; ownerName: string } | null> {
  const row: any = await getDb().prepare(
    "SELECT s.user_id, s.vitrine_title, u.name FROM offer_agent_settings s JOIN users u ON u.id = s.user_id WHERE s.vitrine_slug = ? AND s.vitrine_enabled = 1 AND (u.account_status IS NULL OR u.account_status = 'active')",
  ).get(slug);
  if (!row) return null;
  return { userId: Number(row.user_id), title: row.vitrine_title || "", ownerName: row.name || "" };
}

export type VitrineOffer = {
  itemId: string;
  name: string;
  imageUrl: string;
  price: number;
  originalPrice: number | null;
  discount: number;
  sales: number;
  rating: number;
  affiliateUrl: string;
  postedAt: string;
};

/** Most recent published offers (any channel), one entry per product. */
export async function listVitrineOffers(userId: number, sinceIso: string, limit = 40): Promise<VitrineOffer[]> {
  const rows = await getDb().prepare(
    "SELECT item_id, product_name, image_url, price, original_price, discount, sales, rating, affiliate_url, posted_at FROM offer_agent_posts WHERE user_id = ? AND status = 'posted' AND posted_at >= ? ORDER BY posted_at DESC, id DESC LIMIT 300",
  ).all(userId, sinceIso);
  const seen = new Set<string>();
  const offers: VitrineOffer[] = [];
  for (const row of rows as any[]) {
    const itemId = String(row.item_id);
    if (seen.has(itemId) || !row.affiliate_url) continue;
    seen.add(itemId);
    offers.push({
      itemId,
      name: row.product_name || "",
      imageUrl: row.image_url || "",
      price: Number(row.price) || 0,
      originalPrice: row.original_price == null ? null : Number(row.original_price),
      discount: Number(row.discount) || 0,
      sales: Number(row.sales) || 0,
      rating: Number(row.rating) || 0,
      affiliateUrl: row.affiliate_url,
      postedAt: row.posted_at,
    });
    if (offers.length >= limit) break;
  }
  return offers;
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
