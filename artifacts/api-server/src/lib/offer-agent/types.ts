export type OfferProduct = {
  marketplace: "shopee" | "demo";
  itemId: string;
  name: string;
  imageUrl: string;
  /** Current price in BRL. */
  price: number;
  /** Estimated pre-discount price, when the marketplace exposes a discount rate. */
  originalPrice: number | null;
  /** Discount percentage, 0-100. */
  discount: number;
  /** Units sold (Shopee: last 30 days). */
  sales: number;
  /** Buyer rating, 0-5 (0 = unknown). */
  rating: number;
  /** Affiliate commission as a fraction, e.g. 0.08 = 8%. */
  commissionRate: number;
  shopName: string;
  productUrl: string;
  /** Tracked affiliate link; empty until resolved. */
  affiliateUrl: string;
};

export type OfferAgentSettings = {
  userId: number;
  enabled: boolean;
  intervalHours: number;
  minDiscount: number;
  minSales: number;
  minRating: number;
  maxPostsPerRun: number;
  keywords: string[];
  shopeeAppId: string;
  shopeeSecret: string;
  telegramBotToken: string;
  telegramChatId: string;
  /** Public "link na bio" page at /ofertas/{vitrineSlug} listing recently published offers. */
  vitrineEnabled: boolean;
  vitrineSlug: string;
  vitrineTitle: string;
  /** Render a vertical video for every offer published by a real run. */
  videoAuto: boolean;
  /** Call to action drawn at the bottom of the video, e.g. "Link na bio". */
  videoCta: string;
  lastRunAt: string | null;
};

export type PreparedOffer = OfferProduct & {
  score: number;
  /** Final Telegram caption (HTML parse mode). */
  caption: string;
};

/** Error whose message is safe and meant to be shown to the user as-is. */
export class OfferAgentUserError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}
