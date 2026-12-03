import { logger } from "../logger";
import { getGroqChatCompletion } from "../groq";
import type { AdVariation, GeneratedAds, RadarCandidate } from "./types";

// Same provider chain as the offer agent copywriter: OpenRouter → Groq → deterministic template.
// The AI only writes persuasion text. Price, discount, sales, rating and the link are added here
// from real data, and any AI field that invents a price, shipping, stock or a result is discarded.

const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const integer = new Intl.NumberFormat("pt-BR");

type AiDraft = {
  variations: AdVariation[];
  video: { hook: string; demo: string; cta: string };
  reelsCaption: string;
  hashtags: string[];
  groupHook: string;
  groupBody: string;
};

function cleanName(name: string): string {
  return name.replace(/^\[Exemplo\]\s*/i, "").trim();
}

function shortName(name: string, max = 42): string {
  const clean = cleanName(name);
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  return cut.slice(0, cut.lastIndexOf(" ") > 20 ? cut.lastIndexOf(" ") : max).trim();
}

const FORBIDDEN: RegExp[] = [
  /R\$\s*\d/i,
  /\b\d+[.,]?\d*\s*reais\b/i,
  /frete\s+gr[aá]t/i,
  /entrega\s+(gr[aá]tis|imediata|no mesmo dia|em 24)/i,
  /[uú]ltimas?\s+unidades/i,
  /s[oó]\s+hoje/i,
  /estoque\s+(limitado|acabando)/i,
  /\bcupom\b/i,
  /\bgarantid[oa]s?\b/i,
  /garant(e|imos)\s+(resultado|que)/i,
  /\bdepoimentos?\b/i,
  /\bresultados?\s+reais\b/i,
  /\bnoss[oa]s?\s+(produto|kit|curso|loja|fone|pincel|pinc[eé]is)\b/i,
  /\bcura(r)?\b/i,
  /perd(a|er)\s+\d+\s*(kg|quilos)/i,
  /emagre[cç]a\s+\d+/i,
  /\bsem\s+esfor[cç]o\b/i,
  /aprovado\s+pela\s+anvisa/i,
  /fique\s+rico|renda\s+(extra|garantida|passiva)|ganh(ar|e|ando)\s+(muito\s+)?dinheiro|ganhe\s+r?\$?\s*\d|\bfatur(ar|e|amento)\b|\blucr(ar|e|o)\b/i,
];

function violates(text: string, candidate: RadarCandidate): boolean {
  if (FORBIDDEN.some((re) => re.test(text))) return true;
  // Percentages are allowed only when they are the real discount.
  for (const match of text.matchAll(/(\d{1,3})\s*%/g)) {
    if (Number(match[1]) !== candidate.discount) return true;
  }
  return false;
}

function str(value: unknown, max: number): string {
  return String(value ?? "").replace(/\s+\n/g, "\n").trim().slice(0, max);
}

function buildPrompt(c: RadarCandidate, audience: string[]): string {
  const facts: Record<string, unknown> = {
    produto: cleanName(c.name),
    tipo: c.kind === "infoproduct" ? `infoproduto digital (${c.seller})` : "produto físico vendido na Shopee",
  };
  if (c.description) facts.descricao = c.description.slice(0, 700);
  if (c.discount > 0) facts.desconto_percentual = c.discount;
  if (c.sales > 0) facts.vendidos_30_dias = c.sales;
  if (c.rating > 0) facts.nota_compradores = c.rating;
  if (audience.length) facts.buscas_do_publico = audience;

  return `Você é copywriter de performance para afiliados no Brasil. Escreva em português do Brasil, tom direto e humano.

Dados do produto (use SOMENTE estes fatos):
${JSON.stringify(facts)}

Crie:
1. "variations": exatamente 3 anúncios para Meta Ads/TikTok Ads, cada um com um ângulo diferente (ex.: dor/problema, benefício no dia a dia, prova social ou oportunidade). Campos: "angle" (2 a 4 palavras), "headline" (até 40 caracteres), "primaryText" (2 a 4 frases, até 400 caracteres, pode ter 1 ou 2 emojis), "description" (até 30 caracteres).
2. "video": roteiro de vídeo curto vertical com "hook" (fala/texto dos 3 primeiros segundos que prende a atenção), "demo" (o que mostrar e falar demonstrando o produto em uso, 2 a 4 frases) e "cta" (chamada para ação final, 1 frase, mandando clicar no link).
3. "reelsCaption": legenda para Reels/TikTok, 2 a 4 linhas, sem hashtags no texto.
4. "hashtags": 3 a 5 hashtags relevantes, sem o símbolo # repetido.
5. "groupHook": chamada de até 60 caracteres para mensagem de grupo de WhatsApp/Telegram (pode ter 1 emoji, sem repetir o nome do produto).
6. "groupBody": 1 frase de até 140 caracteres dizendo para que o produto serve.

Regras obrigatórias:
- NÃO escreva preço, valores em reais, link, cupom, frete, prazo de entrega ou estoque (preço e link são adicionados depois a partir dos dados reais).
- NÃO invente características que não estejam no nome ou na descrição. Não diga "o melhor do Brasil", "original", "importado", "à prova d'água" etc. se isso não estiver escrito.
- NÃO faça promessas de saúde, cura, emagrecimento, ganhos financeiros ou resultados garantidos. Nada de antes/depois. Não use a palavra "garantido".
- NÃO cite depoimentos, alunos, clientes ou resultados de outras pessoas que não estejam nos dados.
- Você é afiliado, não o fabricante nem a loja: não escreva "nosso produto", "nosso kit", "nosso curso".
- Em cursos e infoprodutos, fale do que a pessoa aprende ou recebe; não prometa que ela vai vender, faturar, lucrar ou ganhar dinheiro.
- NÃO use urgência falsa ("só hoje", "últimas unidades").
- Só mencione desconto, vendas ou nota se estiverem nos dados, e com os números exatos. Sem esses dados, não use o ângulo de prova social.

Responda somente com JSON: {"variations":[{"angle":"","headline":"","primaryText":"","description":""}],"video":{"hook":"","demo":"","cta":""},"reelsCaption":"","hashtags":[],"groupHook":"","groupBody":""}`;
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
      temperature: 0.7,
      max_tokens: 3000,
      response_format: { type: "json_object" },
      reasoning: { effort: "low" },
    }),
    signal: AbortSignal.timeout(45_000),
  });
  if (!response.ok) throw new Error(`OpenRouter HTTP ${response.status}`);
  const data: any = await response.json();
  return String(data?.choices?.[0]?.message?.content || "");
}

