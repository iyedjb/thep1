/** Where a radar candidate came from. "demo" = sample catalog shown while Shopee isn't configured. */
export type CandidateKind = "shopee" | "demo" | "infoproduct";

export type ScorePart = {
  key: "demand" | "intent" | "trust" | "offer" | "earnings";
  label: string;
  points: number;
  max: number;
  reason: string;
};

export type RadarCandidate = {
  /** Stable id inside one search: "shopee:<itemId>", "demo:<itemId>" or "info:<rowId>". */
  id: string;
  kind: CandidateKind;
  name: string;
  description: string;
  imageUrl: string;
  /** Current price in BRL (always from the marketplace or from what the user registered). */
  price: number;
  originalPrice: number | null;
  discount: number;
  /** Units sold in the last 30 days (Shopee). 0 = unknown. */
  sales: number;
  rating: number;
  /** Commission as a fraction (0.08 = 8%). */
  commissionRate: number;
  /** Estimated commission per sale in BRL. */
  commissionValue: number;
  /** Shop name (Shopee) or platform name (Hotmart/Kiwify/...). */
  seller: string;
  productUrl: string;
  affiliateUrl: string;
  score: number;
  breakdown: ScorePart[];
  alerts: string[];
};

export type TrendingTerm = {
  term: string;
  /** Approximate traffic as published by Google ("2000+"). */
  traffic: string;
  trafficValue: number;
  newsTitle: string;
  publishedAt: string | null;
};

/** Per-keyword search-interest estimate. Only "gemini" carries data; it is an AI estimate, not official. */
export type KeywordInterest = {
  keyword: string;
  source: "gemini" | "unavailable";
  momentum: number | null;
  trendingToday: TrendingTerm | null;
};

export type Infoproduct = {
  id: number;
  platform: "hotmart" | "kiwify" | "eduzz" | "monetizze" | "outro";
  name: string;
  description: string;
  price: number;
  commissionRate: number;
  commissionValue: number;
  /** Hotmart "temperatura" (0-100) typed by the user, when known. */
  temperature: number | null;
  affiliateUrl: string;
  salesPageUrl: string;
  imageUrl: string;
  keywords: string[];
  pageCheckedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type AdVariation = {
  angle: string;
  headline: string;
  primaryText: string;
  description: string;
};

export type GeneratedAds = {
  paid: {
    variations: AdVariation[];
    videoScript: { hook: string; demo: string; cta: string };
  };
  organic: {
    reelsCaption: string;
    groupMessage: string;
  };
};

export type AdsResult = {
  id: number | null;
  candidateId: string;
  kind: CandidateKind;
  productName: string;
  price: number;
  affiliateUrl: string;
  provider: string;
  ads: GeneratedAds;
  createdAt: string;
};

/** Error whose message is safe to show to the user as-is. */
export class RadarUserError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}
