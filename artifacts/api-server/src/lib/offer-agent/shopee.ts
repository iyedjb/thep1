import crypto from "crypto";
import type { OfferProduct } from "./types";
import { OfferAgentUserError } from "./types";

// Shopee Affiliate Open API (Brazil). The endpoint and its auth requirement were confirmed live
// (an unsigned request returns "Invalid Authorization Header"), but the query shape and field
// names below follow the public documentation and have NOT been exercised with real
// credentials yet — the first run with a real AppID/Secret is the real test.
const SHOPEE_ENDPOINT = "https://open-api.affiliate.shopee.com.br/graphql";

async function shopeeGraphql(appId: string, secret: string, query: string): Promise<any> {
  const payload = JSON.stringify({ query });
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = crypto
    .createHash("sha256")
    .update(`${appId}${timestamp}${payload}${secret}`)
    .digest("hex");

  let response: Response;
  try {
    response = await fetch(SHOPEE_ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `SHA256 Credential=${appId}, Timestamp=${timestamp}, Signature=${signature}`,
      },
      body: payload,
      signal: AbortSignal.timeout(20_000),
    });
  } catch (err: any) {
    throw new OfferAgentUserError(`Não foi possível conectar à API da Shopee (${err?.name === "TimeoutError" ? "tempo esgotado" : "falha de rede"}).`, 502);
  }

  const data: any = await response.json().catch(() => null);
  if (!data) throw new OfferAgentUserError(`A API da Shopee respondeu de forma inesperada (HTTP ${response.status}).`, 502);
  if (Array.isArray(data.errors) && data.errors.length > 0) {
    const message = String(data.errors[0]?.message || "erro desconhecido");
    if (/authoriz|signature|credential|10020|10031|10032/i.test(message)) {
      throw new OfferAgentUserError(`A Shopee recusou as credenciais: ${message}. Confira o AppID e o Secret.`, 400);
    }
    throw new OfferAgentUserError(`Erro da API da Shopee: ${message}`, 502);
  }
  return data.data;
}

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function mapNode(node: any): OfferProduct | null {
  const itemId = String(node?.itemId ?? "").trim();
  const name = String(node?.productName ?? "").trim();
  const price = num(node?.priceMin) || num(node?.priceMax);
  if (!itemId || !name || price <= 0) return null;

  let discount = num(node?.priceDiscountRate);
  if (discount > 0 && discount <= 1) discount = discount * 100;
  discount = Math.max(0, Math.min(99, Math.round(discount)));

  let commissionRate = num(node?.commissionRate);
  if (commissionRate > 1) commissionRate = commissionRate / 100;

  return {
    marketplace: "shopee",
    itemId,
    name,
    imageUrl: String(node?.imageUrl || ""),
    price,
    originalPrice: discount > 0 ? Math.round((price / (1 - discount / 100)) * 100) / 100 : null,
    discount,
    sales: Math.max(0, Math.round(num(node?.sales))),
    rating: Math.max(0, Math.min(5, num(node?.ratingStar))),
    commissionRate: Math.max(0, commissionRate),
    shopName: String(node?.shopName || ""),
    productUrl: String(node?.productLink || ""),
    affiliateUrl: String(node?.offerLink || ""),
  };
}

/** Best sellers (sortType 2 = most sold), optionally narrowed by up to 3 keywords. */
export async function fetchShopeeOffers(appId: string, secret: string, keywords: string[]): Promise<OfferProduct[]> {
  const searches = keywords.length > 0 ? keywords.slice(0, 3) : [""];
  const byId = new Map<string, OfferProduct>();

  for (const keyword of searches) {
    const keywordArg = keyword ? `, keyword: ${JSON.stringify(keyword)}` : "";
    const data = await shopeeGraphql(appId, secret, `{
      productOfferV2(sortType: 2, page: 1, limit: 50${keywordArg}) {
        nodes { itemId productName imageUrl priceMin priceMax priceDiscountRate sales ratingStar commissionRate shopName productLink offerLink }
      }
    }`);
    for (const node of data?.productOfferV2?.nodes || []) {
      const product = mapNode(node);
      if (product && !byId.has(product.itemId)) byId.set(product.itemId, product);
    }
  }
  return [...byId.values()];
}

/** offerLink already carries the affiliate tag; generateShortLink is the fallback when it's missing. */
export async function resolveShopeeAffiliateLink(appId: string, secret: string, product: OfferProduct): Promise<string> {
  if (product.affiliateUrl) return product.affiliateUrl;
  if (!product.productUrl) throw new OfferAgentUserError(`O produto "${product.name}" veio sem link.`, 502);
  const data = await shopeeGraphql(appId, secret, `mutation {
    generateShortLink(input: { originUrl: ${JSON.stringify(product.productUrl)}, subIds: ["clicqlab"] }) { shortLink }
  }`);
  const link = String(data?.generateShortLink?.shortLink || "");
  if (!link) throw new OfferAgentUserError("A Shopee não retornou o link de afiliado.", 502);
  return link;
}