function parseDraft(text: string): AiDraft {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end <= start) throw new Error("no JSON in AI response");
  const parsed = JSON.parse(text.slice(start, end + 1));
  const variations: AdVariation[] = (Array.isArray(parsed?.variations) ? parsed.variations : [])
    .map((v: any) => ({
      angle: str(v?.angle, 40),
      headline: str(v?.headline, 60),
      primaryText: str(v?.primaryText, 600),
      description: str(v?.description, 50),
    }))
    .filter((v: AdVariation) => v.headline && v.primaryText)
    .slice(0, 3);
  if (variations.length === 0) throw new Error("AI response had no usable variations");
  return {
    variations,
    video: { hook: str(parsed?.video?.hook, 200), demo: str(parsed?.video?.demo, 600), cta: str(parsed?.video?.cta, 200) },
    reelsCaption: str(parsed?.reelsCaption, 600),
    hashtags: (Array.isArray(parsed?.hashtags) ? parsed.hashtags : [])
      .map((h: unknown) => String(h ?? "").replace(/[^\p{L}\p{N}_]/gu, ""))
      .filter(Boolean)
      .slice(0, 5),
    groupHook: str(parsed?.groupHook, 80),
    groupBody: str(parsed?.groupBody, 180),
  };
}

function templateDraft(c: RadarCandidate): AiDraft {
  const name = shortName(c.name);
  const ratingText = c.rating > 0 ? c.rating.toFixed(1).replace(".", ",") : "";
  const proof = c.sales > 0
    ? `${integer.format(c.sales)} vendidos no último mês${ratingText ? `, com nota ${ratingText} de 5` : ""}.`
    : ratingText
      ? `Quem comprou dá nota ${ratingText} de 5.`
      : "Veja os detalhes e decida com calma.";
  const about = c.description ? c.description.split(/(?<=[.!?])\s/)[0].slice(0, 180) : "Veja como pode facilitar a sua rotina.";
  const proofHeadline = c.sales >= 1000 ? "Muita gente já levou" : c.rating >= 4.5 ? "Bem avaliado por quem comprou" : "Conheça antes de comprar";
  const variations: AdVariation[] = [
    { angle: "Benefício no dia a dia", headline: name.slice(0, 40), primaryText: `${name}: ${about.charAt(0).toLowerCase()}${about.slice(1)} Toque no link para ver todos os detalhes.`, description: "Veja os detalhes" },
    { angle: "Prova social", headline: proofHeadline, primaryText: `${name}. ${proof} Confira no link.`, description: "Confira no link" },
    c.discount > 0
      ? { angle: "Oportunidade", headline: `${c.discount}% de desconto`, primaryText: `${name} com ${c.discount}% de desconto agora. O preço pode mudar, então confira o valor atualizado no link.`, description: "Ver preço atual" }
      : { angle: "Curiosidade", headline: "Você já conhecia?", primaryText: `${name}: veja como funciona e o que dizem as avaliações no link.`, description: "Saiba mais" },
  ];
  return {
    variations,
    video: {
      hook: `Olha isso que eu achei: ${name}.`,
      demo: c.kind === "infoproduct"
        ? `Mostre a página do produto e conte, com suas palavras, o que a pessoa vai aprender. ${about}`
        : `Mostre o produto em uso, de perto, em uma situação real do dia a dia. ${about}`,
      cta: "Toque no link e veja todos os detalhes.",
    },
    reelsCaption: `${name}\n${about}`,
    hashtags: [],
    groupHook: c.discount >= 30 ? `${c.discount}% OFF — vale conferir` : c.sales >= 1000 ? "Um dos mais vendidos do momento" : "Achado do dia",
    groupBody: about.slice(0, 140),
  };
}

