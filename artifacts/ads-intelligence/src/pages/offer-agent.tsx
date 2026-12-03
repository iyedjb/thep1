import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Copy, Download, ExternalLink, Eye, Film, Loader2, Music, Send, ShoppingBag, Trash2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";

type Settings = {
  enabled: boolean;
  intervalHours: number;
  minDiscount: number;
  minSales: number;
  minRating: number;
  maxPostsPerRun: number;
  keywords: string[];
  shopeeAppId: string;
  hasShopeeSecret: boolean;
  telegramChatId: string;
  hasTelegramToken: boolean;
  telegramTokenMasked: string;
  vitrineEnabled: boolean;
  vitrineSlug: string;
  vitrineTitle: string;
  videoAuto: boolean;
  videoCta: string;
  lastRunAt: string | null;
  ready: { shopee: boolean; telegram: boolean; vitrine: boolean };
};

type VideoItem = { id: number; itemId: string; productName: string; status: "processing" | "ready" | "failed" | "expired"; error: string | null; createdAt: string };
type MusicItem = { id: number; name: string; mime: string; size: number; createdAt: string };

type PreviewOffer = {
  itemId: string;
  name: string;
  imageUrl?: string;
  price: number;
  originalPrice: number | null;
  discount: number;
  sales: number;
  rating: number;
  score: number;
  caption: string;
  postStatus?: "posted" | "failed";
  postError?: string;
};

type RunResult = {
  dryRun: boolean;
  source: "shopee" | "demo";
  found: number;
  selected: number;
  posted: number;
  failed: number;
  copyProvider: string;
  offers: PreviewOffer[];
};

type History = {
  runs: Array<{ id: number; trigger_type: string; source: string; status: string; found: number; selected: number; posted: number; error: string | null; started_at: string }>;
  posts: Array<{ id: number; product_name: string; price: number; discount: number; status: string; error: string | null; posted_at: string; affiliate_url: string }>;
};

type Form = {
  shopeeAppId: string;
  shopeeSecret: string;
  telegramBotToken: string;
  telegramChatId: string;
  minDiscount: string;
  minSales: string;
  minRating: string;
  maxPostsPerRun: string;
  intervalHours: string;
  keywords: string;
  vitrineSlug: string;
  vitrineTitle: string;
  videoCta: string;
};

const RUN_STATUS: Record<string, { label: string; dot: string }> = {
  success: { label: "Concluída", dot: "bg-emerald-500" },
  partial: { label: "Parcial", dot: "bg-amber-500" },
  error: { label: "Falhou", dot: "bg-rose-500" },
  running: { label: "Rodando", dot: "bg-blue-500" },
};

const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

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

function formatDate(value: string | null) {
  if (!value) return "Nunca";
  return new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" }).format(new Date(value));
}

// Captions are Telegram HTML built by the server; show them as plain text instead of injecting HTML.
function captionToText(caption: string) {
  return caption
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&");
}

function toForm(s: Settings): Form {
  return {
    shopeeAppId: s.shopeeAppId,
    shopeeSecret: "",
    telegramBotToken: "",
    telegramChatId: s.telegramChatId,
    minDiscount: String(s.minDiscount),
    minSales: String(s.minSales),
    minRating: String(s.minRating),
    maxPostsPerRun: String(s.maxPostsPerRun),
    intervalHours: String(s.intervalHours),
    keywords: s.keywords.join(", "),
    vitrineSlug: s.vitrineSlug,
    vitrineTitle: s.vitrineTitle,
    videoCta: s.videoCta,
  };
}

function StatusDot({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span className="inline-flex items-center gap-2 text-sm text-foreground">
      <span className={`h-2 w-2 rounded-full ${ok ? "bg-emerald-500" : "bg-muted-foreground/40"}`} />
      {label}
    </span>
  );
}

