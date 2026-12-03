import type { OfferProduct } from "../offer-agent/types";
import { findTrendingMatch, normalize, tokens } from "./signals";
import type { Infoproduct, KeywordInterest, RadarCandidate, ScorePart, TrendingTerm } from "./types";

// The score is deterministic and explainable on purpose: every point comes from a real number
// (Shopee data, what the user registered, or the Google Trends feed) and each part says why.

const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const integer = new Intl.NumberFormat("pt-BR");

export type SearchContext = {
  keywords: string[];
  interests: KeywordInterest[];
  trending: TrendingTerm[];
};

/** Linear interpolation over [threshold, points] steps, clamped to the last step. */
function scale(value: number, steps: Array<[number, number]>): number {
  if (value <= steps[0][0]) return steps[0][1];
  for (let i = 1; i < steps.length; i++) {
    const [x1, y1] = steps[i];
    const [x0, y0] = steps[i - 1];
    if (value <= x1) return y0 + ((value - x0) / (x1 - x0)) * (y1 - y0);
  }
  return steps[steps.length - 1][1];
}

const round = (n: number) => Math.round(n);

// Niches where ads platforms (and Brazilian consumer law) are strict about claims.
// Matched against accent-free lowercase text.
const SENSITIVE_RE = /emagrec|\bdietas?\b|\bgordura|\bperder peso|\bperda de peso|diabet|pressao alta|hipertens|ansiedade|depressao|\bcuras?\b|\bcurar\b|remedio|suplemento|colageno|calvicie|queda de cabelo|disfuncao|erecao|libido|\bdetox\b|glicemia|renda extra|ganhar dinheiro|\bapostas?\b|\bbets?\b|cripto|\btrader?\b|day ?trade/;

function sensitiveAlerts(text: string): string[] {
  if (!SENSITIVE_RE.test(normalize(text))) return [];
  return ["Nicho sensível (saúde, corpo ou dinheiro): os anúncios evitam promessas de resultado, mas revise antes de publicar — Meta e TikTok reprovam esse tipo de claim."];
}

function intentPart(name: string, ctx: SearchContext): ScorePart {
  const nameTokens = new Set(tokens(name));
  const reasons: string[] = [];
  let points = 0;

  // Relevance to what the user searched (0-8).
  let bestRelevance = 0;
  let bestKeyword = "";
  for (const keyword of ctx.keywords) {
    const kw = tokens(keyword);
    if (kw.length === 0) continue;
    const hits = kw.filter((t) => nameTokens.has(t) || [...nameTokens].some((n) => n.startsWith(t) || t.startsWith(n))).length;
    const ratio = hits / kw.length;
    if (ratio > bestRelevance) {
      bestRelevance = ratio;
      bestKeyword = keyword;
    }
  }
  if (ctx.keywords.length > 0) {
    const relevance = round(bestRelevance * 8);
    points += relevance;
    if (relevance >= 6) reasons.push(`casa com a busca "${bestKeyword}"`);
    else if (relevance > 0) reasons.push(`casa em parte com "${bestKeyword}"`);
    else reasons.push("pouca relação com as palavras buscadas");
  } else {
    points += 4;
  }

  // Official Google Trends feed (0-8): the product or a searched keyword is trending today in Brazil.
  const productTrend = findTrendingMatch(name, ctx.trending);
  const keywordTrend = ctx.interests.find((i) => i.trendingToday && bestRelevance > 0 && i.keyword === bestKeyword)?.trendingToday || null;
  const trend = productTrend || keywordTrend;
  if (trend) {
    points += 8;
    reasons.push(`"${trend.term}" está em alta hoje no Google Trends Brasil${trend.traffic ? ` (${trend.traffic} buscas)` : ""}`);
  }

  // AI estimate of the 90-day search curve (0-4) — only when the estimate is available.
  const interest = ctx.interests.find((i) => i.keyword === bestKeyword && i.momentum != null);
  if (interest && interest.momentum != null) {
    const pct = round((interest.momentum - 1) * 100);
    const momentumPoints = round(scale(interest.momentum, [[0.8, 0], [1, 1], [1.2, 3], [1.5, 4]]));
    points += momentumPoints;
    reasons.push(`interesse estimado ${pct >= 0 ? "subindo" : "caindo"} ${Math.abs(pct)}% em 90 dias (estimativa por IA, não é dado oficial)`);
  }

  if (!trend && ctx.trending.length > 0) reasons.push("sem pico no Google Trends hoje");
  const text = reasons.join("; ");
  return { key: "intent", label: "Intenção de busca", points: Math.min(20, points), max: 20, reason: text.charAt(0).toUpperCase() + text.slice(1) + "." };
}

function earningsPart(commissionValue: number, commissionRate: number, label: string): ScorePart {
  const points = round(scale(commissionValue, [[0, 0], [1, 4], [5, 10], [10, 14], [30, 18], [60, 20]]));
  const rate = commissionRate > 0 ? ` (${(commissionRate * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%)` : "";
  return {
    key: "earnings",
    label,
    points,
    max: 20,
    reason: commissionValue > 0 ? `Cerca de ${brl.format(commissionValue)} por venda${rate}.` : "Comissão não informada.",
  };
}

function total(parts: ScorePart[]): number {
  return Math.max(0, Math.min(100, parts.reduce((sum, p) => sum + p.points, 0)));
}

