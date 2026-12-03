import { Router, type IRouter } from "express";
import { requireAuth } from "./auth";
import { logger } from "../lib/logger";
import { writeAds } from "../lib/product-radar/ad-writer";
import { normalizeKeywords, resolveCandidate, searchRadar, shopeeCredentials } from "../lib/product-radar/radar";
import { parsePublicUrl, readSalesPage } from "../lib/product-radar/sales-page";
import { getTrendingBR } from "../lib/product-radar/signals";
import {
  countInfoproducts,
  deleteAds,
  deleteInfoproduct,
  getInfoproduct,
  listAds,
  listInfoproducts,
  saveAds,
  saveInfoproduct,
  type InfoproductInput,
} from "../lib/product-radar/store";
import { RadarUserError, type Infoproduct } from "../lib/product-radar/types";

const router: IRouter = Router();

const PLATFORMS = new Set<Infoproduct["platform"]>(["hotmart", "kiwify", "eduzz", "monetizze", "outro"]);
const ADS_PER_HOUR = 30;
const VERIFIED_TTL_MS = 60 * 60 * 1000;

// Sales pages read through /inspect in the last hour, so saving can mark the page as verified
// without trusting a flag sent by the browser.
const verifiedPages = new Map<number, Map<string, number>>();
const adsUsage = new Map<number, number[]>();

function handleError(res: any, err: any, context: string) {
  if (err instanceof RadarUserError) {
    res.status(err.status).json({ error: err.message });
    return;
  }
  logger.error({ err: err?.message }, context);
  res.status(500).json({ error: "Erro inesperado no Radar de produtos." });
}

function num(value: unknown, min: number, max: number): number | null {
  if (value === "" || value == null) return null;
  const n = Number(String(value).replace(",", "."));
  if (!Number.isFinite(n)) return null;
  return Math.min(max, Math.max(min, n));
}

function optionalUrl(value: unknown, field: string): string {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  try {
    return parsePublicUrl(raw).toString();
  } catch {
    throw new RadarUserError(`${field}: link inválido. Use o endereço completo com https://.`);
  }
}

function parseInfoproduct(body: any): InfoproductInput {
  const platform = String(body?.platform || "outro") as Infoproduct["platform"];
  if (!PLATFORMS.has(platform)) throw new RadarUserError("Plataforma inválida.");
  const name = String(body?.name ?? "").replace(/\s+/g, " ").trim();
  if (name.length < 3) throw new RadarUserError("Informe o nome do produto.");
  const affiliateUrl = optionalUrl(body?.affiliateUrl, "Link de afiliado");
  if (!affiliateUrl) throw new RadarUserError("Cole o seu link de afiliado.");
  const price = num(body?.price, 0, 100000) ?? 0;
  const commissionPercent = num(body?.commissionPercent, 0, 100) ?? 0;
  const commissionValue = num(body?.commissionValue, 0, 100000) ?? 0;
  const temperature = num(body?.temperature, 0, 200);
  return {
    platform,
    name: name.slice(0, 140),
    description: String(body?.description ?? "").trim().slice(0, 2000),
    price: Math.round(price * 100) / 100,
    commissionRate: Math.round(commissionPercent * 100) / 10000,
    commissionValue: Math.round(commissionValue * 100) / 100,
    temperature: temperature == null ? null : Math.round(temperature),
    affiliateUrl,
    salesPageUrl: optionalUrl(body?.salesPageUrl, "Página de vendas"),
    imageUrl: optionalUrl(body?.imageUrl, "Imagem"),
    keywords: normalizeKeywordList(body?.keywords),
  };
}

function normalizeKeywordList(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw : String(raw ?? "").split(",");
  return [...new Set(list.map((k) => String(k ?? "").trim().slice(0, 40)).filter((k) => k.length >= 2))].slice(0, 8);
}

function wasVerified(userId: number, url: string): boolean {
  const at = verifiedPages.get(userId)?.get(url);
  return !!at && Date.now() - at < VERIFIED_TTL_MS;
}

router.get("/product-radar/status", requireAuth, async (req: any, res): Promise<void> => {
  try {
    const [creds, infoproducts] = await Promise.all([shopeeCredentials(req.userId), countInfoproducts(req.userId)]);
    res.json({
      shopee: !!creds,
      ai: !!process.env["OPENROUTER_API_KEY"] || !!process.env["GROQ_API_KEY"],
      infoproducts,
    });
  } catch (err) {
    handleError(res, err, "Product radar status failed");
  }
});

router.get("/product-radar/trending", requireAuth, async (_req: any, res): Promise<void> => {
  try {
    const { items, fetchedAt } = await getTrendingBR();
    res.json({ source: "Google Trends — Em alta no Brasil", fetchedAt, items: items.slice(0, 25) });
  } catch (err: any) {
    logger.warn({ err: err?.message }, "Product radar trending failed");
    res.status(502).json({ error: "Não foi possível ler o Google Trends agora. Tente de novo em alguns minutos." });
  }
});

