import dns from "dns/promises";
import net from "net";
import { RadarUserError } from "./types";

// Reads the public sales page the user pasted, once, on demand: a single plain GET for the page's
// own title/description/image meta tags. No headless browser and no crawling of the platforms
// (decision: official sources only, no scraping of Hotmart/Kiwify).

const MAX_BYTES = 1_500_000;
const MAX_REDIRECTS = 3;

function isPrivateAddress(address: string): boolean {
  if (net.isIPv4(address)) {
    const [a, b] = address.split(".").map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  const lower = address.toLowerCase();
  return lower === "::1" || lower === "::" || lower.startsWith("fc") || lower.startsWith("fd") || lower.startsWith("fe80") || lower.startsWith("::ffff:127.") || lower.startsWith("::ffff:10.") || lower.startsWith("::ffff:192.168.");
}

export function parsePublicUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new RadarUserError("Link inválido. Cole o endereço completo, começando com https://.");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new RadarUserError("Use um link http(s).");
  if (url.username || url.password) throw new RadarUserError("Link inválido.");
  return url;
}

async function assertPublicHost(url: URL): Promise<void> {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    throw new RadarUserError("Esse endereço não é uma página pública.");
  }
  const addresses = net.isIP(host) ? [host] : (await dns.lookup(host, { all: true }).catch(() => [])).map((r) => r.address);
  if (addresses.length === 0) throw new RadarUserError("Não encontrei esse site. Confira o link.");
  if (addresses.some(isPrivateAddress)) throw new RadarUserError("Esse endereço não é uma página pública.");
}

function decodeEntities(value: string): string {
  return value
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCharCode(parseInt(code, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

function metaContent(html: string, keys: string[]): string {
  for (const key of keys) {
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const patterns = [
      new RegExp(`<meta[^>]+(?:property|name)=["']${escaped}["'][^>]*content=["']([^"']*)["']`, "i"),
      new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${escaped}["']`, "i"),
    ];
    for (const re of patterns) {
      const match = html.match(re);
      if (match && match[1].trim()) return decodeEntities(match[1]);
    }
  }
  return "";
}

async function readLimited(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (size < MAX_BYTES) {
    const { done, value } = await reader.read();
    if (done || !value) break;
    chunks.push(value);
    size += value.byteLength;
  }
  reader.cancel().catch(() => {});
  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString("utf8");
}

export type SalesPageInfo = { title: string; description: string; imageUrl: string; finalUrl: string };

export async function readSalesPage(rawUrl: string): Promise<SalesPageInfo> {
  let url = parsePublicUrl(rawUrl);
  let response: Response | null = null;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    await assertPublicHost(url);
    try {
      response = await fetch(url, {
        redirect: "manual",
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; ClicqLabRadar/1.0; +leitura da pagina de vendas informada pelo afiliado)",
          Accept: "text/html,application/xhtml+xml",
          "Accept-Language": "pt-BR,pt;q=0.9",
        },
        signal: AbortSignal.timeout(12_000),
      });
    } catch (err: any) {
      throw new RadarUserError(err?.name === "TimeoutError" ? "A página demorou demais para responder." : "Não foi possível abrir a página de vendas.", 502);
    }
    const location = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && location) {
      url = parsePublicUrl(new URL(location, url).toString());
      response = null;
      continue;
    }
    break;
  }
  if (!response) throw new RadarUserError("A página redirecionou vezes demais.", 502);
  if (!response.ok) throw new RadarUserError(`A página de vendas respondeu com erro (HTTP ${response.status}).`, 502);
  const contentType = response.headers.get("content-type") || "";
  if (contentType && !/html/i.test(contentType)) throw new RadarUserError("O link não abre uma página web.", 400);

  const html = await readLimited(response);
  const titleTag = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "";
  const title = (metaContent(html, ["og:title", "twitter:title"]) || decodeEntities(titleTag)).slice(0, 160);
  const description = metaContent(html, ["og:description", "description", "twitter:description"]).slice(0, 600);
  let imageUrl = metaContent(html, ["og:image", "og:image:url", "twitter:image"]);
  if (imageUrl) {
    try {
      imageUrl = new URL(imageUrl, url).toString();
    } catch {
      imageUrl = "";
    }
  }
  if (!title && !description) throw new RadarUserError("A página abriu, mas não trouxe título nem descrição. Preencha os dados à mão.", 422);
  return { title, description, imageUrl, finalUrl: url.toString() };
}
