import { logger } from "../logger";
import { getGroqChatCompletion } from "../groq";
import type { OfferProduct } from "./types";

type Hook = { headline: string; body: string };

const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const integer = new Intl.NumberFormat("pt-BR");

export function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// The AI only writes the hook. Every fact (price, discount, rating, sales, link) is filled in
// from marketplace data here, so the model can never invent a price or a fake claim.
export function buildCaption(offer: OfferProduct, hook: Hook): string {
  const lines: string[] = [];
  lines.push(`🔥 <b>${escapeHtml(hook.headline)}</b>`);
  lines.push("");
  lines.push(escapeHtml(offer.name));
  if (hook.body) lines.push(`<i>${escapeHtml(hook.body)}</i>`);
  lines.push("");
  if (offer.originalPrice && offer.discount > 0) {
    lines.push(`💸 De <s>${brl.format(offer.originalPrice)}</s> por <b>${brl.format(offer.price)}</b> (${offer.discount}% OFF)`);
  } else {
    lines.push(`💸 Por <b>${brl.format(offer.price)}</b>`);
  }
  const proof: string[] = [];
  if (offer.rating > 0) proof.push(`⭐ ${offer.rating.toFixed(1).replace(".", ",")}`);
  if (offer.sales > 0) proof.push(`${integer.format(offer.sales)} vendidos`);
  if (proof.length) lines.push(proof.join(" · "));
  if (offer.shopName) lines.push(`🏪 ${escapeHtml(offer.shopName)}`);
  lines.push("");
  lines.push(`🛒 <a href="${escapeHtml(offer.affiliateUrl)}">Ver oferta</a>`);
  return lines.join("\n");
}

function templateHook(offer: OfferProduct): Hook {
  if (offer.discount >= 40) return { headline: `${offer.discount}% OFF — preço que vale a pena conferir`, body: "" };
  if (offer.sales >= 1000) return { headline: "Um dos mais vendidos do momento", body: "" };
  if (offer.rating >= 4.7) return { headline: "Muito bem avaliado por quem comprou", body: "" };
  return { headline: "Oferta selecionada para você", body: "" };
}

function buildPrompt(offers: OfferProduct[]): string {
  const items = offers.map((o) => ({
    itemId: o.itemId,
    nome: o.name,
    preco: o.price,
    desconto: o.discount,
    vendas_mes: o.sales,
    nota: o.rating,
  }));
  return `Você escreve chamadas curtas para um canal de ofertas no Telegram, em português do Brasil.
Para cada produto, crie:
- "headline": gancho de até 60 caracteres sobre o benefício ou a oportunidade, pode ter 1 emoji. NÃO repita o nome do produto (ele já aparece logo abaixo) e não escreva o preço.
- "body": uma frase de até 120 caracteres sobre para que o produto serve no dia a dia.

Regras obrigatórias:
- Use apenas as informações fornecidas. Não invente frete grátis, brindes, estoque, prazo, cupom ou promessas.
- Não atribua ao produto nenhuma característica que não esteja escrita no nome (ex.: não diga "solar", "à prova d'água" ou "sem fio" se o nome não disser).
- Não use "últimas unidades", "só hoje" ou urgência falsa.
- Não escreva preço, link nem hashtags (são adicionados depois).

Responda somente com JSON no formato {"copies":[{"itemId":"...","headline":"...","body":"..."}]}.

Produtos:
${JSON.stringify(items)}`;
}

async function askOpenRouter(prompt: string): Promise<string> {
  const apiKey = process.env["OPENROUTER_API_KEY"];
  if (!apiKey) throw new Error("OPENROUTER_API_KEY not configured");
  const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model: "openai/gpt-oss-20b",
      messages: [{ role: "user", content: prompt }],
      temperature: 0.6,
      max_tokens: 2000,
      response_format: { type: "json_object" },
      reasoning: { effort: "low" },
    }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`OpenRouter HTTP ${response.status}`);
  const data: any = await response.json();
  return String(data?.choices?.[0]?.message?.content || "");
}

function parseHooks(text: string): Map<string, Hook> {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end <= start) throw new Error("no JSON in AI response");
  const parsed = JSON.parse(text.slice(start, end + 1));
  const hooks = new Map<string, Hook>();
  for (const item of parsed?.copies || []) {
    const headline = String(item?.headline || "").trim().slice(0, 80);
    if (!item?.itemId || !headline) continue;
    hooks.set(String(item.itemId), { headline, body: String(item?.body || "").trim().slice(0, 160) });
  }
  if (hooks.size === 0) throw new Error("AI response had no usable copies");
  return hooks;
}

/** Captions for each offer: OpenRouter → Groq → local template, per item. */
export async function writeCaptions(offers: OfferProduct[]): Promise<{ captions: Map<string, string>; provider: string }> {
  let hooks = new Map<string, Hook>();
  let provider = "template";
  if (offers.length > 0) {
    const prompt = buildPrompt(offers);
    const providers: Array<[string, () => Promise<string>]> = [
      ["openrouter", () => askOpenRouter(prompt)],
      ["groq", () => getGroqChatCompletion(prompt, 0.6)],
    ];
    for (const [name, run] of providers) {
      try {
        hooks = parseHooks(await run());
        provider = name;
        break;
      } catch (err: any) {
        logger.warn({ provider: name, err: err?.message }, "Offer agent copywriter provider failed, trying next");
      }
    }
  }
  const captions = new Map<string, string>();
  for (const offer of offers) {
    captions.set(offer.itemId, buildCaption(offer, hooks.get(offer.itemId) || templateHook(offer)));
  }
  return { captions, provider };
}
