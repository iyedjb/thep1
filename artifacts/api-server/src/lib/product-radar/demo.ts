import type { OfferProduct } from "../offer-agent/types";
import { tokens } from "./signals";

// Sample catalog shown only while the user has no Shopee Open API credentials, so the radar can be
// tried end to end. Every name starts with "[Exemplo]" and the UI flags the whole result as sample data.
const SAMPLES: Array<[string, string, number, number, number, number, number, string]> = [
  // itemId, name, price, discount, sales, rating, commissionRate, shop
  ["r-1", "[Exemplo] Fone de Ouvido Bluetooth 5.3 com Cancelamento de Ruído", 89.9, 42, 3800, 4.8, 0.08, "Loja Exemplo Áudio"],
  ["r-2", "[Exemplo] Air Fryer 4L Digital 1500W", 279.9, 35, 1250, 4.7, 0.06, "Casa Exemplo"],
  ["r-3", "[Exemplo] Smartwatch Esportivo com Monitor de Passos", 129.0, 55, 2100, 4.6, 0.1, "Tech Exemplo"],
  ["r-4", "[Exemplo] Kit 3 Organizadores de Gaveta", 39.9, 18, 640, 4.9, 0.12, "Organiza Exemplo"],
  ["r-5", "[Exemplo] Garrafa Térmica Inox 1L", 59.9, 30, 90, 4.4, 0.07, "Utilidades Exemplo"],
  ["r-6", "[Exemplo] Luminária LED de Mesa Recarregável", 49.9, 25, 980, 4.7, 0.09, "Luz Exemplo"],
  ["r-7", "[Exemplo] Mini Projetor Portátil Full HD", 349.0, 38, 520, 4.3, 0.07, "Tech Exemplo"],
  ["r-8", "[Exemplo] Kit Pincéis de Maquiagem 12 Peças", 34.9, 50, 5400, 4.8, 0.13, "Beleza Exemplo"],
  ["r-9", "[Exemplo] Tapete de Yoga Antiderrapante 6mm", 69.9, 20, 1700, 4.7, 0.1, "Fit Exemplo"],
  ["r-10", "[Exemplo] Mochila Notebook Impermeável com USB", 119.9, 45, 2600, 4.6, 0.09, "Bolsas Exemplo"],
  ["r-11", "[Exemplo] Pisca-Pisca LED 10m Decoração de Natal", 29.9, 40, 8900, 4.5, 0.11, "Decora Exemplo"],
  ["r-12", "[Exemplo] Caixa de Som Bluetooth à Prova d'Água", 99.9, 33, 3100, 4.6, 0.08, "Loja Exemplo Áudio"],
  ["r-13", "[Exemplo] Jogo de Panelas Antiaderente 5 Peças", 189.9, 28, 760, 4.5, 0.06, "Casa Exemplo"],
  ["r-14", "[Exemplo] Comedouro Automático para Pets", 159.9, 22, 310, 4.4, 0.1, "Pet Exemplo"],
];

function toProduct([itemId, name, price, discount, sales, rating, commissionRate, shopName]: (typeof SAMPLES)[number]): OfferProduct {
  return {
    marketplace: "demo",
    itemId,
    name,
    imageUrl: "",
    price,
    originalPrice: Math.round((price / (1 - discount / 100)) * 100) / 100,
    discount,
    sales,
    rating,
    commissionRate,
    shopName,
    productUrl: "",
    affiliateUrl: "https://shopee.com.br/",
  };
}

/** Samples that match the keywords; all samples when nothing matches (flagged by `matched: false`). */
export function radarDemoProducts(keywords: string[]): { products: OfferProduct[]; matched: boolean } {
  const all = SAMPLES.map(toProduct);
  const wanted = keywords.flatMap(tokens);
  if (wanted.length === 0) return { products: all, matched: true };
  const matching = all.filter((p) => {
    const nameTokens = tokens(p.name);
    return wanted.some((w) => nameTokens.some((n) => n.startsWith(w) || w.startsWith(n)));
  });
  return matching.length > 0 ? { products: matching, matched: true } : { products: all, matched: false };
}
