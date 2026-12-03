import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, Check, Copy, ExternalLink, FileText, Flame, Loader2, Pencil, Plus, Search, Sparkles, Trash2, X } from "lucide-react";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";

type Status = { shopee: boolean; ai: boolean; infoproducts: number };

type TrendingTerm = { term: string; traffic: string; newsTitle: string };

type ScorePart = { key: string; label: string; points: number; max: number; reason: string };

type Candidate = {
  id: string;
  kind: "shopee" | "demo" | "infoproduct";
  name: string;
  imageUrl: string;
  price: number;
  originalPrice: number | null;
  discount: number;
  sales: number;
  rating: number;
  commissionValue: number;
  seller: string;
  productUrl: string;
  affiliateUrl: string;
  score: number;
  breakdown: ScorePart[];
  alerts: string[];
};

type Interest = { keyword: string; source: "gemini" | "unavailable"; momentum: number | null; trendingToday: TrendingTerm | null };

type SearchResult = {
  source: "shopee" | "demo" | "shopee_error";
  keywords: string[];
  demoMatched: boolean;
  interests: Interest[];
  trendingError: string | null;
  warnings: string[];
  candidates: Candidate[];
};

type Ads = {
  paid: {
    variations: Array<{ angle: string; headline: string; primaryText: string; description: string }>;
    videoScript: { hook: string; demo: string; cta: string };
  };
  organic: { reelsCaption: string; groupMessage: string };
};

type AdsResult = {
  id: number | null;
  candidateId: string;
  kind: Candidate["kind"];
  productName: string;
  price: number;
  affiliateUrl: string;
  provider: string;
  ads: Ads;
  createdAt: string;
};

type Infoproduct = {
  id: number;
  platform: "hotmart" | "kiwify" | "eduzz" | "monetizze" | "outro";
  name: string;
  description: string;
  price: number;
  commissionRate: number;
  commissionValue: number;
  temperature: number | null;
  affiliateUrl: string;
  salesPageUrl: string;
  imageUrl: string;
  keywords: string[];
  pageCheckedAt: string | null;
};

type InfoForm = {
  id: number | null;
  platform: Infoproduct["platform"];
  name: string;
  description: string;
  price: string;
  commissionPercent: string;
  commissionValue: string;
  temperature: string;
  affiliateUrl: string;
  salesPageUrl: string;
  imageUrl: string;
  keywords: string;
};

const PLATFORMS: Array<{ value: Infoproduct["platform"]; label: string }> = [
  { value: "hotmart", label: "Hotmart" },
  { value: "kiwify", label: "Kiwify" },
  { value: "eduzz", label: "Eduzz" },
  { value: "monetizze", label: "Monetizze" },
  { value: "outro", label: "Outra" },
];

const NICHES = ["fone bluetooth", "air fryer", "maquiagem", "yoga", "pet", "decoração de natal", "organizador", "mochila"];

const EMPTY_FORM: InfoForm = {
  id: null, platform: "hotmart", name: "", description: "", price: "", commissionPercent: "", commissionValue: "",
  temperature: "", affiliateUrl: "", salesPageUrl: "", imageUrl: "", keywords: "",
};

const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const integer = new Intl.NumberFormat("pt-BR");

