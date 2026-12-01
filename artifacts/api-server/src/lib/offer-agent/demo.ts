import type { OfferProduct } from "./types";

// Sample catalog used only by the preview when the user has no Shopee credentials yet, so the
// whole pipeline (filters → ranking → AI copy) can be tried out. Never posted anywhere.
const SAMPLES: Array<Omit<OfferProduct, "marketplace" | "imageUrl" | "productUrl" | "affiliateUrl" | "originalPrice">> = [
  { itemId: "demo-1", name: "[Exemplo] Fone de Ouvido Bluetooth 5.3 com Cancelamento de Ruído", price: 89.9, discount: 42, sales: 3800, rating: 4.8, commissionRate: 0.08, shopName: "Loja Exemplo Áudio" },
  { itemId: "demo-2", name: "[Exemplo] Air Fryer 4L Digital 1500W", price: 279.9, discount: 35, sales: 1250, rating: 4.7, commissionRate: 0.06, shopName: "Casa Exemplo" },
  { itemId: "demo-3", name: "[Exemplo] Smartwatch com Monitor de Frequência Cardíaca", price: 129.0, discount: 55, sales: 2100, rating: 4.6, commissionRate: 0.1, shopName: "Tech Exemplo" },
  { itemId: "demo-4", name: "[Exemplo] Kit 3 Organizadores de Gaveta", price: 39.9, discount: 18, sales: 640, rating: 4.9, commissionRate: 0.12, shopName: "Organiza Exemplo" },
  { itemId: "demo-5", name: "[Exemplo] Garrafa Térmica Inox 1L", price: 59.9, discount: 30, sales: 90, rating: 4.4, commissionRate: 0.07, shopName: "Utilidades Exemplo" },
  { itemId: "demo-6", name: "[Exemplo] Luminária LED de Mesa Recarregável", price: 49.9, discount: 25, sales: 980, rating: 4.7, commissionRate: 0.09, shopName: "Luz Exemplo" },
];

export function demoProducts(): OfferProduct[] {
  return SAMPLES.map((sample) => ({
    ...sample,
    marketplace: "demo",
    imageUrl: "",
    productUrl: "",
    affiliateUrl: "https://shopee.com.br/",
    originalPrice: Math.round((sample.price / (1 - sample.discount / 100)) * 100) / 100,
  }));
}
