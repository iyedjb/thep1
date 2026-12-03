import { logger } from "../logger";
import { getGoogleTrendsDataWithSource } from "../trends-service";
import type { KeywordInterest, TrendingTerm } from "./types";

// Official public feed published by Google Trends ("Em alta" no Brasil). Read-only RSS, no scraping.
const TRENDS_RSS_URL = "https://trends.google.com/trending/rss?geo=BR";
const TRENDING_TTL_MS = 30 * 60 * 1000;

let trendingCache: { at: number; items: TrendingTerm[] } | null = null;

const STOPWORDS = new Set([
  "para", "com", "sem", "por", "das", "dos", "uma", "uns", "umas", "que", "como", "mais", "menos", "kit",
  "novo", "nova", "the", "and", "brasil", "hoje", "agora", "melhor", "exemplo", "unidade", "unidades",
]);

export function normalize(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/** Significant words (≥3 letters, no stopwords) used to compare products, keywords and trends. */
export function tokens(text: string): string[] {
  return normalize(text)
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3 && !STOPWORDS.has(t));
}

function decodeXml(value: string): string {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .trim();
}

function tag(block: string, name: string): string {
  const match = block.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`));
  return match ? decodeXml(match[1]) : "";
}

function parseTraffic(value: string): number {
  const n = Number(value.replace(/[^\d]/g, ""));
  return Number.isFinite(n) ? n : 0;
}

/** Today's trending searches in Brazil (cached for 30 minutes). Throws if the feed is unreachable. */
export async function getTrendingBR(): Promise<{ items: TrendingTerm[]; fetchedAt: string }> {
  if (trendingCache && Date.now() - trendingCache.at < TRENDING_TTL_MS) {
    return { items: trendingCache.items, fetchedAt: new Date(trendingCache.at).toISOString() };
  }
  const response = await fetch(TRENDS_RSS_URL, {
    headers: { Accept: "application/rss+xml, application/xml" },
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) throw new Error(`Google Trends RSS HTTP ${response.status}`);
  const xml = await response.text();
  const items: TrendingTerm[] = [];
  for (const block of xml.match(/<item>[\s\S]*?<\/item>/g) || []) {
    const term = tag(block, "title");
    if (!term) continue;
    const traffic = tag(block, "ht:approx_traffic");
    const pubDate = tag(block, "pubDate");
    const parsedDate = pubDate ? new Date(pubDate) : null;
    items.push({
      term,
      traffic,
      trafficValue: parseTraffic(traffic),
      newsTitle: tag(block, "ht:news_item_title"),
      publishedAt: parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate.toISOString() : null,
    });
  }
  items.sort((a, b) => b.trafficValue - a.trafficValue);
  trendingCache = { at: Date.now(), items };
  return { items, fetchedAt: new Date(trendingCache.at).toISOString() };
}

/** The trending term that matches a keyword or product name, if any. */
export function findTrendingMatch(text: string, trending: TrendingTerm[]): TrendingTerm | null {
  const wanted = new Set(tokens(text));
  if (wanted.size === 0) return null;
  const normalizedText = normalize(text);
  for (const item of trending) {
    const termNorm = normalize(item.term);
    if (termNorm.length >= 4 && (normalizedText.includes(termNorm) || termNorm.includes(normalizedText))) return item;
    const termTokens = tokens(item.term);
    if (termTokens.length === 0) continue;
    const shared = termTokens.filter((t) => wanted.has(t) && t.length >= 4);
    // Every significant word of a short trend, or at least two words of a longer one.
    if (shared.length > 0 && (shared.length === termTokens.length || shared.length >= 2)) return item;
  }
  return null;
}

async function estimateMomentum(keyword: string): Promise<number | null> {
  try {
    const { data, source } = await getGoogleTrendsDataWithSource(keyword, "BR", "90d");
    // The local fallback is randomized filler: never use it to rank products.
    if (source !== "gemini") return null;
    const values = data.interestOverTime.map((p) => Number(p.value)).filter((v) => Number.isFinite(v));
    if (values.length < 6) return null;
    const avg = (list: number[]) => list.reduce((s, v) => s + v, 0) / list.length;
    const first = avg(values.slice(0, 3));
    const last = avg(values.slice(-3));
    if (first <= 0) return null;
    return Math.round((last / first) * 100) / 100;
  } catch (err: any) {
    logger.warn({ err: err?.message }, "Product radar: trend estimate failed");
    return null;
  }
}

/** Intent signals for each searched keyword. The RSS match is official data; momentum is an AI estimate. */
export async function keywordSignals(keywords: string[]): Promise<{ interests: KeywordInterest[]; trending: TrendingTerm[]; trendingError: string | null }> {
  let trending: TrendingTerm[] = [];
  let trendingError: string | null = null;
  try {
    trending = (await getTrendingBR()).items;
  } catch (err: any) {
    trendingError = "Não foi possível ler o Google Trends agora.";
    logger.warn({ err: err?.message }, "Product radar: Google Trends RSS failed");
  }
  const interests = await Promise.all(
    keywords.map(async (keyword): Promise<KeywordInterest> => {
      const momentum = await estimateMomentum(keyword);
      return {
        keyword,
        source: momentum == null ? "unavailable" : "gemini",
        momentum,
        trendingToday: findTrendingMatch(keyword, trending),
      };
    }),
  );
  return { interests, trending, trendingError };
}
