import { getDb } from "../sqlite";
import type { AdsResult, CandidateKind, GeneratedAds, Infoproduct } from "./types";

export type InfoproductInput = Omit<Infoproduct, "id" | "createdAt" | "updatedAt" | "pageCheckedAt">;

const PLATFORMS = new Set(["hotmart", "kiwify", "eduzz", "monetizze", "outro"]);

function rowToInfoproduct(row: any): Infoproduct {
  return {
    id: Number(row.id),
    platform: PLATFORMS.has(row.platform) ? row.platform : "outro",
    name: row.name || "",
    description: row.description || "",
    price: Number(row.price) || 0,
    commissionRate: Number(row.commission_rate) || 0,
    commissionValue: Number(row.commission_value) || 0,
    temperature: row.temperature == null ? null : Number(row.temperature),
    affiliateUrl: row.affiliate_url || "",
    salesPageUrl: row.sales_page_url || "",
    imageUrl: row.image_url || "",
    keywords: String(row.keywords || "").split(",").map((k) => k.trim()).filter(Boolean),
    pageCheckedAt: row.page_checked_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function listInfoproducts(userId: number): Promise<Infoproduct[]> {
  const rows = await getDb().prepare("SELECT * FROM product_radar_infoproducts WHERE user_id = ? ORDER BY id DESC").all(userId);
  return rows.map(rowToInfoproduct);
}

export async function getInfoproduct(userId: number, id: number): Promise<Infoproduct | null> {
  const row = await getDb().prepare("SELECT * FROM product_radar_infoproducts WHERE user_id = ? AND id = ?").get(userId, id);
  return row ? rowToInfoproduct(row) : null;
}

export async function countInfoproducts(userId: number): Promise<number> {
  const row: any = await getDb().prepare("SELECT COUNT(*) AS total FROM product_radar_infoproducts WHERE user_id = ?").get(userId);
  return Number(row?.total) || 0;
}

/** Inserts (id = null) or updates an infoproduct. `pageCheckedAt` is kept unless the sales page URL changed. */
export async function saveInfoproduct(userId: number, id: number | null, input: InfoproductInput, pageCheckedAt: string | null): Promise<Infoproduct> {
  const now = new Date().toISOString();
  const values = [
    input.platform, input.name, input.description, input.price, input.commissionRate, input.commissionValue,
    input.temperature, input.affiliateUrl, input.salesPageUrl || null, input.imageUrl || null, input.keywords.join(","),
    pageCheckedAt,
  ];
  if (id == null) {
    const result = await getDb().prepare(`
      INSERT INTO product_radar_infoproducts
        (user_id, platform, name, description, price, commission_rate, commission_value, temperature,
         affiliate_url, sales_page_url, image_url, keywords, page_checked_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(userId, ...values, now, now);
    const created = await getInfoproduct(userId, Number(result.lastInsertRowid));
    if (!created) throw new Error("infoproduct insert not found");
    return created;
  }
  await getDb().prepare(`
    UPDATE product_radar_infoproducts SET
      platform = ?, name = ?, description = ?, price = ?, commission_rate = ?, commission_value = ?, temperature = ?,
      affiliate_url = ?, sales_page_url = ?, image_url = ?, keywords = ?, page_checked_at = ?, updated_at = ?
    WHERE user_id = ? AND id = ?
  `).run(...values, now, userId, id);
  const updated = await getInfoproduct(userId, id);
  if (!updated) throw new Error("infoproduct update not found");
  return updated;
}

export async function deleteInfoproduct(userId: number, id: number): Promise<boolean> {
  const result = await getDb().prepare("DELETE FROM product_radar_infoproducts WHERE user_id = ? AND id = ?").run(userId, id);
  return result.changes > 0;
}

export async function saveAds(
  userId: number,
  data: { candidateId: string; kind: CandidateKind; productName: string; price: number; affiliateUrl: string; provider: string; ads: GeneratedAds },
): Promise<AdsResult> {
  const createdAt = new Date().toISOString();
  const result = await getDb().prepare(`
    INSERT INTO product_radar_ads (user_id, candidate_id, kind, product_name, price, affiliate_url, provider, payload, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(userId, data.candidateId, data.kind, data.productName, data.price, data.affiliateUrl, data.provider, JSON.stringify(data.ads), createdAt);
  return { id: Number(result.lastInsertRowid) || null, ...data, createdAt };
}

export async function listAds(userId: number, limit = 20): Promise<AdsResult[]> {
  const rows = await getDb().prepare(
    "SELECT * FROM product_radar_ads WHERE user_id = ? ORDER BY id DESC LIMIT ?",
  ).all(userId, limit);
  const results: AdsResult[] = [];
  for (const row of rows as any[]) {
    try {
      results.push({
        id: Number(row.id),
        candidateId: row.candidate_id,
        kind: row.kind,
        productName: row.product_name || "",
        price: Number(row.price) || 0,
        affiliateUrl: row.affiliate_url || "",
        provider: row.provider || "template",
        ads: JSON.parse(row.payload),
        createdAt: row.created_at,
      });
    } catch {
      // A corrupt payload only hides that one entry.
    }
  }
  return results;
}

export async function deleteAds(userId: number, id: number): Promise<boolean> {
  const result = await getDb().prepare("DELETE FROM product_radar_ads WHERE user_id = ? AND id = ?").run(userId, id);
  return result.changes > 0;
}