function authHeaders(json = false) {
  const token = localStorage.getItem("ads_token");
  return {
    ...(json ? { "Content-Type": "application/json" } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { ...init, headers: authHeaders(!!init?.body) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Não foi possível concluir a ação.");
  return data as T;
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" }).format(new Date(value));
}

function scoreTone(score: number) {
  if (score >= 70) return "bg-emerald-500/10 text-emerald-700 ring-emerald-500/30";
  if (score >= 50) return "bg-amber-500/10 text-amber-700 ring-amber-500/30";
  return "bg-muted text-muted-foreground ring-border";
}

function kindLabel(c: Pick<Candidate, "kind" | "seller">) {
  if (c.kind === "shopee") return "Shopee";
  if (c.kind === "demo") return "Exemplo";
  return c.seller || "Infoproduto";
}

function toForm(p: Infoproduct): InfoForm {
  return {
    id: p.id,
    platform: p.platform,
    name: p.name,
    description: p.description,
    price: p.price ? String(p.price).replace(".", ",") : "",
    commissionPercent: p.commissionRate ? String(Math.round(p.commissionRate * 1000) / 10).replace(".", ",") : "",
    commissionValue: p.commissionValue ? String(p.commissionValue).replace(".", ",") : "",
    temperature: p.temperature == null ? "" : String(p.temperature),
    affiliateUrl: p.affiliateUrl,
    salesPageUrl: p.salesPageUrl,
    imageUrl: p.imageUrl,
    keywords: p.keywords.join(", "),
  };
}

function StatusDot({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span className="inline-flex items-center gap-2 text-sm text-foreground">
      <span className={`h-2 w-2 rounded-full ${ok ? "bg-emerald-500" : "bg-amber-500"}`} />
      {label}
    </span>
  );
}

function CopyBlock({ label, text }: { label: string; text: string }) {
  const { toast } = useToast();
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast({ title: "Não foi possível copiar", variant: "destructive" });
    }
  }
  return (
    <div className="rounded-2xl border border-border bg-background p-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{label}</p>
        <Button type="button" variant="ghost" size="sm" className="h-7 rounded-full px-3 text-xs" onClick={copy}>
          {copied ? <Check className="mr-1.5 h-3.5 w-3.5" /> : <Copy className="mr-1.5 h-3.5 w-3.5" />}
          {copied ? "Copiado" : "Copiar"}
        </Button>
      </div>
      <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-foreground">{text}</p>
    </div>
  );
}

function AdsView({ result }: { result: AdsResult }) {
  const { paid, organic } = result.ads;
  const script = `GANCHO (0–3 s)\n${paid.videoScript.hook}\n\nDEMONSTRAÇÃO\n${paid.videoScript.demo}\n\nCHAMADA PARA AÇÃO\n${paid.videoScript.cta}`;
  return (
    <Tabs defaultValue="paid" className="mt-2">
      <TabsList className="rounded-full">
        <TabsTrigger value="paid" className="rounded-full px-4">Tráfego pago</TabsTrigger>
        <TabsTrigger value="organic" className="rounded-full px-4">Orgânico</TabsTrigger>
      </TabsList>
      <TabsContent value="paid" className="mt-4 space-y-3">
        {paid.variations.map((v, i) => (
          <CopyBlock
            key={i}
            label={`Variação ${i + 1} · ${v.angle}`}
            text={`Título: ${v.headline}\n\n${v.primaryText}\n\nDescrição: ${v.description}`}
          />
        ))}
        <CopyBlock label="Roteiro de vídeo curto" text={script} />
      </TabsContent>
      <TabsContent value="organic" className="mt-4 space-y-3">
        <CopyBlock label="Legenda para Reels/TikTok" text={organic.reelsCaption} />
        <CopyBlock label="Mensagem para grupos (WhatsApp/Telegram)" text={organic.groupMessage} />
      </TabsContent>
    </Tabs>
  );
}

function CandidateCard({ c, generating, onGenerate }: { c: Candidate; generating: boolean; onGenerate: () => void }) {
  const [open, setOpen] = useState(false);
  const facts: string[] = [];
  if (c.price > 0) facts.push(c.discount > 0 ? `${brl.format(c.price)} · ${c.discount}% OFF` : brl.format(c.price));
  if (c.sales > 0) facts.push(`${integer.format(c.sales)} vendidos/mês`);
  if (c.rating > 0) facts.push(`nota ${c.rating.toFixed(1).replace(".", ",")}`);
  if (c.commissionValue > 0) facts.push(`≈ ${brl.format(c.commissionValue)} de comissão`);
  const link = c.kind === "demo" ? "" : c.affiliateUrl || c.productUrl;

  return (
    <article className="rounded-2xl border border-border bg-background p-5">
      <div className="flex items-start gap-4">
        {c.imageUrl ? (
          <img src={c.imageUrl} alt="" loading="lazy" className="h-16 w-16 shrink-0 rounded-xl border border-border object-cover" />
        ) : null}
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-primary">{kindLabel(c)}{c.kind === "shopee" && c.seller ? ` · ${c.seller}` : ""}</p>
          <p className="mt-1 text-sm font-semibold leading-5 text-foreground">{c.name}</p>
          <p className="mt-1.5 text-xs text-muted-foreground">{facts.join(" · ")}</p>
        </div>
        <span className={`shrink-0 rounded-full px-3 py-1 text-sm font-semibold ring-1 ${scoreTone(c.score)}`} title="Nota do radar (0 a 100)">{c.score}</span>
      </div>

      <div className="mt-4 grid grid-cols-5 gap-1.5" aria-hidden>
        {c.breakdown.map((part) => (
          <div key={part.key} className="h-1.5 overflow-hidden rounded-full bg-muted" title={`${part.label}: ${part.points}/${part.max}`}>
            <div className="h-full rounded-full bg-primary" style={{ width: `${(part.points / part.max) * 100}%` }} />
          </div>
        ))}
      </div>

      <button type="button" className="mt-3 text-xs font-medium text-primary hover:underline" onClick={() => setOpen((v) => !v)}>
        {open ? "Ocultar justificativa" : "Ver justificativa da nota"}
      </button>
      {open ? (
        <ul className="mt-3 space-y-2">
          {c.breakdown.map((part) => (
            <li key={part.key} className="text-xs leading-5">
              <span className="font-semibold text-foreground">{part.label} {part.points}/{part.max}</span>
              <span className="text-muted-foreground"> — {part.reason}</span>
            </li>
          ))}
        </ul>
      ) : null}

      {c.alerts.length > 0 ? (
        <div className="mt-3 space-y-1.5">
          {c.alerts.map((alert) => (
            <p key={alert} className="flex gap-2 rounded-xl bg-amber-500/10 px-3 py-2 text-xs leading-5 text-amber-800">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{alert}
            </p>
          ))}
        </div>
      ) : null}

      <div className="mt-4 flex flex-wrap gap-2">
        <Button className="rounded-full px-5" size="sm" disabled={generating} onClick={onGenerate}>
          {generating ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Sparkles className="mr-2 h-4 w-4" />}
          Gerar anúncios
        </Button>
        {link ? (
          <Button asChild variant="ghost" size="sm" className="rounded-full px-4">
            <a href={link} target="_blank" rel="noopener noreferrer"><ExternalLink className="mr-2 h-4 w-4" />Abrir</a>
          </Button>
        ) : null}
      </div>
    </article>
  );
}

export default function ProductRadarPage() {
  const { toast } = useToast();
  const status = useQuery<Status>({ queryKey: ["product-radar-status"], queryFn: () => request("/api/product-radar/status") });
  const infoproducts = useQuery<{ items: Infoproduct[] }>({ queryKey: ["product-radar-infoproducts"], queryFn: () => request("/api/product-radar/infoproducts") });
  const history = useQuery<{ items: AdsResult[] }>({ queryKey: ["product-radar-ads"], queryFn: () => request("/api/product-radar/ads") });

  const [keywords, setKeywords] = useState("");
  const [includeInfo, setIncludeInfo] = useState(true);
  const [searching, setSearching] = useState(false);
  const [result, setResult] = useState<SearchResult | null>(null);
  const [trending, setTrending] = useState<TrendingTerm[] | null>(null);
  const [loadingTrending, setLoadingTrending] = useState(false);
  const [generatingId, setGeneratingId] = useState<string | null>(null);
  const [adsOpen, setAdsOpen] = useState<AdsResult | null>(null);
  const [form, setForm] = useState<InfoForm | null>(null);
  const [savingInfo, setSavingInfo] = useState(false);
  const [inspecting, setInspecting] = useState(false);
  const [deleting, setDeleting] = useState<Infoproduct | null>(null);

  const keywordList = keywords.split(",").map((k) => k.trim()).filter(Boolean);

  function addKeyword(term: string) {
    if (keywordList.some((k) => k.toLowerCase() === term.toLowerCase())) return;
    const next = [...keywordList, term].slice(-3);
    setKeywords(next.join(", "));
  }

  async function loadTrending() {
    setLoadingTrending(true);
    try {
      const data = await request<{ items: TrendingTerm[] }>("/api/product-radar/trending");
      setTrending(data.items);
    } catch (err: any) {
      toast({ title: "Google Trends indisponível", description: err.message, variant: "destructive" });
    } finally {
      setLoadingTrending(false);
    }
  }

  async function search() {
    setSearching(true);
    try {
      setResult(await request<SearchResult>("/api/product-radar/search", {
        method: "POST",
        body: JSON.stringify({ keywords: keywordList, includeInfoproducts: includeInfo }),
      }));
    } catch (err: any) {
      toast({ title: "Não foi possível buscar", description: err.message, variant: "destructive" });
    } finally {
      setSearching(false);
    }
  }

  async function generate(candidateId: string) {
    setGeneratingId(candidateId);
    try {
      const ads = await request<AdsResult>("/api/product-radar/ads", { method: "POST", body: JSON.stringify({ candidateId }) });
      setAdsOpen(ads);
      history.refetch();
    } catch (err: any) {
      toast({ title: "Não foi possível gerar os anúncios", description: err.message, variant: "destructive" });
    } finally {
      setGeneratingId(null);
    }
  }

  async function removeAds(id: number) {
    try {
      await request(`/api/product-radar/ads/${id}`, { method: "DELETE" });
      history.refetch();
    } catch (err: any) {
      toast({ title: "Não foi possível excluir", description: err.message, variant: "destructive" });
    }
  }

  const setField = (key: keyof InfoForm) => (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
    setForm((prev) => (prev ? { ...prev, [key]: event.target.value } : prev));

  async function inspectPage() {
    if (!form?.salesPageUrl.trim()) return;
    setInspecting(true);
    try {
      const info = await request<{ title: string; description: string; imageUrl: string }>("/api/product-radar/infoproducts/inspect", {
        method: "POST",
        body: JSON.stringify({ url: form.salesPageUrl.trim() }),
      });
      setForm((prev) => prev ? {
        ...prev,
        name: prev.name || info.title,
        description: prev.description || info.description,
        imageUrl: prev.imageUrl || info.imageUrl,
      } : prev);
      toast({ title: "Página lida", description: "Confira e ajuste o nome e a descrição antes de salvar." });
    } catch (err: any) {
      toast({ title: "Não foi possível ler a página", description: err.message, variant: "destructive" });
    } finally {
      setInspecting(false);
    }
  }

  async function saveInfo() {
    if (!form) return;
    setSavingInfo(true);
    try {
      const body = JSON.stringify({ ...form, keywords: form.keywords });
      if (form.id == null) await request("/api/product-radar/infoproducts", { method: "POST", body });
      else await request(`/api/product-radar/infoproducts/${form.id}`, { method: "PUT", body });
      setForm(null);
      infoproducts.refetch();
      status.refetch();
      toast({ title: "Infoproduto salvo", description: "Ele entra nas próximas buscas do radar." });
    } catch (err: any) {
      toast({ title: "Não foi possível salvar", description: err.message, variant: "destructive" });
    } finally {
      setSavingInfo(false);
    }
  }

  async function confirmDelete() {
    if (!deleting) return;
    try {
      await request(`/api/product-radar/infoproducts/${deleting.id}`, { method: "DELETE" });
      infoproducts.refetch();
      status.refetch();
      setResult((prev) => prev ? { ...prev, candidates: prev.candidates.filter((c) => c.id !== `info:${deleting.id}`) } : prev);
    } catch (err: any) {
      toast({ title: "Não foi possível excluir", description: err.message, variant: "destructive" });
    } finally {
      setDeleting(null);
    }
  }

  const s = status.data;
  const canSearch = keywordList.length > 0 || (includeInfo && (s?.infoproducts ?? 0) > 0);

  return (
    <div className="mx-auto w-full max-w-5xl px-6 py-12 lg:px-10 lg:py-16">
      <header className="border-b border-border pb-9">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-primary">Pesquisa</p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight text-foreground">Radar de produtos</h1>
        <p className="mt-3 max-w-2xl text-sm leading-6 text-muted-foreground">
          Cruza o que o Brasil está buscando (Google Trends) com produtos de afiliado da Shopee e os infoprodutos que você
          cadastrar. Cada produto recebe uma nota de 0 a 100 com a justificativa, e a IA escreve os anúncios usando só
          preço e link reais.
        </p>
        {s ? (
          <div className="mt-6 flex flex-wrap gap-x-6 gap-y-2">
            <StatusDot ok={s.shopee} label={s.shopee ? "Shopee conectada" : "Shopee em modo exemplo"} />
            <StatusDot ok={s.ai} label={s.ai ? "IA de anúncios ativa" : "IA indisponível (modelo padrão)"} />
            <StatusDot ok={s.infoproducts > 0} label={`${s.infoproducts} infoproduto(s) cadastrado(s)`} />
          </div>
        ) : null}
      </header>

      <section className="grid gap-8 border-b border-border py-9 md:grid-cols-[220px_1fr]">
        <div>
          <h2 className="text-base font-semibold text-foreground">O que buscar</h2>
          <p className="mt-2 text-xs leading-5 text-muted-foreground">Até 3 palavras-chave ou nichos. Escolha um atalho ou puxe os termos em alta hoje no Google Trends.</p>
        </div>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="radar-keywords">Palavras-chave (separadas por vírgula)</Label>
            <Input
              id="radar-keywords"
              value={keywords}
              onChange={(e) => setKeywords(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && canSearch && !searching) search(); }}
              placeholder="Ex: fone bluetooth, air fryer"
            />
          </div>
          <div className="flex flex-wrap gap-2">
            {NICHES.map((niche) => (
              <button key={niche} type="button" onClick={() => addKeyword(niche)} className="rounded-full border border-border px-3 py-1 text-xs text-foreground hover:border-primary/40 hover:bg-primary/5">
                {niche}
              </button>
            ))}
          </div>

          <div className="rounded-2xl border border-border p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-foreground">Em alta no Google Trends Brasil</p>
                <p className="mt-0.5 text-xs text-muted-foreground">Feed oficial do Google. Muitos termos são notícias: use os que têm cara de produto.</p>
              </div>
              <Button type="button" variant="outline" size="sm" className="rounded-full px-4" disabled={loadingTrending} onClick={loadTrending}>
                {loadingTrending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Flame className="mr-2 h-4 w-4" />}
                {trending ? "Atualizar" : "Puxar do Google Trends"}
              </Button>
            </div>
            {trending ? (
              trending.length === 0 ? (
                <p className="mt-3 text-xs text-muted-foreground">Nenhum termo em alta agora.</p>
              ) : (
                <div className="mt-3 flex flex-wrap gap-2">
                  {trending.map((t) => (
                    <button key={t.term} type="button" onClick={() => addKeyword(t.term)} title={t.newsTitle || undefined} className="rounded-full bg-muted px-3 py-1 text-xs text-foreground hover:bg-primary/10">
                      {t.term}{t.traffic ? <span className="ml-1 text-muted-foreground">{t.traffic}</span> : null}
                    </button>
                  ))}
                </div>
              )
            ) : null}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <Switch id="radar-include-info" checked={includeInfo} onCheckedChange={setIncludeInfo} />
              <Label htmlFor="radar-include-info" className="text-sm">Incluir meus infoprodutos</Label>
            </div>
            <Button className="rounded-full px-6" disabled={!canSearch || searching} onClick={search}>
              {searching ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Search className="mr-2 h-4 w-4" />}
              Buscar no radar
            </Button>
          </div>
        </div>
      </section>

      {result ? (
        <section className="border-b border-border py-9">
          <h2 className="text-xl font-semibold text-foreground">Candidatos</h2>
          {result.source === "demo" ? (
            <p className="mt-4 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-800">
              Modo exemplo: a Shopee ainda não está configurada, então os produtos físicos abaixo são fictícios (marcados com
              "[Exemplo]"). Os infoprodutos são os seus.{" "}
              {!result.demoMatched ? "Nenhum exemplo casa com a sua busca; mostrando todos. " : ""}
              <Link href="/offer-agent" className="font-semibold underline">Configurar a Shopee</Link>
            </p>
          ) : null}
          {result.warnings.map((w) => (
            <p key={w} className="mt-4 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-700">{w}</p>
          ))}
          {result.interests.length > 0 ? (
            <div className="mt-4 flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
              {result.interests.map((i) => (
                <span key={i.keyword}>
                  <span className="font-medium text-foreground">{i.keyword}</span>:{" "}
                  {i.trendingToday ? `em alta hoje (${i.trendingToday.traffic || "Google Trends"})` : result.trendingError ? "Google Trends indisponível" : "sem pico hoje no Google Trends"}
                  {i.momentum != null ? ` · interesse estimado ${i.momentum >= 1 ? "+" : ""}${Math.round((i.momentum - 1) * 100)}% em 90 dias (IA)` : ""}
                </span>
              ))}
            </div>
          ) : null}
          {result.candidates.length === 0 ? (
            <p className="mt-5 text-sm text-muted-foreground">Nenhum produto encontrado. Tente outras palavras-chave.</p>
          ) : (
            <div className="mt-5 grid gap-4 md:grid-cols-2">
              {result.candidates.map((c) => (
                <CandidateCard key={c.id} c={c} generating={generatingId === c.id} onGenerate={() => generate(c.id)} />
              ))}
            </div>
          )}
        </section>
      ) : null}

      <section className="grid gap-8 border-b border-border py-9 md:grid-cols-[220px_1fr]">
        <div>
          <h2 className="text-base font-semibold text-foreground">Infoprodutos</h2>
          <p className="mt-2 text-xs leading-5 text-muted-foreground">
            Hotmart, Kiwify e outras não têm API pública de catálogo para afiliados. Cadastre aqui o seu link de afiliado e os
            dados do produto.
          </p>
        </div>
        <div>
          {infoproducts.isLoading ? (
            <Skeleton className="h-20 w-full rounded-xl" />
          ) : (infoproducts.data?.items.length ?? 0) === 0 ? (
            <p className="text-sm text-muted-foreground">Nenhum infoproduto cadastrado.</p>
          ) : (
            <div className="divide-y divide-border border-y border-border">
              {infoproducts.data!.items.map((p) => (
                <div key={p.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-foreground">{p.name}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {PLATFORMS.find((x) => x.value === p.platform)?.label} · {p.price > 0 ? brl.format(p.price) : "sem preço"}
                      {p.pageCheckedAt ? " · página verificada" : ""}
                    </p>
                  </div>
                  <div className="flex gap-1">
                    <Button variant="ghost" size="sm" className="rounded-full" onClick={() => setForm(toForm(p))} aria-label={`Editar ${p.name}`}><Pencil className="h-4 w-4" /></Button>
                    <Button variant="ghost" size="sm" className="rounded-full" onClick={() => setDeleting(p)} aria-label={`Excluir ${p.name}`}><Trash2 className="h-4 w-4" /></Button>
                  </div>
                </div>
              ))}
            </div>
          )}
          <Button variant="outline" className="mt-4 rounded-full px-5" onClick={() => setForm({ ...EMPTY_FORM })}>
            <Plus className="mr-2 h-4 w-4" />Cadastrar infoproduto
          </Button>
        </div>
      </section>

      <section className="border-b border-border py-9">
        <h2 className="text-xl font-semibold text-foreground">Anúncios gerados</h2>
        {history.isLoading ? (
          <Skeleton className="mt-5 h-20 w-full rounded-xl" />
        ) : (history.data?.items.length ?? 0) === 0 ? (
          <p className="mt-3 text-sm text-muted-foreground">Nenhum anúncio gerado ainda. Busque produtos e clique em "Gerar anúncios".</p>
        ) : (
          <div className="mt-5 divide-y divide-border border-y border-border">
            {history.data!.items.map((item) => (
              <div key={item.id ?? item.createdAt} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                <button type="button" className="flex min-w-0 flex-1 items-center gap-2 text-left" onClick={() => setAdsOpen(item)}>
                  <FileText className="h-4 w-4 shrink-0 text-primary" />
                  <span className="truncate font-medium text-foreground hover:underline">{item.productName}</span>
                </button>
                <span className="text-xs text-muted-foreground">{kindLabel({ kind: item.kind, seller: "" })} · {item.provider === "template" ? "modelo padrão" : "IA"} · {formatDate(item.createdAt)}</span>
                {item.id != null ? (
                  <Button variant="ghost" size="sm" className="rounded-full" onClick={() => removeAds(item.id!)} aria-label="Excluir anúncio"><X className="h-4 w-4" /></Button>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="py-9">
        <h2 className="text-base font-semibold text-foreground">Próximos passos</h2>
        <ul className="mt-3 space-y-2 text-sm leading-6 text-muted-foreground">
          {!s?.shopee ? (
            <li>• Conecte a Shopee Affiliate Open API (AppID e Secret, pedidos em affiliate.shopee.com.br) no <Link href="/offer-agent" className="font-medium text-primary underline">Agente de Ofertas</Link> para trocar os exemplos por produtos reais com o seu link.</li>
          ) : null}
          <li>• Hashtags do Instagram como sinal de intenção: chegam numa próxima fase, pela API oficial da Meta, quando houver um app aprovado.</li>
        </ul>
      </section>

      <Dialog open={!!adsOpen} onOpenChange={(open) => { if (!open) setAdsOpen(null); }}>
        <DialogContent className="max-h-[90vh] overflow-y-auto rounded-3xl sm:max-w-2xl">
          {adsOpen ? (
            <>
              <DialogHeader>
                <DialogTitle className="pr-6 leading-6">{adsOpen.productName}</DialogTitle>
                <DialogDescription>
                  {adsOpen.price > 0 ? `${brl.format(adsOpen.price)} · ` : ""}
                  {adsOpen.provider === "template" ? "Modelo padrão (IA indisponível)" : "Escrito com IA"} · revise antes de publicar.
                  {adsOpen.kind === "demo" ? " Produto de exemplo: troque pelo real antes de usar." : ""}
                </DialogDescription>
              </DialogHeader>
              {adsOpen.affiliateUrl && adsOpen.kind !== "demo" ? (
                <p className="truncate rounded-xl bg-muted/60 px-3 py-2 text-xs text-muted-foreground">Link: {adsOpen.affiliateUrl}</p>
              ) : null}
              <AdsView result={adsOpen} />
            </>
          ) : null}
        </DialogContent>
      </Dialog>

      <Dialog open={!!form} onOpenChange={(open) => { if (!open) setForm(null); }}>
        <DialogContent className="max-h-[90vh] overflow-y-auto rounded-3xl sm:max-w-xl">
          {form ? (
            <>
              <DialogHeader>
                <DialogTitle>{form.id == null ? "Cadastrar infoproduto" : "Editar infoproduto"}</DialogTitle>
                <DialogDescription>Os anúncios usam só o que estiver aqui. Quanto mais completa a descrição, melhor a copy.</DialogDescription>
              </DialogHeader>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="info-platform">Plataforma</Label>
                  <select id="info-platform" value={form.platform} onChange={setField("platform")} className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-primary/20">
                    {PLATFORMS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
                  </select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="info-price">Preço (R$)</Label>
                  <Input id="info-price" inputMode="decimal" value={form.price} onChange={setField("price")} placeholder="97,00" />
                </div>
                <div className="space-y-2 sm:col-span-2">
                  <Label htmlFor="info-affiliate">Seu link de afiliado</Label>
                  <Input id="info-affiliate" value={form.affiliateUrl} onChange={setField("affiliateUrl")} placeholder="https://go.hotmart.com/..." autoComplete="off" />
                </div>
                <div className="space-y-2 sm:col-span-2">
                  <Label htmlFor="info-page">Página de vendas (opcional)</Label>
                  <div className="flex gap-2">
                    <Input id="info-page" value={form.salesPageUrl} onChange={setField("salesPageUrl")} placeholder="https://..." autoComplete="off" />
                    <Button type="button" variant="outline" className="shrink-0 rounded-full px-4" disabled={!form.salesPageUrl.trim() || inspecting} onClick={inspectPage}>
                      {inspecting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}Ler página
                    </Button>
                  </div>
                  <p className="text-xs text-muted-foreground">Lemos só o título, a descrição e a imagem de compartilhamento da página.</p>
                </div>
                <div className="space-y-2 sm:col-span-2">
                  <Label htmlFor="info-name">Nome do produto</Label>
                  <Input id="info-name" value={form.name} onChange={setField("name")} maxLength={140} />
                </div>
                <div className="space-y-2 sm:col-span-2">
                  <Label htmlFor="info-description">Descrição (o que a pessoa recebe)</Label>
                  <Textarea id="info-description" value={form.description} onChange={setField("description")} rows={4} maxLength={2000} placeholder="Formato, módulos, bônus, para quem é..." />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="info-commission">Comissão (%)</Label>
                  <Input id="info-commission" inputMode="decimal" value={form.commissionPercent} onChange={setField("commissionPercent")} placeholder="Ex: 50" />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="info-commission-value">ou comissão fixa (R$)</Label>
                  <Input id="info-commission-value" inputMode="decimal" value={form.commissionValue} onChange={setField("commissionValue")} placeholder="Opcional" />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="info-temperature">Temperatura (opcional)</Label>
                  <Input id="info-temperature" inputMode="numeric" value={form.temperature} onChange={setField("temperature")} placeholder="Ex: 85" />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="info-keywords">Palavras-chave do nicho</Label>
                  <Input id="info-keywords" value={form.keywords} onChange={setField("keywords")} placeholder="confeitaria, bolo de pote" />
                </div>
              </div>
              <DialogFooter className="gap-2">
                <Button variant="outline" className="rounded-full" onClick={() => setForm(null)}>Cancelar</Button>
                <Button className="rounded-full" disabled={savingInfo} onClick={saveInfo}>
                  {savingInfo ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}Salvar
                </Button>
              </DialogFooter>
            </>
          ) : null}
        </DialogContent>
      </Dialog>

      <Dialog open={!!deleting} onOpenChange={(open) => { if (!open) setDeleting(null); }}>
        <DialogContent className="rounded-3xl sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Excluir infoproduto?</DialogTitle>
            <DialogDescription>"{deleting?.name}" sai do radar. Os anúncios já gerados continuam no histórico.</DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button variant="outline" className="rounded-full" onClick={() => setDeleting(null)}>Cancelar</Button>
            <Button variant="destructive" className="rounded-full" onClick={confirmDelete}>Excluir</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
