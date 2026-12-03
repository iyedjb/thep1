import { logger } from "../logger";
import { getSettings } from "../offer-agent/store";
import { fetchShopeeOffers, resolveShopeeAffiliateLink } from "../offer-agent/shopee";
import { OfferAgentUserError, type OfferProduct } from "../offer-agent/types";
import { radarDemoProducts } from "./demo";
import { scoreInfoproduct, scoreShopeeProduct, type SearchContext } from "./scoring";
import { keywordSignals } from "./signals";
import { getInfoproduct, listInfoproducts } from "./store";
import { RadarUserError, type KeywordInterest, type RadarCandidate } from "./types";

const MAX_SHOPEE_RESULTS = 30;
const CACHE_TTL_MS = 2 * 60 * 60 * 1000;

type CachedSearch = { at: number; keywords: string[]; candidates: Map<string, RadarCandidate>; products: Map<string, OfferProduct> };

// Last search per user, so "Gerar anúncios" uses the exact price/link the server fetched instead of
// trusting values sent back by the browser. Lost on restart: the UI then asks for a new search.
const lastSearch = new Map<number, CachedSearch>();

export type SearchResult = {
  source: "shopee" | "demo" | "shopee_error";
  keywords: string[];
  demoMatched: boolean;
  interests: KeywordInterest[];
  trendingError: string | null;
  warnings: string[];
  candidates: RadarCandidate[];
  searchedAt: string;
};

export async function shopeeCredentials(userId: number): Promise<{ appId: string; secret: string } | null> {
  const s = await getSettings(userId);
  return s.shopeeAppId && s.shopeeSecret ? { appId: s.shopeeAppId, secret: s.shopeeSecret } : null;
}

export function normalizeKeywords(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw : String(raw ?? "").split(",");
  const seen = new Set<string>();
  const keywords: string[] = [];
  for (const item of list) {
    const keyword = String(item ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
    if (keyword.length < 2 || seen.has(keyword.toLowerCase())) continue;
    seen.add(keyword.toLowerCase());
    keywords.push(keyword);
  }
  return keywords.slice(0, 3);
}

export async function searchRadar(userId: number, keywords: string[], includeInfoproducts: boolean): Promise<SearchResult> {
  const warnings: string[] = [];
  const [signals, creds, infoproducts] = await Promise.all([
    keywordSignals(keywords),
    shopeeCredentials(userId),
    includeInfoproducts ? listInfoproducts(userId) : Promise.resolve([]),
  ]);
  const ctx: SearchContext = { keywords, interests: signals.interests, trending: signals.trending };

  let source: SearchResult["source"] = "demo";
  let demoMatched = true;
  let products: OfferProduct[] = [];
  if (creds) {
    source = "shopee";
    try {
      products = await fetchShopeeOffers(creds.appId, creds.secret, keywords);
    } catch (err: any) {
      source = "shopee_error";
      warnings.push(err instanceof OfferAgentUserError ? err.message : "Não foi possível consultar a Shopee agora.");
      if (!(err instanceof OfferAgentUserError)) logger.error({ err: err?.message }, "Product radar: Shopee search failed");
    }
  } else {
    const demo = radarDemoProducts(keywords);
    products = demo.products;
    demoMatched = demo.matched;
  }

  const physical = products
    .map((p) => scoreShopeeProduct(p, ctx))
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_SHOPEE_RESULTS);
  const digital = infoproducts.map((p) => scoreInfoproduct(p, ctx));
  const candidates = [...physical, ...digital].sort((a, b) => b.score - a.score);

  const byId = new Map(products.map((p) => [`${p.marketplace === "shopee" ? "shopee" : "demo"}:${p.itemId}`, p]));
  lastSearch.set(userId, {
    at: Date.now(),
    keywords,
    candidates: new Map(candidates.map((c) => [c.id, c])),
    products: byId,
  });

  return {
    source,
    keywords,
    demoMatched,
    interests: signals.interests,
    trendingError: signals.trendingError,
    warnings,
    candidates,
    searchedAt: new Date().toISOString(),
  };
}

/** Resolves a candidate for ad generation from server-side data (last search or the database). */
export async function resolveCandidate(userId: number, candidateId: string): Promise<{ candidate: RadarCandidate; audience: string[] }> {
  const cached = lastSearch.get(userId);
  const fresh = cached && Date.now() - cached.at < CACHE_TTL_MS ? cached : null;
  const audience = fresh?.keywords || [];

  if (candidateId.startsWith("info:")) {
    const id = Number(candidateId.slice(5));
    const info = Number.isInteger(id) ? await getInfoproduct(userId, id) : null;
    if (!info) throw new RadarUserError("Infoproduto não encontrado.", 404);
    const ctx: SearchContext = { keywords: audience, interests: [], trending: [] };
    const scored = fresh?.candidates.get(candidateId);
    // Always rebuild from the database so edits made after the search are used.
    const candidate = scoreInfoproduct(info, ctx);
    return { candidate: scored ? { ...candidate, score: scored.score, breakdown: scored.breakdown } : candidate, audience };
  }

  const candidate = fresh?.candidates.get(candidateId);
  if (!candidate) throw new RadarUserError("Essa busca expirou. Busque de novo e gere os anúncios em seguida.", 409);

  if (candidate.kind === "shopee" && !candidate.affiliateUrl) {
    const creds = await shopeeCredentials(userId);
    const product = fresh?.products.get(candidateId);
    if (creds && product) {
      try {
        candidate.affiliateUrl = await resolveShopeeAffiliateLink(creds.appId, creds.secret, product);
      } catch (err: any) {
        throw new RadarUserError(err instanceof OfferAgentUserError ? err.message : "Não foi possível gerar o link de afiliado da Shopee.", 502);
      }
    }
  }
  return { candidate, audience };
}