export default function OfferAgentPage() {
  const { toast } = useToast();
  const settings = useQuery<Settings>({ queryKey: ["offer-agent-settings"], queryFn: () => request("/api/offer-agent/settings") });
  const history = useQuery<History>({ queryKey: ["offer-agent-history"], queryFn: () => request("/api/offer-agent/history") });
  const [form, setForm] = useState<Form | null>(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [running, setRunning] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [result, setResult] = useState<RunResult | null>(null);
  const [videoStarting, setVideoStarting] = useState<string | null>(null);
  const [uploadingMusic, setUploadingMusic] = useState(false);
  const videos = useQuery<VideoItem[]>({
    queryKey: ["offer-agent-videos"],
    queryFn: () => request("/api/offer-agent/videos"),
    // Renders run in the background on the server; poll only while one is in progress.
    refetchInterval: (query) => (query.state.data?.some((v) => v.status === "processing") ? 4000 : false),
  });
  const music = useQuery<MusicItem[]>({ queryKey: ["offer-agent-music"], queryFn: () => request("/api/offer-agent/music") });

  useEffect(() => {
    if (settings.data && !form) setForm(toForm(settings.data));
  }, [settings.data, form]);

  async function generateVideo(offer: PreviewOffer) {
    setVideoStarting(offer.itemId);
    try {
      await request("/api/offer-agent/videos", { method: "POST", body: JSON.stringify({ offer }) });
      await videos.refetch();
      toast({ title: "Gerando o vídeo", description: "Leva cerca de 30 segundos. Ele aparece na seção Vídeos." });
    } catch (err: any) {
      toast({ title: "Não foi possível gerar o vídeo", description: err.message, variant: "destructive" });
    } finally {
      setVideoStarting(null);
    }
  }

  // The download needs the auth header, so it goes through fetch + a temporary object URL.
  async function downloadVideo(video: VideoItem) {
    try {
      const response = await fetch(`/api/offer-agent/videos/${video.id}/file`, { headers: authHeaders() });
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || "Vídeo indisponível.");
      const blob = await response.blob();
      const match = /filename="([^"]+)"/.exec(response.headers.get("content-disposition") || "");
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = match?.[1] || `oferta-${video.id}.mp4`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (err: any) {
      toast({ title: "Não foi possível baixar", description: err.message, variant: "destructive" });
      videos.refetch();
    }
  }

  async function deleteVideo(video: VideoItem) {
    try {
      await request(`/api/offer-agent/videos/${video.id}`, { method: "DELETE" });
      videos.refetch();
    } catch (err: any) {
      toast({ title: "Não foi possível excluir", description: err.message, variant: "destructive" });
    }
  }

  async function uploadMusic(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) {
      toast({ title: "Arquivo grande demais", description: "A trilha pode ter no máximo 8 MB.", variant: "destructive" });
      return;
    }
    setUploadingMusic(true);
    try {
      const dataBase64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(new Error("Não foi possível ler o arquivo."));
        reader.readAsDataURL(file);
      });
      await request("/api/offer-agent/music", { method: "POST", body: JSON.stringify({ name: file.name.replace(/\.[^.]+$/, ""), dataBase64 }) });
      music.refetch();
      toast({ title: "Trilha adicionada" });
    } catch (err: any) {
      toast({ title: "Não foi possível enviar a trilha", description: err.message, variant: "destructive" });
    } finally {
      setUploadingMusic(false);
    }
  }

  async function removeMusic(item: MusicItem) {
    try {
      await request(`/api/offer-agent/music/${item.id}`, { method: "DELETE" });
      music.refetch();
    } catch (err: any) {
      toast({ title: "Não foi possível remover", description: err.message, variant: "destructive" });
    }
  }

  const s = settings.data;
  const set = (key: keyof Form) => (event: React.ChangeEvent<HTMLInputElement>) =>
    setForm((prev) => (prev ? { ...prev, [key]: event.target.value } : prev));

  async function save(extra: Record<string, unknown> = {}) {
    if (!form) return;
    setSaving(true);
    try {
      const updated = await request<Settings>("/api/offer-agent/settings", {
        method: "PUT",
        body: JSON.stringify({
          ...form,
          minDiscount: Number(form.minDiscount),
          minSales: Number(form.minSales),
          minRating: Number(form.minRating.replace(",", ".")),
          maxPostsPerRun: Number(form.maxPostsPerRun),
          intervalHours: Number(form.intervalHours),
          ...extra,
        }),
      });
      settings.refetch();
      setForm(toForm(updated));
      toast({ title: "Configurações salvas" });
    } catch (err: any) {
      toast({ title: "Não foi possível salvar", description: err.message, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  }

  async function testTelegram() {
    setTesting(true);
    try {
      const info = await request<{ botUsername: string; chatTitle: string }>("/api/offer-agent/telegram/test", { method: "POST" });
      toast({ title: "Mensagem de teste enviada", description: `@${info.botUsername} → ${info.chatTitle}` });
    } catch (err: any) {
      toast({ title: "Teste do Telegram falhou", description: err.message, variant: "destructive" });
    } finally {
      setTesting(false);
    }
  }

  async function preview() {
    setPreviewing(true);
    try {
      setResult(await request<RunResult>("/api/offer-agent/preview", { method: "POST" }));
    } catch (err: any) {
      toast({ title: "Não foi possível gerar a prévia", description: err.message, variant: "destructive" });
    } finally {
      setPreviewing(false);
    }
  }

  async function runNow() {
    setConfirmOpen(false);
    setRunning(true);
    try {
      const run = await request<RunResult>("/api/offer-agent/run", { method: "POST" });
      setResult(run);
      history.refetch();
      settings.refetch();
      toast({ title: `${run.posted} oferta(s) publicada(s)`, description: run.failed ? `${run.failed} falharam — veja o histórico.` : undefined });
    } catch (err: any) {
      toast({ title: "Não foi possível publicar", description: err.message, variant: "destructive" });
    } finally {
      setRunning(false);
    }
  }

  const ready = !!(s?.ready.shopee && (s?.ready.telegram || s?.ready.vitrine));
  const vitrineUrl = s?.vitrineSlug ? `${window.location.origin}/ofertas/${s.vitrineSlug}` : "";
  const destinations = [s?.ready.vitrine ? "na vitrine" : "", s?.ready.telegram ? `no Telegram (${s?.telegramChatId})` : ""].filter(Boolean).join(" e ");

  async function copyVitrineUrl() {
    try {
      await navigator.clipboard.writeText(vitrineUrl);
      toast({ title: "Link da vitrine copiado", description: "Cole na bio do seu Instagram." });
    } catch {
      toast({ title: "Não foi possível copiar", description: vitrineUrl, variant: "destructive" });
    }
  }

  return (
    <div className="mx-auto w-full max-w-5xl px-6 py-12 lg:px-10 lg:py-16">
      <header className="border-b border-border pb-9">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-primary">Automação</p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight text-foreground">Agente de Ofertas</h1>
        <p className="mt-3 max-w-2xl text-sm leading-6 text-muted-foreground">
          Busca os produtos mais vendidos da Shopee, filtra os melhores descontos, gera seu link de afiliado, escreve a
          chamada com IA e publica na sua vitrine (link na bio) e no seu canal do Telegram.
        </p>
        {s ? (
          <div className="mt-6 flex flex-wrap gap-x-6 gap-y-2">
            <StatusDot ok={s.ready.shopee} label={s.ready.shopee ? "Shopee conectada" : "Shopee não configurada"} />
            <StatusDot ok={s.ready.telegram} label={s.ready.telegram ? "Telegram conectado" : "Telegram não configurado"} />
            <StatusDot ok={s.ready.vitrine} label={s.ready.vitrine ? "Vitrine no ar" : "Vitrine desativada"} />
            <StatusDot ok={s.enabled} label={s.enabled ? `Agendamento a cada ${s.intervalHours}h` : "Agendamento desligado"} />
          </div>
        ) : null}
      </header>

      {settings.isLoading || !form || !s ? (
        <div className="space-y-4 py-10"><Skeleton className="h-10 w-72 rounded-full" /><Skeleton className="h-40 w-full rounded-xl" /></div>
      ) : (
        <>
          <section className="grid gap-8 border-b border-border py-9 md:grid-cols-[220px_1fr]">
            <div>
              <h2 className="text-base font-semibold text-foreground">Shopee</h2>
              <p className="mt-2 text-xs leading-5 text-muted-foreground">
                Credenciais da Open API de afiliados. Peça acesso no painel em affiliate.shopee.com.br depois de aprovado no programa.
              </p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="shopee-app-id">AppID</Label>
                <Input id="shopee-app-id" value={form.shopeeAppId} onChange={set("shopeeAppId")} placeholder="Ex: 18312345678" autoComplete="off" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="shopee-secret">Secret</Label>
                <Input id="shopee-secret" type="password" value={form.shopeeSecret} onChange={set("shopeeSecret")} placeholder={s.hasShopeeSecret ? "Salvo — deixe em branco para manter" : "Cole o Secret"} autoComplete="new-password" />
              </div>
              {s.ready.shopee ? (
                <div className="sm:col-span-2">
                  <Button type="button" variant="outline" className="rounded-full px-5" disabled={saving} onClick={() => save({ removeShopee: true, enabled: false })}>Remover credenciais</Button>
                </div>
              ) : null}
            </div>
          </section>

          <section className="grid gap-8 border-b border-border py-9 md:grid-cols-[220px_1fr]">
            <div>
              <h2 className="text-base font-semibold text-foreground">Telegram</h2>
              <p className="mt-2 text-xs leading-5 text-muted-foreground">
                Crie o bot no @BotFather (comando /newbot) e adicione-o como administrador do seu canal ou grupo de ofertas.
              </p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="telegram-token">Token do bot</Label>
                <Input id="telegram-token" type="password" value={form.telegramBotToken} onChange={set("telegramBotToken")} placeholder={s.hasTelegramToken ? `Salvo (${s.telegramTokenMasked})` : "123456789:AAF..."} autoComplete="new-password" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="telegram-chat">Canal ou grupo</Label>
                <Input id="telegram-chat" value={form.telegramChatId} onChange={set("telegramChatId")} placeholder="@meucanal ou -1001234567890" autoComplete="off" />
              </div>
              <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
                <Button type="button" variant="outline" className="rounded-full px-5" disabled={!s.ready.telegram || testing} onClick={testTelegram}>
                  {testing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}
                  Enviar mensagem de teste
                </Button>
                {s.ready.telegram ? (
                  <Button type="button" variant="ghost" className="rounded-full px-4" disabled={saving} onClick={() => save({ removeTelegram: true, enabled: false })}>Remover</Button>
                ) : (
                  <p className="text-xs text-muted-foreground">Salve o token e o canal para poder testar.</p>
                )}
              </div>
            </div>
          </section>

          <section className="grid gap-8 border-b border-border py-9 md:grid-cols-[220px_1fr]">
            <div>
              <h2 className="text-base font-semibold text-foreground">Vitrine (link na bio)</h2>
              <p className="mt-2 text-xs leading-5 text-muted-foreground">
                Página pública que se atualiza sozinha com as ofertas publicadas nos últimos 7 dias, cada uma com o seu link de afiliado. Coloque o endereço na bio do Instagram.
              </p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="vitrine-slug">Endereço</Label>
                <div className="flex items-center overflow-hidden rounded-md border border-input bg-background focus-within:ring-2 focus-within:ring-primary/20">
                  <span className="shrink-0 pl-3 text-xs text-muted-foreground">/ofertas/</span>
                  <input id="vitrine-slug" value={form.vitrineSlug} onChange={set("vitrineSlug")} placeholder="ofertas-do-dia" autoComplete="off" className="h-9 min-w-0 flex-1 bg-transparent px-1 text-sm outline-none" />
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="vitrine-title">Título da página (opcional)</Label>
                <Input id="vitrine-title" value={form.vitrineTitle} onChange={set("vitrineTitle")} placeholder="Ex: Achadinhos da Semana" maxLength={60} />
              </div>
              <div className="flex flex-wrap items-center gap-4 sm:col-span-2">
                <div className="flex items-center gap-3">
                  <Switch
                    id="vitrine-enabled"
                    checked={s.vitrineEnabled}
                    disabled={saving || (!s.vitrineEnabled && !form.vitrineSlug.trim())}
                    onCheckedChange={(checked) => save({ vitrineEnabled: checked })}
                  />
                  <Label htmlFor="vitrine-enabled" className="text-sm">Vitrine no ar</Label>
                </div>
                {s.ready.vitrine && vitrineUrl ? (
                  <>
                    <Button asChild variant="outline" className="rounded-full px-5">
                      <a href={vitrineUrl} target="_blank" rel="noopener noreferrer"><ExternalLink className="mr-2 h-4 w-4" />Abrir vitrine</a>
                    </Button>
                    <Button type="button" variant="ghost" className="rounded-full px-4" onClick={copyVitrineUrl}>
                      <Copy className="mr-2 h-4 w-4" />Copiar link
                    </Button>
                  </>
                ) : (
                  <p className="text-xs text-muted-foreground">Escolha o endereço e ative para gerar o link.</p>
                )}
              </div>
            </div>
          </section>

          <section className="grid gap-8 border-b border-border py-9 md:grid-cols-[220px_1fr]">
            <div>
              <h2 className="text-base font-semibold text-foreground">Filtros</h2>
              <p className="mt-2 text-xs leading-5 text-muted-foreground">Só entram ofertas que passam em todos os critérios. A mesma oferta não é repetida por 72h.</p>
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="space-y-2"><Label htmlFor="min-discount">Desconto mínimo (%)</Label><Input id="min-discount" inputMode="numeric" value={form.minDiscount} onChange={set("minDiscount")} /></div>
              <div className="space-y-2"><Label htmlFor="min-sales">Vendas no mês (mín.)</Label><Input id="min-sales" inputMode="numeric" value={form.minSales} onChange={set("minSales")} /></div>
              <div className="space-y-2"><Label htmlFor="min-rating">Nota mínima (0–5)</Label><Input id="min-rating" inputMode="decimal" value={form.minRating} onChange={set("minRating")} /></div>
              <div className="space-y-2"><Label htmlFor="max-posts">Ofertas por ciclo</Label><Input id="max-posts" inputMode="numeric" value={form.maxPostsPerRun} onChange={set("maxPostsPerRun")} /></div>
              <div className="space-y-2"><Label htmlFor="interval">Intervalo (horas)</Label><Input id="interval" inputMode="numeric" value={form.intervalHours} onChange={set("intervalHours")} /></div>
              <div className="space-y-2 sm:col-span-3">
                <Label htmlFor="keywords">Palavras-chave (opcional, até 5, separadas por vírgula)</Label>
                <Input id="keywords" value={form.keywords} onChange={set("keywords")} placeholder="Ex: fone bluetooth, air fryer, smartwatch" />
              </div>
            </div>
          </section>

          <section className="flex flex-wrap items-center justify-between gap-5 border-b border-border py-9">
            <div className="flex items-center gap-4">
              <Switch
                id="offer-agent-enabled"
                checked={s.enabled}
                disabled={saving || (!ready && !s.enabled)}
                onCheckedChange={(checked) => save({ enabled: checked })}
              />
              <div>
                <Label htmlFor="offer-agent-enabled" className="text-sm font-semibold">Publicar automaticamente</Label>
                <p className="mt-1 text-xs text-muted-foreground">
                  {ready ? `Última execução: ${formatDate(s.lastRunAt)}` : "Disponível depois de configurar a Shopee e ativar a vitrine ou o Telegram."}
                </p>
              </div>
            </div>
            <Button className="rounded-full px-6" disabled={saving} onClick={() => save()}>
              {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              Salvar configurações
            </Button>
          </section>

          <section className="border-b border-border py-9">
            <div className="flex flex-wrap items-start justify-between gap-5">
              <div>
                <h2 className="text-xl font-semibold text-foreground">Pré-visualizar</h2>
                <p className="mt-1 max-w-xl text-sm text-muted-foreground">Roda a busca, os filtros e a IA sem publicar nada. Salve as configurações antes para usar os filtros novos.</p>
              </div>
              <div className="flex flex-wrap gap-3">
                <Button variant="outline" className="rounded-full px-5" disabled={previewing || running} onClick={preview}>
                  {previewing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Eye className="mr-2 h-4 w-4" />}
                  Pré-visualizar ofertas
                </Button>
                <Button className="rounded-full px-5" disabled={!ready || running || previewing} onClick={() => setConfirmOpen(true)}>
                  {running ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}
                  Publicar agora
                </Button>
              </div>
            </div>

            {result ? (
              <div className="mt-7">
                {result.source === "demo" ? (
                  <p className="mb-5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-800">
                    Modo exemplo: como a Shopee ainda não está configurada, a prévia usa produtos fictícios. Nada foi publicado.
                  </p>
                ) : null}
                <p className="text-xs uppercase tracking-wider text-muted-foreground">
                  {result.found} encontrados · {result.selected} selecionados
                  {!result.dryRun ? ` · ${result.posted} publicados` : ""} · copy: {result.copyProvider === "template" ? "modelo padrão" : "IA"}
                </p>
                {result.offers.length === 0 ? (
                  <p className="mt-4 text-sm text-muted-foreground">Nenhuma oferta passou nos filtros. Tente reduzir o desconto, as vendas ou a nota mínima.</p>
                ) : (
                  <div className="mt-4 grid gap-4 md:grid-cols-2">
                    {result.offers.map((offer) => (
                      <article key={offer.itemId} className="rounded-2xl border border-border bg-background p-5">
                        <div className="flex items-start justify-between gap-3">
                          <ShoppingBag className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                          <p className="flex-1 text-sm font-semibold leading-5 text-foreground">{offer.name}</p>
                          <span className="shrink-0 text-xs font-semibold text-primary">score {offer.score}</span>
                        </div>
                        <p className="mt-2 text-xs text-muted-foreground">
                          {brl.format(offer.price)} · {offer.discount}% OFF · {offer.sales} vendas · nota {offer.rating}
                        </p>
                        <pre className="mt-4 whitespace-pre-wrap rounded-xl bg-muted/50 p-4 font-sans text-[13px] leading-5 text-foreground">{captionToText(offer.caption)}</pre>
                        {offer.postStatus ? (
                          <p className={`mt-3 text-xs font-medium ${offer.postStatus === "posted" ? "text-emerald-600" : "text-rose-600"}`}>
                            {offer.postStatus === "posted" ? (offer.postError ? `Publicado (Telegram falhou: ${offer.postError})` : "Publicado") : `Falhou: ${offer.postError}`}
                          </p>
                        ) : null}
                        <Button type="button" variant="outline" size="sm" className="mt-4 rounded-full px-4" disabled={videoStarting === offer.itemId} onClick={() => generateVideo(offer)}>
                          {videoStarting === offer.itemId ? <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" /> : <Film className="mr-2 h-3.5 w-3.5" />}
                          Gerar vídeo
                        </Button>
                      </article>
                    ))}
                  </div>
                )}
              </div>
            ) : null}
          </section>

          <section className="grid gap-8 border-b border-border py-9 md:grid-cols-[220px_1fr]">
            <div>
              <h2 className="text-base font-semibold text-foreground">Vídeos (Reels/TikTok)</h2>
              <p className="mt-2 text-xs leading-5 text-muted-foreground">
                Vídeo vertical de 10 s por oferta: foto do produto com zoom suave, preço, desconto e sua chamada. Use "Gerar vídeo" na prévia ou ative a geração automática. Baixe e poste no Instagram e no TikTok.
              </p>
            </div>
            <div className="space-y-7">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="video-cta">Chamada no vídeo</Label>
                  <Input id="video-cta" value={form.videoCta} onChange={set("videoCta")} placeholder="Link na bio" maxLength={40} />
                  <p className="text-xs text-muted-foreground">Salve as configurações para aplicar nos próximos vídeos.</p>
                </div>
                <div className="flex items-start gap-3 pt-7">
                  <Switch id="video-auto" checked={s.videoAuto} disabled={saving} onCheckedChange={(checked) => save({ videoAuto: checked })} />
                  <Label htmlFor="video-auto" className="text-sm leading-5">Gerar vídeo automaticamente para cada oferta publicada</Label>
                </div>
              </div>

              <div>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-sm font-semibold text-foreground">Trilhas livres de direitos</p>
                  <Button asChild variant="outline" size="sm" className="rounded-full px-4" disabled={uploadingMusic || (music.data?.length ?? 0) >= 5}>
                    <label className="cursor-pointer">
                      {uploadingMusic ? <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" /> : <Upload className="mr-2 h-3.5 w-3.5" />}
                      Enviar trilha
                      <input type="file" accept=".mp3,.m4a,.ogg,audio/mpeg,audio/mp4,audio/ogg" className="sr-only" onChange={uploadMusic} disabled={uploadingMusic || (music.data?.length ?? 0) >= 5} />
                    </label>
                  </Button>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">MP3, M4A ou OGG, até 8 MB, no máximo 5. Cada vídeo usa uma trilha sorteada; sem trilha, o vídeo sai sem som. Use só músicas que você tem direito de usar.</p>
                {music.data && music.data.length > 0 ? (
                  <ul className="mt-3 divide-y divide-border border-y border-border">
                    {music.data.map((item) => (
                      <li key={item.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                        <span className="inline-flex min-w-0 items-center gap-2 text-foreground"><Music className="h-4 w-4 shrink-0 text-primary" /><span className="truncate">{item.name}</span></span>
                        <span className="flex shrink-0 items-center gap-3 text-xs text-muted-foreground">
                          {(item.size / 1024 / 1024).toFixed(1)} MB
                          <Button type="button" variant="ghost" size="icon" className="h-8 w-8" aria-label={`Remover ${item.name}`} onClick={() => removeMusic(item)}><Trash2 className="h-4 w-4" /></Button>
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>

              <div>
                <p className="text-sm font-semibold text-foreground">Vídeos gerados</p>
                {!videos.data || videos.data.length === 0 ? (
                  <p className="mt-2 text-xs text-muted-foreground">Nenhum vídeo ainda. Gere uma prévia e clique em "Gerar vídeo" numa oferta.</p>
                ) : (
                  <ul className="mt-3 divide-y divide-border border-y border-border">
                    {videos.data.map((video) => (
                      <li key={video.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm">
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium text-foreground">{video.productName}</span>
                          <span className="text-xs text-muted-foreground">
                            {video.status === "processing" ? "Gerando…" : video.status === "ready" ? `Pronto · ${formatDate(video.createdAt)}` : video.error}
                          </span>
                        </span>
                        <span className="flex shrink-0 items-center gap-1">
                          {video.status === "processing" ? <Loader2 className="h-4 w-4 animate-spin text-primary" /> : null}
                          {video.status === "ready" ? (
                            <Button type="button" size="sm" className="rounded-full px-4" onClick={() => downloadVideo(video)}>
                              <Download className="mr-2 h-3.5 w-3.5" />Baixar
                            </Button>
                          ) : null}
                          {video.status !== "processing" ? (
                            <Button type="button" variant="ghost" size="icon" className="h-8 w-8" aria-label="Excluir vídeo" onClick={() => deleteVideo(video)}><Trash2 className="h-4 w-4" /></Button>
                          ) : null}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </section>

          <section className="py-9">
            <h2 className="text-xl font-semibold text-foreground">Histórico</h2>
            {history.isLoading ? (
              <Skeleton className="mt-5 h-24 w-full rounded-xl" />
            ) : !history.data || history.data.runs.length === 0 ? (
              <p className="mt-3 text-sm text-muted-foreground">Nenhuma publicação ainda. As prévias não aparecem aqui.</p>
            ) : (
              <div className="mt-5 divide-y divide-border border-y border-border">
                {history.data.runs.map((run) => {
                  const status = RUN_STATUS[run.status] || RUN_STATUS.running;
                  return (
                    <div key={run.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                      <span className="inline-flex items-center gap-2 font-medium text-foreground">
                        <span className={`h-2 w-2 rounded-full ${status.dot}`} /> {status.label}
                      </span>
                      <span className="text-muted-foreground">{run.trigger_type === "schedule" ? "Automática" : "Manual"} · {formatDate(run.started_at)}</span>
                      <span className="text-muted-foreground">{run.posted}/{run.selected} publicadas</span>
                      {run.error ? <span className="w-full text-xs text-rose-600">{run.error}</span> : null}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </>
      )}

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent className="rounded-3xl sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Publicar agora?</DialogTitle>
            <DialogDescription>
              O agente vai buscar ofertas na Shopee e publicar até {s?.maxPostsPerRun ?? 3} {destinations || "nos destinos configurados"}.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button variant="outline" className="rounded-full" onClick={() => setConfirmOpen(false)}>Cancelar</Button>
            <Button className="rounded-full" onClick={runNow}>Publicar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