/**
 * Replaces any AI piece that breaks a rule with the template version. Pieces that are read
 * together (one ad variation, the video script, the group message) are replaced as a whole so
 * the result never mixes AI and template sentences.
 */
function sanitize(draft: AiDraft, fallback: AiDraft, c: RadarCandidate): { draft: AiDraft; replaced: number } {
  let replaced = 0;
  const bad = (...values: string[]) => values.some((v) => !v || violates(v, c));
  const variations = [0, 1, 2].map((i) => {
    const v = draft.variations[i];
    if (!v || bad(v.angle, v.headline, v.primaryText, v.description)) {
      replaced++;
      return fallback.variations[i];
    }
    return v;
  });
  let video = draft.video;
  if (bad(video.hook, video.demo, video.cta)) {
    replaced++;
    video = fallback.video;
  }
  let reelsCaption = draft.reelsCaption;
  if (bad(reelsCaption)) {
    replaced++;
    reelsCaption = fallback.reelsCaption;
  }
  let { groupHook, groupBody } = draft;
  if (bad(groupHook, groupBody)) {
    replaced++;
    groupHook = fallback.groupHook;
    groupBody = fallback.groupBody;
  }
  return {
    replaced,
    draft: { variations, video, reelsCaption, hashtags: draft.hashtags.filter((h) => !violates(h, c)), groupHook, groupBody },
  };
}

function priceLine(c: RadarCandidate): string {
  if (c.price <= 0) return "";
  if (c.originalPrice && c.discount > 0) return `💸 De ${brl.format(c.originalPrice)} por ${brl.format(c.price)} (${c.discount}% OFF)`;
  return `💸 ${brl.format(c.price)}`;
}

function assemble(c: RadarCandidate, draft: AiDraft, today: string): GeneratedAds {
  const hook = /^\p{Extended_Pictographic}/u.test(draft.groupHook) ? draft.groupHook : `🔥 ${draft.groupHook}`;
  const lines: string[] = [hook, "", cleanName(c.name)];
  if (draft.groupBody) lines.push(draft.groupBody);
  lines.push("");
  const price = priceLine(c);
  if (price) lines.push(price);
  const proof: string[] = [];
  if (c.rating > 0) proof.push(`⭐ ${c.rating.toFixed(1).replace(".", ",")}`);
  if (c.sales > 0) proof.push(`${integer.format(c.sales)} vendidos`);
  if (proof.length) lines.push(proof.join(" · "));
  lines.push("");
  const link = c.kind === "demo"
    ? "[produto de exemplo: o seu link de afiliado entra aqui quando a Shopee estiver conectada]"
    : c.affiliateUrl || "[cole aqui o seu link de afiliado]";
  lines.push(`🛒 ${link}`);
  if (price && c.kind !== "infoproduct") lines.push(`(preço consultado em ${today}; pode mudar)`);

  const hashtags = draft.hashtags.map((h) => `#${h}`).join(" ");
  const reels = [draft.reelsCaption, "👉 Link na bio", hashtags].filter(Boolean).join("\n\n");

  return {
    paid: { variations: draft.variations, videoScript: draft.video },
    organic: { reelsCaption: reels, groupMessage: lines.join("\n") },
  };
}

export async function writeAds(candidate: RadarCandidate, audience: string[]): Promise<{ ads: GeneratedAds; provider: string }> {
  const fallback = templateDraft(candidate);
  let draft = fallback;
  let provider = "template";
  const prompt = buildPrompt(candidate, audience);
  const providers: Array<[string, () => Promise<string>]> = [
    ["openrouter", () => askOpenRouter(prompt)],
    ["groq", () => getGroqChatCompletion(prompt, 0.7)],
  ];
  for (const [name, run] of providers) {
    try {
      const result = sanitize(parseDraft(await run()), fallback, candidate);
      draft = result.draft;
      provider = name;
      if (result.replaced > 0) logger.info({ provider: name, replaced: result.replaced }, "Product radar: AI fields replaced by template after rule check");
      break;
    } catch (err: any) {
      logger.warn({ provider: name, err: err?.message }, "Product radar ad writer provider failed, trying next");
    }
  }
  const today = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeZone: "America/Sao_Paulo" }).format(new Date());
  return { ads: assemble(candidate, draft, today), provider };
}