export function scoreShopeeProduct(product: OfferProduct, ctx: SearchContext): RadarCandidate {
  const parts: ScorePart[] = [];

  const sales = product.sales;
  parts.push({
    key: "demand",
    label: "Demanda comprovada",
    points: round(scale(sales, [[0, 0], [10, 5], [100, 12], [1000, 22], [10000, 30]])),
    max: 30,
    reason: sales > 0 ? `${integer.format(sales)} vendidos nos últimos 30 dias na Shopee.` : "Sem vendas registradas no último mês.",
  });

  parts.push(intentPart(product.name, ctx));

  const rating = product.rating;
  parts.push({
    key: "trust",
    label: "Confiança",
    points: rating > 0 ? round(scale(rating, [[3.5, 0], [4, 3], [4.5, 9], [4.8, 15]])) : 5,
    max: 15,
    reason: rating > 0 ? `Nota ${rating.toFixed(1).replace(".", ",")} de 5 dos compradores.` : "Ainda sem nota dos compradores.",
  });

  parts.push({
    key: "offer",
    label: "Oferta",
    points: round(scale(product.discount, [[0, 2], [20, 7], [40, 12], [60, 15]])),
    max: 15,
    reason: product.discount > 0 ? `${product.discount}% de desconto, por ${brl.format(product.price)}.` : `Sem desconto anunciado; ${brl.format(product.price)}.`,
  });

  const commissionValue = Math.round(product.price * product.commissionRate * 100) / 100;
  parts.push(earningsPart(commissionValue, product.commissionRate, "Ganho por venda"));

  const kind = product.marketplace === "shopee" ? "shopee" : "demo";
  return {
    id: `${kind}:${product.itemId}`,
    kind,
    name: product.name,
    description: "",
    imageUrl: product.imageUrl,
    price: product.price,
    originalPrice: product.originalPrice,
    discount: product.discount,
    sales: product.sales,
    rating: product.rating,
    commissionRate: product.commissionRate,
    commissionValue,
    seller: product.shopName,
    productUrl: product.productUrl,
    affiliateUrl: product.affiliateUrl,
    score: total(parts),
    breakdown: parts,
    alerts: sensitiveAlerts(product.name),
  };
}

const PLATFORM_LABEL: Record<Infoproduct["platform"], string> = {
  hotmart: "Hotmart",
  kiwify: "Kiwify",
  eduzz: "Eduzz",
  monetizze: "Monetizze",
  outro: "Infoproduto",
};

export function platformLabel(platform: Infoproduct["platform"]): string {
  return PLATFORM_LABEL[platform] || "Infoproduto";
}

export function infoproductCommission(p: Pick<Infoproduct, "price" | "commissionRate" | "commissionValue">): number {
  if (p.commissionValue > 0) return p.commissionValue;
  return Math.round(p.price * p.commissionRate * 100) / 100;
}

export function scoreInfoproduct(p: Infoproduct, ctx: SearchContext): RadarCandidate {
  const parts: ScorePart[] = [];
  const alerts: string[] = [];

  if (p.temperature != null) {
    parts.push({
      key: "demand",
      label: "Demanda comprovada",
      points: round(scale(p.temperature, [[0, 0], [30, 8], [60, 18], [90, 28], [100, 30]])),
      max: 30,
      reason: `Temperatura ${p.temperature}° informada por você (${platformLabel(p.platform)}).`,
    });
  } else {
    parts.push({
      key: "demand",
      label: "Demanda comprovada",
      points: 10,
      max: 30,
      reason: "Sem dado de vendas: a plataforma não tem API pública para isso. Informe a temperatura do produto, se souber.",
    });
  }

  parts.push(intentPart(`${p.name} ${p.keywords.join(" ")}`, ctx));

  let trust = 0;
  const trustReasons: string[] = [];
  if (p.pageCheckedAt) {
    trust += 8;
    trustReasons.push("página de vendas verificada");
  } else if (p.salesPageUrl) {
    trust += 4;
    trustReasons.push("página de vendas cadastrada, ainda não verificada");
  } else {
    trustReasons.push("sem página de vendas cadastrada");
  }
  if (p.description.trim().length >= 60) {
    trust += 4;
    trustReasons.push("descrição completa");
  } else {
    trustReasons.push("descrição curta (a IA terá pouco material)");
  }
  if (p.platform !== "outro") trust += 3;
  const trustText = trustReasons.join("; ");
  parts.push({ key: "trust", label: "Página e cadastro", points: trust, max: 15, reason: trustText.charAt(0).toUpperCase() + trustText.slice(1) + "." });

  const price = p.price;
  const offerPoints = price <= 0 ? 0 : price < 27 ? 8 : price <= 197 ? 15 : price <= 497 ? 10 : 6;
  parts.push({
    key: "offer",
    label: "Oferta",
    points: offerPoints,
    max: 15,
    reason: price <= 0
      ? "Preço não informado."
      : price <= 197 && price >= 27
        ? `${brl.format(price)}: faixa que costuma converter bem em tráfego frio.`
        : price > 197
          ? `${brl.format(price)}: ticket alto, tende a pedir aquecimento (conteúdo, remarketing).`
          : `${brl.format(price)}: ticket baixo, comissão menor por venda.`,
  });

  const commissionValue = infoproductCommission(p);
  parts.push(earningsPart(commissionValue, p.commissionValue > 0 ? 0 : p.commissionRate, "Ganho por venda"));

  if (!p.affiliateUrl) alerts.push("Cadastre o seu link de afiliado antes de anunciar.");
  alerts.push(...sensitiveAlerts(`${p.name} ${p.description} ${p.keywords.join(" ")}`));

  return {
    id: `info:${p.id}`,
    kind: "infoproduct",
    name: p.name,
    description: p.description,
    imageUrl: p.imageUrl,
    price: p.price,
    originalPrice: null,
    discount: 0,
    sales: 0,
    rating: 0,
    commissionRate: p.commissionRate,
    commissionValue,
    seller: platformLabel(p.platform),
    productUrl: p.salesPageUrl,
    affiliateUrl: p.affiliateUrl,
    score: total(parts),
    breakdown: parts,
    alerts,
  };
}
