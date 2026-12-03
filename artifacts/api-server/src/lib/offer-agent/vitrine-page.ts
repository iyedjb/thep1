import type { VitrineOffer } from "./store";

const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const integer = new Intl.NumberFormat("pt-BR");

function esc(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// Only http(s) links/images are rendered; anything else (javascript:, data:) is dropped.
function safeUrl(value: string): string {
  return /^https?:\/\//i.test(value) ? value : "";
}

const STYLES = `
  *,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
  :root{--bg:#f6f8fc;--card:#fff;--ink:#0f172a;--muted:#64748b;--line:#e2e8f0;--brand:#0ea5e9;--brand-ink:#fff;--deal:#e11d48}
  body{background:var(--bg);color:var(--ink);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;line-height:1.4;-webkit-font-smoothing:antialiased}
  .wrap{max-width:1080px;margin:0 auto;padding:28px 16px 40px}
  header{text-align:center;margin-bottom:22px}
  .kicker{font-size:11px;font-weight:700;letter-spacing:.18em;text-transform:uppercase;color:var(--brand)}
  h1{font-size:26px;font-weight:700;letter-spacing:-.02em;margin-top:6px}
  .sub{color:var(--muted);font-size:13px;margin-top:6px}
  .grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
  @media(min-width:640px){.grid{grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}}
  @media(min-width:960px){.grid{grid-template-columns:repeat(4,minmax(0,1fr))}}
  .card{background:var(--card);border:1px solid var(--line);border-radius:16px;overflow:hidden;display:flex;flex-direction:column}
  .media{position:relative;aspect-ratio:1/1;background:#eef2f7}
  .media img{width:100%;height:100%;object-fit:cover;display:block}
  .badge{position:absolute;top:8px;left:8px;background:var(--deal);color:#fff;font-size:12px;font-weight:700;padding:3px 8px;border-radius:999px}
  .body{padding:10px 12px 12px;display:flex;flex-direction:column;gap:6px;flex:1}
  .name{font-size:13px;font-weight:600;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;min-height:2.8em}
  .old{font-size:12px;color:var(--muted);text-decoration:line-through}
  .price{font-size:18px;font-weight:800;letter-spacing:-.01em}
  .proof{font-size:11px;color:var(--muted)}
  .cta{margin-top:auto;display:block;text-align:center;background:var(--brand);color:var(--brand-ink);font-weight:700;font-size:14px;padding:10px 12px;border-radius:999px;text-decoration:none}
  .cta:focus-visible{outline:3px solid #0369a1;outline-offset:2px}
  .empty{text-align:center;color:var(--muted);background:var(--card);border:1px dashed var(--line);border-radius:16px;padding:40px 16px;font-size:14px}
  footer{margin-top:28px;text-align:center;color:var(--muted);font-size:11px;line-height:1.6}
`;

function card(offer: VitrineOffer): string {
  const link = safeUrl(offer.affiliateUrl);
  if (!link) return "";
  const image = safeUrl(offer.imageUrl);
  const proof: string[] = [];
  if (offer.rating > 0) proof.push(`★ ${offer.rating.toFixed(1).replace(".", ",")}`);
  if (offer.sales > 0) proof.push(`${integer.format(offer.sales)} vendidos`);
  return `
    <article class="card">
      <div class="media">
        ${image ? `<img src="${esc(image)}" alt="${esc(offer.name)}" loading="lazy" referrerpolicy="no-referrer">` : ""}
        ${offer.discount > 0 ? `<span class="badge">-${offer.discount}%</span>` : ""}
      </div>
      <div class="body">
        <p class="name">${esc(offer.name)}</p>
        <div>
          ${offer.originalPrice && offer.discount > 0 ? `<p class="old">${brl.format(offer.originalPrice)}</p>` : ""}
          <p class="price">${brl.format(offer.price)}</p>
        </div>
        ${proof.length ? `<p class="proof">${esc(proof.join(" · "))}</p>` : ""}
        <a class="cta" href="${esc(link)}" target="_blank" rel="nofollow sponsored noopener">Ver oferta</a>
      </div>
    </article>`;
}

export function renderVitrinePage(input: { title: string; offers: VitrineOffer[]; canonicalUrl: string }): string {
  const title = input.title || "Ofertas do dia";
  const cards = input.offers.map(card).join("");
  const firstImage = input.offers.map((o) => safeUrl(o.imageUrl)).find(Boolean) || "";
  const description = input.offers.length
    ? `${input.offers.length} ofertas selecionadas com desconto. Atualizado automaticamente.`
    : "Ofertas selecionadas com desconto, atualizadas automaticamente.";
  const updated = input.offers[0]?.postedAt
    ? `Atualizado em ${new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" }).format(new Date(input.offers[0].postedAt))}`
    : "";

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(description)}">
  <meta name="robots" content="index, follow">
  <link rel="canonical" href="${esc(input.canonicalUrl)}">
  <meta property="og:type" content="website">
  <meta property="og:title" content="${esc(title)}">
  <meta property="og:description" content="${esc(description)}">
  <meta property="og:url" content="${esc(input.canonicalUrl)}">
  ${firstImage ? `<meta property="og:image" content="${esc(firstImage)}">` : ""}
  <meta name="theme-color" content="#0ea5e9">
  <style>${STYLES}</style>
</head>
<body>
  <main class="wrap">
    <header>
      <p class="kicker">Ofertas selecionadas</p>
      <h1>${esc(title)}</h1>
      ${updated ? `<p class="sub">${esc(updated)}</p>` : ""}
    </header>
    ${cards ? `<section class="grid">${cards}</section>` : `<p class="empty">Nenhuma oferta publicada nos últimos dias. Volte em breve!</p>`}
    <footer>
      Contém links de afiliado: posso receber uma comissão pelas compras feitas a partir desta página, sem custo extra para você.<br>
      Preços e disponibilidade podem mudar — confira sempre na loja antes de comprar.
    </footer>
  </main>
</body>
</html>`;
}

export function renderVitrineNotFound(): string {
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Vitrine não encontrada</title><meta name="robots" content="noindex"><style>${STYLES}</style></head><body><main class="wrap"><p class="empty">Esta vitrine não existe ou foi desativada.</p></main></body></html>`;
}