router.post("/product-radar/search", requireAuth, async (req: any, res): Promise<void> => {
  try {
    const keywords = normalizeKeywords(req.body?.keywords);
    const includeInfoproducts = req.body?.includeInfoproducts !== false;
    if (keywords.length === 0 && !includeInfoproducts) throw new RadarUserError("Informe ao menos uma palavra-chave.");
    res.json(await searchRadar(req.userId, keywords, includeInfoproducts));
  } catch (err) {
    handleError(res, err, "Product radar search failed");
  }
});

router.post("/product-radar/ads", requireAuth, async (req: any, res): Promise<void> => {
  try {
    const candidateId = String(req.body?.candidateId || "");
    if (!/^(shopee|demo|info):[\w.-]{1,40}$/.test(candidateId)) throw new RadarUserError("Produto inválido.");

    const now = Date.now();
    const recent = (adsUsage.get(req.userId) || []).filter((t) => now - t < 60 * 60 * 1000);
    if (recent.length >= ADS_PER_HOUR) throw new RadarUserError(`Limite de ${ADS_PER_HOUR} gerações por hora atingido. Tente mais tarde.`, 429);

    const { candidate, audience } = await resolveCandidate(req.userId, candidateId);
    const { ads, provider } = await writeAds(candidate, audience);
    recent.push(now);
    adsUsage.set(req.userId, recent);

    const saved = await saveAds(req.userId, {
      candidateId,
      kind: candidate.kind,
      productName: candidate.name,
      price: candidate.price,
      affiliateUrl: candidate.affiliateUrl,
      provider,
      ads,
    });
    res.json(saved);
  } catch (err) {
    handleError(res, err, "Product radar ad generation failed");
  }
});

router.get("/product-radar/ads", requireAuth, async (req: any, res): Promise<void> => {
  try {
    res.json({ items: await listAds(req.userId) });
  } catch (err) {
    handleError(res, err, "Product radar ads history failed");
  }
});

router.delete("/product-radar/ads/:id", requireAuth, async (req: any, res): Promise<void> => {
  try {
    const removed = await deleteAds(req.userId, Number(req.params.id));
    if (!removed) throw new RadarUserError("Anúncio não encontrado.", 404);
    res.json({ ok: true });
  } catch (err) {
    handleError(res, err, "Product radar ads delete failed");
  }
});

router.get("/product-radar/infoproducts", requireAuth, async (req: any, res): Promise<void> => {
  try {
    res.json({ items: await listInfoproducts(req.userId) });
  } catch (err) {
    handleError(res, err, "Product radar infoproduct list failed");
  }
});

router.post("/product-radar/infoproducts/inspect", requireAuth, async (req: any, res): Promise<void> => {
  try {
    const info = await readSalesPage(String(req.body?.url || ""));
    const userPages = verifiedPages.get(req.userId) || new Map<string, number>();
    const requested = parsePublicUrl(String(req.body?.url || "")).toString();
    userPages.set(requested, Date.now());
    userPages.set(info.finalUrl, Date.now());
    verifiedPages.set(req.userId, userPages);
    res.json(info);
  } catch (err) {
    handleError(res, err, "Product radar sales page read failed");
  }
});

router.post("/product-radar/infoproducts", requireAuth, async (req: any, res): Promise<void> => {
  try {
    if ((await countInfoproducts(req.userId)) >= 200) throw new RadarUserError("Limite de 200 infoprodutos cadastrados.");
    const input = parseInfoproduct(req.body);
    const checkedAt = input.salesPageUrl && wasVerified(req.userId, input.salesPageUrl) ? new Date().toISOString() : null;
    res.status(201).json(await saveInfoproduct(req.userId, null, input, checkedAt));
  } catch (err) {
    handleError(res, err, "Product radar infoproduct create failed");
  }
});

router.put("/product-radar/infoproducts/:id", requireAuth, async (req: any, res): Promise<void> => {
  try {
    const id = Number(req.params.id);
    const current = Number.isInteger(id) ? await getInfoproduct(req.userId, id) : null;
    if (!current) throw new RadarUserError("Infoproduto não encontrado.", 404);
    const input = parseInfoproduct(req.body);
    let checkedAt: string | null = null;
    if (input.salesPageUrl && wasVerified(req.userId, input.salesPageUrl)) checkedAt = new Date().toISOString();
    else if (input.salesPageUrl && input.salesPageUrl === current.salesPageUrl) checkedAt = current.pageCheckedAt;
    res.json(await saveInfoproduct(req.userId, id, input, checkedAt));
  } catch (err) {
    handleError(res, err, "Product radar infoproduct update failed");
  }
});

router.delete("/product-radar/infoproducts/:id", requireAuth, async (req: any, res): Promise<void> => {
  try {
    const removed = await deleteInfoproduct(req.userId, Number(req.params.id));
    if (!removed) throw new RadarUserError("Infoproduto não encontrado.", 404);
    res.json({ ok: true });
  } catch (err) {
    handleError(res, err, "Product radar infoproduct delete failed");
  }
});

export default router;
