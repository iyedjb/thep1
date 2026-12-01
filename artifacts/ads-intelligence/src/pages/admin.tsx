import { FormEvent, useEffect, useMemo, useState } from "react";
import { useLocation } from "wouter";
import { Area, AreaChart, CartesianGrid, Cell, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ClipboardList, CreditCard, LayoutDashboard, Menu, ShieldCheck, Users, WalletCards, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { useToast } from "@/hooks/use-toast";

type Permission = "dashboard.view" | "clients.view" | "clients.manage" | "cashbox.view" | "cashbox.manage" | "payments.view" | "audit.view" | "access.manage";
type Section = "dashboard" | "clients" | "cashbox" | "payments" | "activities" | "access";
type AdminSession = { id: number; name: string; email: string; roleName: string; isOwner: boolean; permissions: Permission[] };
type Client = { id: number; name: string; email: string; subscription_tier: string; subscription_status: string; account_status: string; subscription_expires_at?: string; created_at: string; approved_payments: number; admin_role?: string | null; admin_active?: boolean | null; admin_is_owner?: boolean; admin_invite_pending?: boolean };
type InvitationResponse = { emailSent: boolean; inviteUrl?: string; invitation: { email: string; roleName: string } };
type Payment = { id: number; user_name?: string; user_email?: string; status: string; transaction_amount: number; plan_tier: string; billing_cycle: string; payment_method_id?: string; created_at: string };
type Message = { id: number; sender_type: "user" | "admin"; content: string; created_at: string };
type ClientDetail = { user: Client; payments: Payment[]; chat: { id: number; status: string } | null; messages: Message[] };
type AdminAccount = AdminSession & { active: boolean; createdAt?: string };
type AdminRole = { key: string; name: string; description: string; permissions: Permission[] };
type AdminInvitation = { id: number; email: string; roleKey: string; roleName: string; permissions: Permission[]; expiresAt: string; createdAt: string };
type CashMovement = { id: string; source: "payment" | "manual"; movement_type: "entry" | "exit"; amount: number; description: string; category?: string; payment_method?: string; movement_date: string };
type AuditLog = { id: number; adminName: string; adminEmail: string; action: string; targetType?: string; targetId?: string; details: Record<string, any>; createdAt: string };

const nav: Array<{ id: Section; label: string; permission: Permission; icon: LucideIcon }> = [
  { id: "dashboard", label: "Dashboard", permission: "dashboard.view", icon: LayoutDashboard },
  { id: "clients", label: "Clientes", permission: "clients.view", icon: Users },
  { id: "cashbox", label: "Caixa", permission: "cashbox.view", icon: WalletCards },
  { id: "payments", label: "Pagamentos", permission: "payments.view", icon: CreditCard },
  { id: "activities", label: "Atividades", permission: "audit.view", icon: ClipboardList },
  { id: "access", label: "Acessos", permission: "access.manage", icon: ShieldCheck },
];
const permissionLabels: Array<{ id: Permission; label: string }> = [
  { id: "dashboard.view", label: "Visualizar dashboard" },
  { id: "clients.view", label: "Visualizar clientes e conversas" },
  { id: "clients.manage", label: "Editar clientes e responder conversas" },
  { id: "cashbox.view", label: "Visualizar o caixa" },
  { id: "cashbox.manage", label: "Registrar entradas e saídas" },
  { id: "payments.view", label: "Visualizar checkouts e relatórios" },
  { id: "audit.view", label: "Visualizar histórico de atividades" },
];

async function adminApi(path: string, init?: RequestInit) {
  const token = localStorage.getItem("admin_token");
  const response = await fetch(path, { ...init, headers: { ...(init?.body ? { "Content-Type": "application/json" } : {}), ...(init?.headers || {}), Authorization: `Bearer ${token || ""}` } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Não foi possível concluir esta ação.");
  return data;
}
function formatMoney(value: number) { return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(Number(value || 0)); }
function formatDate(value?: string) {
  if (!value) return "—";
  const dateOnly = String(value).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateOnly) return `${dateOnly[3]}/${dateOnly[2]}/${dateOnly[1]}`;
  return new Date(value).toLocaleDateString("pt-BR");
}
function databaseDate(value: string) { return new Date(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value) ? value.replace(" ", "T") + "Z" : value); }
function formatDateTime(value: string) { return new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZoneName: "short" }).format(databaseDate(value)); }
function planName(value: string) { return ({ free: "Gratuito", starter: "Essencial", pro: "Profissional", enterprise: "Escala" } as Record<string, string>)[value] || value; }
const actionLabels: Record<string, string> = {
  "admin.login": "Entrou no painel", "admin.owner.created": "Criou o acesso proprietário", "admin.access.invited": "Enviou um convite administrativo", "admin.access.accepted": "Aceitou um convite administrativo", "admin.access.created": "Criou um acesso administrativo", "admin.access.status.updated": "Alterou o status de um acesso", "admin.access.deleted": "Excluiu um acesso administrativo",
  "client.created": "Criou um cliente", "client.plan.updated": "Alterou o plano de um cliente", "client.status.updated": "Alterou o status de um cliente", "client.deleted": "Excluiu um cliente",
  "cashbox.movement.created": "Registrou um movimento no caixa", "cashbox.movement.deleted": "Excluiu um movimento do caixa", "support.reply.sent": "Respondeu uma conversa", "support.status.updated": "Alterou uma conversa",
};
function actionLabel(log: AuditLog) { return actionLabels[log.action] || log.action; }
function actionDetail(log: AuditLog) {
  const detail = log.details || {};
  const target = detail.targetName ? `${detail.targetName}${detail.targetEmail ? ` · ${detail.targetEmail}` : ""}` : "";
  if (log.action === "client.plan.updated") return `${target ? `${target} · ` : ""}Plano: ${planName(detail.planTier || "")}`;
  if (log.action === "client.status.updated") return `${target ? `${target} · ` : ""}Status: ${{ active: "Ativo", paused: "Pausado", banned: "Bloqueado" }[detail.status as "active" | "paused" | "banned"] || detail.status || "—"}`;
  if (log.action === "client.created") return `${detail.name || "Cliente"} · ${planName(detail.planTier || "free")}`;
  if (log.action === "client.deleted") return target || `Cliente #${log.targetId || "—"}`;
  if (log.action === "cashbox.movement.created") return `${detail.movementType === "exit" ? "Saída" : "Entrada"} · ${formatMoney(detail.amount)} · ${detail.description || ""}`;
  if (log.action === "cashbox.movement.deleted" && detail.amount) return `${detail.movementType === "exit" ? "Saída" : "Entrada"} · ${formatMoney(detail.amount)} · ${detail.description || ""}`;
  if (log.action.startsWith("admin.access.")) return detail.targetName || detail.roleName || `Acesso #${log.targetId || "—"}`;
  return log.targetId ? `${log.targetType || "Registro"} #${log.targetId}` : "Ação administrativa";
}

async function downloadPaymentPdf(payments: Payment[], summary: any) {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  doc.setFillColor(0, 166, 251); doc.rect(0, 0, 210, 7, "F");
  doc.setTextColor(15, 23, 42); doc.setFont("helvetica", "bold"); doc.setFontSize(20); doc.text("Clic Lab", 16, 24);
  doc.setFontSize(12); doc.text("Relatório de pagamentos", 16, 33);
  doc.setFont("helvetica", "normal"); doc.setTextColor(100, 116, 139); doc.setFontSize(9); doc.text(`Gerado em ${new Date().toLocaleString("pt-BR")}`, 16, 40);
  doc.setTextColor(15, 23, 42); doc.setFont("helvetica", "bold"); doc.setFontSize(11); doc.text("Receita aprovada", 16, 55); doc.text("Aprovados", 82, 55); doc.text("Pendentes", 143, 55);
  doc.setFontSize(14); doc.text(formatMoney(summary.approvedRevenue), 16, 64); doc.text(String(summary.approvedCount), 82, 64); doc.text(String(summary.pendingCount), 143, 64);
  autoTable(doc, { startY: 75, head: [["Data", "Cliente", "Plano", "Método", "Status", "Valor"]], body: payments.map((item) => [formatDate(item.created_at), item.user_name || item.user_email || "Cliente", planName(item.plan_tier), item.payment_method_id || "—", item.status, formatMoney(item.transaction_amount)]), styles: { font: "helvetica", fontSize: 8, cellPadding: 3, textColor: [51, 65, 85], lineColor: [226, 232, 240], lineWidth: 0.15 }, headStyles: { fillColor: [0, 166, 251], textColor: [255, 255, 255], fontStyle: "bold" }, alternateRowStyles: { fillColor: [248, 250, 252] }, margin: { left: 16, right: 16 }, didDrawPage: ({ pageNumber }) => { doc.setFontSize(8); doc.setTextColor(148, 163, 184); doc.text(`Clic Lab · Página ${pageNumber}`, 16, 290); } });
  doc.save(`pagamentos-${new Date().toISOString().slice(0, 10)}.pdf`);
}

async function downloadCashboxPdf(cashbox: any) {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  doc.setFillColor(0, 166, 251); doc.rect(0, 0, 210, 7, "F"); doc.setTextColor(15, 23, 42); doc.setFont("helvetica", "bold"); doc.setFontSize(20); doc.text("Clic Lab", 16, 24); doc.setFontSize(12); doc.text("Relatório de caixa", 16, 33); doc.setFont("helvetica", "normal"); doc.setTextColor(100, 116, 139); doc.setFontSize(9); doc.text(`Gerado em ${new Date().toLocaleString("pt-BR")}`, 16, 40);
  doc.setTextColor(15, 23, 42); doc.setFont("helvetica", "bold"); doc.setFontSize(10); doc.text("ENTRADAS", 16, 54); doc.text("SAÍDAS", 82, 54); doc.text("SALDO FINAL", 143, 54); doc.setFontSize(14); doc.text(formatMoney(cashbox.summary.entries), 16, 63); doc.text(formatMoney(cashbox.summary.exits), 82, 63); doc.text(formatMoney(cashbox.summary.balance), 143, 63);
  autoTable(doc, { startY: 75, head: [["Data", "Movimentação", "Tipo", "Método", "Valor"]], body: cashbox.movements.map((item: CashMovement) => [formatDate(item.movement_date), item.description, item.movement_type === "entry" ? "Entrada" : "Saída", item.payment_method || "—", `${item.movement_type === "entry" ? "+" : "-"}${formatMoney(item.amount)}`]), styles: { font: "helvetica", fontSize: 8, cellPadding: 3, lineColor: [226, 232, 240], lineWidth: 0.15 }, headStyles: { fillColor: [0, 166, 251], textColor: 255 }, alternateRowStyles: { fillColor: [248, 250, 252] }, margin: { left: 16, right: 16 }, didDrawPage: ({ pageNumber }) => { doc.setFontSize(8); doc.setTextColor(148, 163, 184); doc.text(`Clic Lab · Caixa · Página ${pageNumber}`, 16, 290); } });
  doc.save(`caixa-${new Date().toISOString().slice(0, 10)}.pdf`);
}

async function downloadAuditPdf(logs: AuditLog[], rangeLabel: string) {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const doc = new jsPDF({ unit: "mm", format: "a4", orientation: "landscape" });
  doc.setFillColor(0, 166, 251); doc.rect(0, 0, 297, 7, "F"); doc.setTextColor(15, 23, 42); doc.setFont("helvetica", "bold"); doc.setFontSize(20); doc.text("Clic Lab", 16, 24); doc.setFontSize(12); doc.text("Relatório de atividades administrativas", 16, 33); doc.setFont("helvetica", "normal"); doc.setTextColor(100, 116, 139); doc.setFontSize(9); doc.text(`${rangeLabel} · Gerado em ${new Date().toLocaleString("pt-BR")}`, 16, 40);
  autoTable(doc, { startY: 50, head: [["Data e hora", "Administrador", "Ação", "Detalhes"]], body: logs.map((log) => [formatDateTime(log.createdAt), `${log.adminName}\n${log.adminEmail}`, actionLabel(log), actionDetail(log)]), styles: { font: "helvetica", fontSize: 8, cellPadding: 3, lineColor: [226, 232, 240], lineWidth: 0.15 }, headStyles: { fillColor: [0, 166, 251], textColor: 255 }, alternateRowStyles: { fillColor: [248, 250, 252] }, margin: { left: 16, right: 16 }, didDrawPage: ({ pageNumber }) => { doc.setFontSize(8); doc.setTextColor(148, 163, 184); doc.text(`Clic Lab · Auditoria permanente · Página ${pageNumber}`, 16, 202); } });
  doc.save(`atividades-${new Date().toISOString().slice(0, 10)}.pdf`);
}

export default function AdminPage() {
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const [admin, setAdmin] = useState<AdminSession | null>(null);
  const [section, setSection] = useState<Section>("dashboard");
  const [loading, setLoading] = useState(true);
  const [dashboard, setDashboard] = useState<any>(null);
  const [clients, setClients] = useState<Client[]>([]);
  const [cashbox, setCashbox] = useState<any>(null);
  const [payments, setPayments] = useState<any>(null);
  const [activities, setActivities] = useState<any>(null);
  const [accounts, setAccounts] = useState<AdminAccount[]>([]);
  const [invitations, setInvitations] = useState<AdminInvitation[]>([]);
  const [roles, setRoles] = useState<AdminRole[]>([]);
  const [dashboardPeriod, setDashboardPeriod] = useState<"days" | "months">("days");
  const [activityRange, setActivityRange] = useState<"7" | "30" | "all" | "custom">("7");
  const [activityFrom, setActivityFrom] = useState("");
  const [activityTo, setActivityTo] = useState("");
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [detail, setDetail] = useState<ClientDetail | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [reply, setReply] = useState("");
  const [createClientOpen, setCreateClientOpen] = useState(false);
  const [createAdminOpen, setCreateAdminOpen] = useState(false);
  const [movementOpen, setMovementOpen] = useState(false);
  const [confirmAction, setConfirmAction] = useState<{ title: string; description: string; actionLabel: string; run: () => Promise<void> } | null>(null);
  const [clientForm, setClientForm] = useState({ name: "", email: "", password: "", planTier: "free" });
  const [adminForm, setAdminForm] = useState({ email: "", roleKey: "support" });
  const [promoteTarget, setPromoteTarget] = useState<Client | null>(null);
  const [promoteRole, setPromoteRole] = useState("support");
  const [promoting, setPromoting] = useState(false);
  const [inviteLink, setInviteLink] = useState<{ email: string; url: string } | null>(null);
  const [linkCopied, setLinkCopied] = useState(false);
  const [movementForm, setMovementForm] = useState({ movementType: "entry", amount: "", description: "", category: "", paymentMethod: "Pix", movementDate: new Date().toISOString().slice(0, 10) });

  const can = (permission: Permission) => Boolean(admin?.isOwner || admin?.permissions.includes(permission));
  const allowedNav = useMemo(() => nav.filter((item) => can(item.permission)), [admin]);
  const filteredClients = useMemo(() => clients.filter((client) => `${client.name} ${client.email}`.toLowerCase().includes(search.toLowerCase())), [clients, search]);

  const logout = () => { localStorage.removeItem("admin_token"); setLocation("/admin/login"); };
  const activityPath = (range = activityRange) => `/api/admin/audit-logs?range=${range}${range === "custom" ? `&from=${activityFrom}&to=${activityTo}` : ""}`;
  const loadSection = async (target: Section) => {
    setLoading(true);
    try {
      if (target === "dashboard") setDashboard(await adminApi("/api/admin/dashboard"));
      if (target === "clients") setClients((await adminApi("/api/admin/users")).users || []);
      if (target === "cashbox") setCashbox(await adminApi("/api/admin/cashbox"));
      if (target === "payments") setPayments(await adminApi("/api/admin/payments"));
      if (target === "activities") setActivities(await adminApi(activityPath()));
      if (target === "access") {
        const [accessData, roleData] = await Promise.all([adminApi("/api/admin/accounts"), adminApi("/api/admin/roles")]);
        setAccounts(accessData.accounts || []);
        setInvitations(accessData.invitations || []);
        setRoles(roleData.roles || []);
      }
    } catch (error: any) { toast({ title: "Não foi possível carregar", description: error.message, variant: "destructive" }); }
    finally { setLoading(false); }
  };

  useEffect(() => {
    adminApi("/api/admin/session").then(({ admin: session }) => {
      setAdmin(session);
      const first = nav.find((item) => session.isOwner || session.permissions.includes(item.permission));
      if (!first) { logout(); return; }
      setSection(first.id); loadSection(first.id);
    }).catch(logout);
  }, []);

  const changeSection = (target: Section) => { setSection(target); setMobileSidebarOpen(false); loadSection(target); };
  const changeActivityRange = async (range: "7" | "30" | "all" | "custom") => {
    setActivityRange(range);
    if (range === "custom") return;
    setLoading(true);
    try { setActivities(await adminApi(activityPath(range))); } catch (error: any) { toast({ title: "Não foi possível filtrar", description: error.message, variant: "destructive" }); } finally { setLoading(false); }
  };
  const applyCustomActivityRange = async () => {
    if (!activityFrom || !activityTo) {
      toast({ title: "Selecione as duas datas", variant: "destructive" });
      return;
    }
    setLoading(true);
    try { setActivities(await adminApi(`/api/admin/audit-logs?range=custom&from=${activityFrom}&to=${activityTo}`)); } catch (error: any) { toast({ title: "Não foi possível filtrar", description: error.message, variant: "destructive" }); } finally { setLoading(false); }
  };
  const openClient = async (id: number) => {
    try { setDetail(await adminApi(`/api/admin/users/${id}`)); setDetailOpen(true); }
    catch (error: any) { toast({ title: "Erro ao abrir cliente", description: error.message, variant: "destructive" }); }
  };
  const updateClient = async (client: Client, status: string) => {
    try { await adminApi(`/api/admin/users/${client.id}/status`, { method: "PUT", body: JSON.stringify({ status }) }); setClients((current) => current.map((item) => item.id === client.id ? { ...item, account_status: status } : item)); if (detail?.user.id === client.id) setDetail({ ...detail, user: { ...detail.user, account_status: status } }); toast({ title: status === "banned" ? "Cliente bloqueado" : status === "paused" ? "Cliente pausado" : "Cliente ativado" }); }
    catch (error: any) { toast({ title: "Não foi possível atualizar", description: error.message, variant: "destructive" }); }
  };
  const deleteClient = async (client: Client) => {
    try { await adminApi(`/api/admin/users/${client.id}`, { method: "DELETE" }); setClients((current) => current.filter((item) => item.id !== client.id)); setDetailOpen(false); toast({ title: "Cliente excluído", description: "A lista foi atualizada." }); }
    catch (error: any) { toast({ title: "Não foi possível excluir", description: error.message, variant: "destructive" }); }
  };
  const changePlan = async (planTier: string) => {
    if (!detail) return;
    try { await adminApi(`/api/admin/users/${detail.user.id}/tier`, { method: "PUT", body: JSON.stringify({ planTier }) }); setDetail({ ...detail, user: { ...detail.user, subscription_tier: planTier, subscription_status: planTier === "free" ? "free" : "active" } }); setClients((current) => current.map((item) => item.id === detail.user.id ? { ...item, subscription_tier: planTier, subscription_status: planTier === "free" ? "free" : "active" } : item)); toast({ title: "Plano atualizado", description: `${detail.user.name} agora está no plano ${planName(planTier)}.` }); }
    catch (error: any) { toast({ title: "Não foi possível alterar o plano", description: error.message, variant: "destructive" }); }
  };
  const sendReply = async (event: FormEvent) => {
    event.preventDefault(); if (!detail?.chat || !reply.trim()) return;
    try { await adminApi(`/api/admin/chats/${detail.chat.id}/reply`, { method: "POST", body: JSON.stringify({ content: reply }) }); setReply(""); setDetail(await adminApi(`/api/admin/users/${detail.user.id}`)); }
    catch (error: any) { toast({ title: "Mensagem não enviada", description: error.message, variant: "destructive" }); }
  };
  const createClient = async (event: FormEvent) => {
    event.preventDefault();
    try { const data = await adminApi("/api/admin/create-temp-user", { method: "POST", body: JSON.stringify({ ...clientForm, customPassword: clientForm.password }) }); setCreateClientOpen(false); setClientForm({ name: "", email: "", password: "", planTier: "free" }); await loadSection("clients"); toast({ title: "Cliente criado", description: `Senha inicial: ${data.user.password}` }); }
    catch (error: any) { toast({ title: "Não foi possível criar", description: error.message, variant: "destructive" }); }
  };
  // E-mail delivery is best-effort: when it fails the server keeps the invitation and returns the
  // one-time link so it can be shared manually.
  const handleInvitation = (data: InvitationResponse) => {
    if (data.emailSent) {
      toast({ title: "Convite enviado", description: `${data.invitation.email} receberá um e-mail para criar o acesso como ${data.invitation.roleName}.` });
    } else if (data.inviteUrl) {
      setLinkCopied(false);
      setInviteLink({ email: data.invitation.email, url: data.inviteUrl });
    }
  };
  const createAdmin = async (event: FormEvent) => {
    event.preventDefault();
    try { const data = await adminApi("/api/admin/accounts", { method: "POST", body: JSON.stringify(adminForm) }); setCreateAdminOpen(false); setAdminForm({ email: "", roleKey: "support" }); await loadSection("access"); handleInvitation(data); }
    catch (error: any) { toast({ title: "Não foi possível enviar o convite", description: error.message, variant: "destructive" }); }
  };
  const openPromote = async (client: Client) => {
    try {
      if (!roles.length) setRoles((await adminApi("/api/admin/roles")).roles || []);
      setPromoteRole("support");
      setPromoteTarget(client);
    } catch (error: any) { toast({ title: "Não foi possível carregar os papéis", description: error.message, variant: "destructive" }); }
  };
  const promoteClient = async (event: FormEvent) => {
    event.preventDefault();
    if (!promoteTarget) return;
    setPromoting(true);
    try {
      const data = await adminApi(`/api/admin/users/${promoteTarget.id}/promote`, { method: "POST", body: JSON.stringify({ roleKey: promoteRole }) });
      setClients((current) => current.map((item) => item.id === promoteTarget.id ? { ...item, admin_invite_pending: true } : item));
      setPromoteTarget(null);
      handleInvitation(data);
    } catch (error: any) { toast({ title: "Não foi possível tornar administrador", description: error.message, variant: "destructive" }); }
    finally { setPromoting(false); }
  };
  const copyInviteLink = async () => {
    if (!inviteLink) return;
    try { await navigator.clipboard.writeText(inviteLink.url); setLinkCopied(true); }
    catch { toast({ title: "Não foi possível copiar", description: "Selecione o link e copie manualmente.", variant: "destructive" }); }
  };
  const createMovement = async (event: FormEvent) => {
    event.preventDefault();
    try { await adminApi("/api/admin/cashbox/movements", { method: "POST", body: JSON.stringify({ ...movementForm, amount: Number(movementForm.amount) }) }); setMovementOpen(false); setMovementForm({ movementType: "entry", amount: "", description: "", category: "", paymentMethod: "Pix", movementDate: new Date().toISOString().slice(0, 10) }); setCashbox(await adminApi("/api/admin/cashbox")); toast({ title: "Movimento registrado", description: "O caixa foi atualizado." }); }
    catch (error: any) { toast({ title: "Não foi possível registrar", description: error.message, variant: "destructive" }); }
  };
  const deleteMovement = async (movement: CashMovement) => {
    const numericId = movement.id.replace("manual-", "");
    await adminApi(`/api/admin/cashbox/movements/${numericId}`, { method: "DELETE" });
    setCashbox(await adminApi("/api/admin/cashbox"));
    toast({ title: "Movimento excluído", description: "O saldo foi recalculado." });
  };

  if (!admin) return <main className="min-h-screen bg-background" />;
  const dotButton = <span className="flex gap-[3px]" aria-hidden="true"><span className="h-1 w-1 rounded-full bg-current" /><span className="h-1 w-1 rounded-full bg-current" /><span className="h-1 w-1 rounded-full bg-current" /></span>;
  const navigation = <nav className="mt-10 space-y-1">{allowedNav.map((item) => { const Icon = item.icon; return <button key={item.id} onClick={() => changeSection(item.id)} className={`flex h-11 w-full items-center gap-3 rounded-xl px-4 text-left text-sm font-semibold transition-colors ${section === item.id ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted/40 hover:text-foreground"}`}><Icon className="h-[18px] w-[18px] shrink-0" strokeWidth={2.4}/><span>{item.label}</span></button>; })}</nav>;

  return (
    <main className="min-h-screen bg-background text-foreground">
      <aside className="fixed inset-y-0 left-0 hidden w-64 border-r border-border bg-background px-6 py-8 lg:flex lg:flex-col">
        <div><p className="text-sm font-semibold">Clic Lab</p><p className="mt-1 text-xs text-muted-foreground">Administração</p></div>
        {navigation}
        <div className="mt-auto border-t border-border pt-5"><p className="truncate text-sm font-medium">{admin.name}</p><p className="mt-1 truncate text-xs text-muted-foreground">{admin.roleName}</p><button onClick={logout} className="mt-5 text-xs text-muted-foreground hover:text-foreground">Sair</button></div>
      </aside>

      <div className="lg:pl-64">
        <header className="sticky top-0 z-30 border-b border-border bg-background/95 px-5 py-4 backdrop-blur-xl lg:px-10">
          <div className="flex items-center justify-between"><div className="flex items-center gap-3"><button onClick={() => setMobileSidebarOpen(true)} aria-label="Abrir menu administrativo" className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-border lg:hidden"><Menu className="h-5 w-5" strokeWidth={2.5}/></button><div><p className="text-lg font-semibold">{nav.find((item) => item.id === section)?.label}</p><p className="mt-0.5 text-xs text-muted-foreground">{admin.roleName}</p></div></div><button onClick={logout} className="text-xs text-muted-foreground lg:hidden">Sair</button></div>
        </header>

        <Sheet open={mobileSidebarOpen} onOpenChange={setMobileSidebarOpen}><SheetContent side="left" className="w-[286px] border-r border-border bg-background p-6"><SheetTitle className="text-left text-base">Clic Lab</SheetTitle><SheetDescription className="text-left text-xs">Administração</SheetDescription>{navigation}<div className="absolute bottom-7 left-6 right-6 border-t border-border pt-5"><p className="truncate text-sm font-semibold">{admin.name}</p><p className="mt-1 text-xs text-muted-foreground">{admin.roleName}</p></div></SheetContent></Sheet>

        <div className="mx-auto max-w-7xl px-5 py-8 lg:px-10 lg:py-12">
          {loading ? <p className="py-24 text-center text-sm text-muted-foreground">Carregando...</p> : null}

          {!loading && section === "dashboard" && dashboard && <section>
            <div className="grid grid-cols-3 border-y border-border">{[["Clientes", dashboard.metrics.customers], ["Receita", formatMoney(dashboard.metrics.revenue)], ["Assinaturas ativas", dashboard.metrics.activeSubscriptions]].map(([label, value], index) => <div key={String(label)} className={`py-6 ${index ? "border-l border-border pl-5 lg:pl-8" : ""}`}><p className="text-2xl font-semibold tracking-tight lg:text-3xl">{value}</p><p className="mt-2 text-xs text-muted-foreground">{label}</p></div>)}</div>
            <div className="mt-12"><div className="flex flex-wrap items-end justify-between gap-4"><div><h2 className="text-xl font-semibold">Receita aprovada</h2><p className="mt-1 text-xs text-muted-foreground">Evolução real dos pagamentos no período</p></div><div className="flex rounded-full border border-border p-1">{[["days", "30 dias"], ["months", "12 meses"]].map(([value, label]) => <button key={value} onClick={() => setDashboardPeriod(value as "days" | "months")} className={`rounded-full px-4 py-2 text-xs font-semibold ${dashboardPeriod === value ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}>{label}</button>)}</div></div><div className="mt-7 h-80 w-full border-b border-border pb-4"><ResponsiveContainer width="100%" height="100%"><LineChart data={dashboardPeriod === "days" ? dashboard.revenueDaily : dashboard.revenueMonthly} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}><CartesianGrid vertical={false} stroke="hsl(var(--border))" /><XAxis dataKey="label" axisLine={false} tickLine={false} fontSize={11} interval={dashboardPeriod === "days" ? 4 : 0}/><YAxis axisLine={false} tickLine={false} fontSize={11} domain={[0, dashboard.metrics.revenue > 0 ? "auto" : 1]} tickFormatter={(value) => value === 0 ? "R$ 0" : `R$ ${value}`}/><Tooltip formatter={(value) => formatMoney(Number(value))}/><Line type="monotone" dataKey="total" name="Receita" stroke="#00a6fb" strokeWidth={2.5} dot={false} activeDot={{ r: 4, fill: "#00a6fb" }}/></LineChart></ResponsiveContainer></div>{dashboard.metrics.revenue === 0 && <div className="flex flex-col items-start justify-between gap-4 border-b border-border py-7 sm:flex-row sm:items-center"><div><p className="text-sm font-semibold">Nenhuma compra aprovada ainda</p><p className="mt-1 text-xs text-muted-foreground">Quando o primeiro checkout for aprovado, a receita aparecerá nesta linha.</p></div>{can("payments.view") && <Button onClick={() => changeSection("payments")} variant="outline" className="rounded-full px-5">Ver pagamentos</Button>}</div>}</div>
          </section>}

          {!loading && section === "clients" && <section>
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between"><Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar por nome ou e-mail" className="h-11 max-w-md rounded-full" />{can("clients.manage") && <Button onClick={() => setCreateClientOpen(true)} className="h-11 rounded-full px-6">Novo cliente</Button>}</div>
            <div className="mt-8 overflow-x-auto border-y border-border"><table className="w-full min-w-[760px] text-left"><thead><tr className="border-b border-border text-xs text-muted-foreground"><th className="py-4 font-medium">Cliente</th><th className="py-4 font-medium">Plano</th><th className="py-4 font-medium">Status</th><th className="py-4 font-medium">Desde</th><th className="py-4 text-right font-medium">Ações</th></tr></thead><tbody>{filteredClients.map((client) => <tr key={client.id} className="border-b border-border/70 last:border-0"><td className="py-4"><div className="flex flex-wrap items-center gap-2"><p className="text-sm font-medium">{client.name}</p>{client.admin_role ? <span className={`inline-flex rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${client.admin_active ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground"}`}>Admin · {client.admin_role}{client.admin_active ? "" : " (desativado)"}</span> : client.admin_invite_pending ? <span className="inline-flex rounded-full bg-amber-50 px-2.5 py-0.5 text-[10px] font-semibold text-amber-700">Convite de admin pendente</span> : null}</div><p className="mt-1 text-xs text-muted-foreground">{client.email}</p></td><td className="py-4 text-sm">{planName(client.subscription_tier)}</td><td className="py-4"><span className={`inline-flex rounded-full px-3 py-1 text-[11px] font-semibold ${client.account_status === "active" ? "bg-emerald-100 text-emerald-700" : client.account_status === "paused" ? "bg-amber-100 text-amber-700" : "bg-rose-100 text-rose-700"}`}>{client.account_status === "active" ? "Ativo" : client.account_status === "paused" ? "Pausado" : "Bloqueado"}</span></td><td className="py-4 text-xs text-muted-foreground">{formatDate(client.created_at)}</td><td className="py-4 text-right"><DropdownMenu><DropdownMenuTrigger asChild><button aria-label={`Ações de ${client.name}`} className="inline-flex h-9 w-9 items-center justify-center rounded-full hover:bg-muted/60">{dotButton}</button></DropdownMenuTrigger><DropdownMenuContent align="end" className="w-56 rounded-2xl p-2"><DropdownMenuItem onClick={() => openClient(client.id)} className="rounded-xl py-2.5">Ver mais</DropdownMenuItem>{can("access.manage") && !client.admin_role && client.account_status === "active" && <DropdownMenuItem onClick={() => openPromote(client)} className="rounded-xl py-2.5">{client.admin_invite_pending ? "Reenviar convite de admin" : "Tornar administrador"}</DropdownMenuItem>}{can("clients.manage") && <><DropdownMenuSeparator/><DropdownMenuItem onClick={() => updateClient(client, client.account_status === "paused" ? "active" : "paused")} className="rounded-xl py-2.5">{client.account_status === "paused" ? "Ativar cliente" : "Pausar cliente"}</DropdownMenuItem><DropdownMenuItem onClick={() => updateClient(client, client.account_status === "banned" ? "active" : "banned")} className="rounded-xl py-2.5">{client.account_status === "banned" ? "Remover bloqueio" : "Bloquear cliente"}</DropdownMenuItem><DropdownMenuItem onClick={() => setConfirmAction({ title: "Excluir cliente?", description: `${client.name} e os dados vinculados serão removidos permanentemente.`, actionLabel: "Excluir cliente", run: () => deleteClient(client) })} className="rounded-xl py-2.5 text-destructive focus:text-destructive">Excluir cliente</DropdownMenuItem></>}</DropdownMenuContent></DropdownMenu></td></tr>)}</tbody></table>{filteredClients.length === 0 && <p className="py-16 text-center text-sm text-muted-foreground">Nenhum cliente encontrado.</p>}</div>
          </section>}

          {!loading && section === "cashbox" && cashbox && <section>
            <div className="flex flex-wrap items-start justify-between gap-5"><div><h2 className="text-2xl font-semibold tracking-tight">Movimentação financeira</h2><p className="mt-2 text-sm text-muted-foreground">Entradas aprovadas, registros manuais e saídas da operação.</p></div><div className="flex flex-wrap gap-2"><Button onClick={() => downloadCashboxPdf(cashbox)} variant="outline" className="rounded-full px-5">Gerar relatório</Button>{can("cashbox.manage") && <Button onClick={() => setMovementOpen(true)} className="rounded-full px-6">Novo movimento</Button>}</div></div>
            <div className="mt-8 grid grid-cols-3 border-y border-border">{[["Entradas", formatMoney(cashbox.summary.entries)], ["Saídas", formatMoney(cashbox.summary.exits)], ["Saldo final", formatMoney(cashbox.summary.balance)]].map(([label, value], index) => <div key={String(label)} className={`py-6 ${index ? "border-l border-border pl-4 sm:pl-6 lg:pl-8" : ""}`}><p className="text-xl font-semibold sm:text-2xl">{value}</p><p className="mt-2 text-xs text-muted-foreground">{label}</p></div>)}</div>
            <div className="mt-12 grid gap-10 xl:grid-cols-[1.5fr_1fr]"><div><h3 className="text-sm font-semibold">Fluxo mensal</h3><div className="mt-5 h-72 border-b border-border"><ResponsiveContainer width="100%" height="100%"><AreaChart data={cashbox.series}><CartesianGrid vertical={false} stroke="hsl(var(--border))"/><XAxis dataKey="label" axisLine={false} tickLine={false} fontSize={11}/><YAxis axisLine={false} tickLine={false} fontSize={11} domain={[0, cashbox.summary.entries || cashbox.summary.exits ? "auto" : 1]}/><Tooltip formatter={(value) => formatMoney(Number(value))}/><Area type="monotone" dataKey="entries" name="Entradas" stroke="#00a6fb" fill="#00a6fb22" strokeWidth={2}/><Area type="monotone" dataKey="exits" name="Saídas" stroke="#f59e0b" fill="#f59e0b18" strokeWidth={2}/></AreaChart></ResponsiveContainer></div></div><div><h3 className="text-sm font-semibold">Entradas por método</h3>{cashbox.methods.length ? <><div className="mt-5 h-72"><ResponsiveContainer width="100%" height="100%"><PieChart><Pie data={cashbox.methods} dataKey="value" nameKey="name" innerRadius={58} outerRadius={92} paddingAngle={2}>{cashbox.methods.map((_: any, index: number) => <Cell key={index} fill={["#00a6fb", "#38bdf8", "#7dd3fc", "#bae6fd", "#0ea5e9"][index % 5]}/>)}</Pie><Tooltip formatter={(value) => formatMoney(Number(value))}/></PieChart></ResponsiveContainer></div><div className="space-y-2">{cashbox.methods.slice(0, 5).map((method: any, index: number) => <div key={method.name} className="flex items-center justify-between text-xs"><span className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: ["#00a6fb", "#38bdf8", "#7dd3fc", "#bae6fd", "#0ea5e9"][index % 5] }}/>{method.name}</span><span className="font-medium">{formatMoney(method.value)}</span></div>)}</div></> : <div className="mt-5 flex h-72 flex-col items-center justify-center rounded-full border border-dashed border-border text-center"><p className="text-lg font-semibold">R$ 0,00</p><p className="mt-1 text-xs text-muted-foreground">Nenhuma entrada no período</p></div>}</div></div>
            <div className="mt-12 overflow-x-auto border-y border-border"><table className="w-full min-w-[650px]"><thead><tr className="border-b border-border text-left text-xs text-muted-foreground"><th className="py-4 font-medium">Movimentação</th><th className="py-4 font-medium">Tipo</th><th className="py-4 text-right font-medium">Valor</th><th className="py-4 text-right font-medium">Ações</th></tr></thead><tbody>{cashbox.movements.map((movement: CashMovement) => <tr key={movement.id} className="border-b border-border/70 last:border-0"><td className="py-4"><p className="text-sm font-medium">{movement.description}</p><p className="mt-1 text-xs text-muted-foreground">{formatDate(movement.movement_date)} · {movement.payment_method || "Sem método"} · {movement.category || (movement.source === "payment" ? "Checkout" : "Manual")}</p></td><td className="py-4"><span className={`rounded-full px-3 py-1 text-[11px] font-semibold ${movement.movement_type === "entry" ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-700"}`}>{movement.movement_type === "entry" ? "Entrada" : "Saída"}</span></td><td className={`py-4 text-right text-sm font-semibold ${movement.movement_type === "entry" ? "text-emerald-700" : "text-amber-700"}`}>{movement.movement_type === "entry" ? "+" : "−"}{formatMoney(movement.amount)}</td><td className="py-4 text-right">{movement.source === "manual" && can("cashbox.manage") ? <DropdownMenu><DropdownMenuTrigger asChild><button aria-label={`Ações de ${movement.description}`} className="inline-flex h-9 w-9 items-center justify-center rounded-full hover:bg-muted/60">{dotButton}</button></DropdownMenuTrigger><DropdownMenuContent align="end" className="rounded-2xl p-2"><DropdownMenuItem onClick={() => setConfirmAction({ title: "Excluir movimento?", description: "O saldo do caixa será recalculado imediatamente.", actionLabel: "Excluir movimento", run: () => deleteMovement(movement) })} className="rounded-xl py-2.5 text-destructive focus:text-destructive">Excluir</DropdownMenuItem></DropdownMenuContent></DropdownMenu> : <span className="text-xs text-muted-foreground">Automático</span>}</td></tr>)}{!cashbox.movements.length && <tr><td colSpan={4} className="py-10 text-center"><p className="text-sm font-semibold">Nenhum movimento registrado</p><p className="mt-1 text-xs text-muted-foreground">Entradas aprovadas e registros manuais aparecerão aqui.</p></td></tr>}</tbody></table></div>
          </section>}

          {!loading && section === "payments" && payments && <section>
            <div className="flex items-start justify-between gap-5"><div><h2 className="text-2xl font-semibold tracking-tight">Checkouts</h2><p className="mt-2 text-sm text-muted-foreground">Pagamentos iniciados, aprovados e pendentes.</p></div><Button onClick={() => downloadPaymentPdf(payments.payments, payments.summary)} variant="outline" className="rounded-full px-5">Gerar PDF</Button></div>
            <div className="mt-8 grid grid-cols-3 border-y border-border">{[["Receita aprovada", formatMoney(payments.summary.approvedRevenue)], ["Aprovados", payments.summary.approvedCount], ["Pendentes", payments.summary.pendingCount]].map(([label, value], index) => <div key={String(label)} className={`py-6 ${index ? "border-l border-border pl-4 sm:pl-6 lg:pl-8" : ""}`}><p className="text-xl font-semibold sm:text-2xl">{value}</p><p className="mt-2 text-xs text-muted-foreground">{label}</p></div>)}</div>
            <div className="mt-10 overflow-x-auto border-y border-border"><table className="w-full min-w-[760px]"><thead><tr className="border-b border-border text-left text-xs text-muted-foreground"><th className="py-4 font-medium">Cliente</th><th className="py-4 font-medium">Plano</th><th className="py-4 font-medium">Método</th><th className="py-4 font-medium">Valor</th><th className="py-4 font-medium">Status</th><th className="py-4 font-medium">Data</th></tr></thead><tbody>{payments.payments.map((payment: Payment) => <tr key={payment.id} className="border-b border-border/70 last:border-0"><td className="py-4"><p className="text-sm">{payment.user_name || "Cliente"}</p><p className="mt-1 text-xs text-muted-foreground">{payment.user_email}</p></td><td className="py-4 text-sm">{planName(payment.plan_tier)}</td><td className="py-4 text-sm">{payment.payment_method_id || "—"}</td><td className="py-4 text-sm font-medium">{formatMoney(payment.transaction_amount)}</td><td className="py-4"><span className={`rounded-full px-3 py-1 text-[11px] font-semibold ${payment.status === "approved" ? "bg-emerald-100 text-emerald-700" : payment.status === "pending" ? "bg-amber-100 text-amber-700" : "bg-rose-100 text-rose-700"}`}>{payment.status}</span></td><td className="py-4 text-xs text-muted-foreground">{formatDate(payment.created_at)}</td></tr>)}</tbody></table></div>
          </section>}

          {!loading && section === "activities" && activities && <section>
            <div className="flex flex-wrap items-start justify-between gap-5"><div><h2 className="text-2xl font-semibold tracking-tight">Atividades administrativas</h2><p className="mt-2 text-sm text-muted-foreground">Registro permanente das ações realizadas no painel.</p></div><Button onClick={() => downloadAuditPdf(activities.logs, activityRange === "7" ? "Últimos 7 dias" : activityRange === "30" ? "Últimos 30 dias" : activityRange === "all" ? "Todo o período" : `${formatDate(activityFrom)} a ${formatDate(activityTo)}`)} variant="outline" className="rounded-full px-5">Gerar relatório</Button></div>
            <div className="mt-7 flex flex-wrap gap-2">{[["7", "7 dias"], ["30", "30 dias"], ["all", "Todo o período"], ["custom", "Personalizado"]].map(([value, label]) => <button key={value} onClick={() => changeActivityRange(value as "7" | "30" | "all" | "custom")} className={`rounded-full border px-4 py-2 text-xs font-semibold transition-colors ${activityRange === value ? "border-primary bg-primary text-primary-foreground" : "border-border text-muted-foreground hover:text-foreground"}`}>{label}</button>)}</div>
            {activityRange === "custom" && <div className="mt-4 flex flex-wrap items-center gap-3"><Input type="date" aria-label="Data inicial" value={activityFrom} onChange={(event) => setActivityFrom(event.target.value)} className="h-10 w-auto rounded-full"/><span className="text-xs text-muted-foreground">até</span><Input type="date" aria-label="Data final" value={activityTo} onChange={(event) => setActivityTo(event.target.value)} className="h-10 w-auto rounded-full"/><Button onClick={applyCustomActivityRange} className="h-10 rounded-full px-5">Aplicar</Button></div>}
            <div className="mt-8 grid grid-cols-3 border-y border-border">{[["Atividades", activities.summary.total], ["Administradores", activities.summary.administrators], ["Alterações", activities.summary.changes]].map(([label, value], index) => <div key={String(label)} className={`py-6 ${index ? "border-l border-border pl-4 sm:pl-6 lg:pl-8" : ""}`}><p className="text-xl font-semibold sm:text-2xl">{value}</p><p className="mt-2 text-xs text-muted-foreground">{label}</p></div>)}</div>
            <div className="mt-9 border-y border-border">{activities.logs.map((log: AuditLog) => <div key={log.id} className="grid gap-3 border-b border-border/70 py-5 last:border-0 md:grid-cols-[180px_1fr_1.5fr]"><div><p className="text-xs font-medium">{formatDateTime(log.createdAt)}</p><p className="mt-1 text-[11px] text-muted-foreground">Fuso horário local</p></div><div className="min-w-0"><p className="truncate text-sm font-semibold">{log.adminName}</p><p className="mt-1 truncate text-xs text-muted-foreground">{log.adminEmail || "Acesso removido"}</p></div><div><p className="text-sm font-medium">{actionLabel(log)}</p><p className="mt-1 text-xs text-muted-foreground">{actionDetail(log)}</p></div></div>)}{!activities.logs.length && <div className="py-12 text-center"><p className="text-sm font-semibold">Nenhuma atividade neste período</p><p className="mt-1 text-xs text-muted-foreground">Escolha outro intervalo para consultar o histórico permanente.</p></div>}</div>
          </section>}

          {!loading && section === "access" && <section>
            <div className="flex items-start justify-between gap-5"><div><h2 className="text-2xl font-semibold tracking-tight">Equipe administrativa</h2><p className="mt-2 text-sm text-muted-foreground">Envie um convite e escolha um papel com permissões realmente aplicadas no servidor.</p></div><Button onClick={() => setCreateAdminOpen(true)} className="rounded-full px-6">Convidar administrador</Button></div>
            {invitations.length > 0 && <div className="mt-8"><p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">Convites pendentes</p><div className="mt-3 divide-y divide-border border-y border-border">{invitations.map((invitation) => <div key={invitation.id} className="flex items-center gap-4 py-4"><div className="flex h-10 w-10 items-center justify-center rounded-full bg-amber-50 text-sm font-semibold text-amber-700">@</div><div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{invitation.email}</p><p className="mt-1 text-xs text-muted-foreground">{invitation.roleName} · aguardando aceite</p></div><span className="rounded-full bg-amber-50 px-3 py-1 text-[11px] font-semibold text-amber-700">Pendente</span></div>)}</div></div>}
            <div className="mt-10 border-y border-border">{accounts.map((account) => <div key={account.id} className="flex items-center gap-4 border-b border-border/70 py-5 last:border-0"><div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary">{account.name.split(" ").map((part) => part[0]).slice(0, 2).join("").toUpperCase()}</div><div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{account.name}</p><p className="mt-1 truncate text-xs text-muted-foreground">{account.email} · {account.roleName}</p></div><span className={`hidden rounded-full px-3 py-1 text-[11px] font-semibold sm:inline-flex ${account.active ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-700"}`}>{account.active ? "Ativo" : "Pausado"}</span><p className="hidden text-xs text-muted-foreground md:block">{account.isOwner ? "Acesso total" : `${account.permissions.length} permissões`}</p>{!account.isOwner && <DropdownMenu><DropdownMenuTrigger asChild><button aria-label={`Ações de ${account.name}`} className="inline-flex h-9 w-9 items-center justify-center rounded-full hover:bg-muted/60">{dotButton}</button></DropdownMenuTrigger><DropdownMenuContent align="end" className="w-40 rounded-2xl p-2"><DropdownMenuItem onClick={async () => { await adminApi(`/api/admin/accounts/${account.id}/status`, { method: "PUT", body: JSON.stringify({ active: !account.active }) }); setAccounts((current) => current.map((item) => item.id === account.id ? { ...item, active: !item.active } : item)); toast({ title: account.active ? "Acesso pausado" : "Acesso ativado" }); }} className="rounded-xl py-2.5">{account.active ? "Desativar" : "Ativar"}</DropdownMenuItem><DropdownMenuItem onClick={() => setConfirmAction({ title: "Excluir acesso?", description: `${account.name} não poderá mais entrar no painel administrativo.`, actionLabel: "Excluir acesso", run: async () => { await adminApi(`/api/admin/accounts/${account.id}`, { method: "DELETE" }); setAccounts((current) => current.filter((item) => item.id !== account.id)); toast({ title: "Acesso excluído" }); } })} className="rounded-xl py-2.5 text-destructive focus:text-destructive">Excluir</DropdownMenuItem></DropdownMenuContent></DropdownMenu>}</div>)}</div>
          </section>}
        </div>
      </div>

      <Dialog open={detailOpen} onOpenChange={setDetailOpen}><DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto rounded-3xl p-0 [&>button]:hidden"><DialogTitle className="sr-only">Detalhes do cliente</DialogTitle><DialogDescription className="sr-only">Plano, pagamentos e conversa do cliente.</DialogDescription>{detail && <div><div className="sticky top-0 z-10 flex items-center justify-between border-b border-border bg-background/95 px-6 py-5 backdrop-blur-xl"><div><p className="text-lg font-semibold">{detail.user.name}</p><p className="mt-1 text-xs text-muted-foreground">{detail.user.email}</p></div><button onClick={() => setDetailOpen(false)} className="h-9 rounded-full border border-border px-4 text-xs">Fechar</button></div><div className="space-y-9 p-6"><div className="grid grid-cols-3 border-y border-border"><div className="py-5"><p className="text-xs text-muted-foreground">Plano</p><p className="mt-2 text-sm font-semibold">{planName(detail.user.subscription_tier)}</p></div><div className="border-l border-border py-5 pl-5"><p className="text-xs text-muted-foreground">Conta</p><span className={`mt-2 inline-flex rounded-full px-3 py-1 text-[11px] font-semibold ${detail.user.account_status === "active" ? "bg-emerald-100 text-emerald-700" : detail.user.account_status === "paused" ? "bg-amber-100 text-amber-700" : "bg-rose-100 text-rose-700"}`}>{detail.user.account_status === "active" ? "Ativo" : detail.user.account_status === "paused" ? "Pausado" : "Bloqueado"}</span></div><div className="border-l border-border py-5 pl-5"><p className="text-xs text-muted-foreground">Renovação</p><p className="mt-2 text-sm font-semibold">{formatDate(detail.user.subscription_expires_at)}</p></div></div>{can("clients.manage") && <div><label className="text-sm font-medium">Alterar plano manualmente</label><Select value={detail.user.subscription_tier} onValueChange={changePlan}><SelectTrigger className="mt-3 h-11 rounded-2xl"><SelectValue/></SelectTrigger><SelectContent><SelectItem value="free">Gratuito</SelectItem><SelectItem value="starter">Essencial</SelectItem><SelectItem value="pro">Profissional</SelectItem><SelectItem value="enterprise">Escala</SelectItem></SelectContent></Select></div>}<div><h3 className="text-sm font-semibold">Pagamentos recentes</h3><div className="mt-3 border-y border-border">{detail.payments.length ? detail.payments.slice(0, 5).map((payment) => <div key={payment.id} className="flex items-center justify-between border-b border-border/70 py-3 text-xs last:border-0"><span>{formatDate(payment.created_at)} · {payment.status}</span><span className="font-medium">{formatMoney(payment.transaction_amount)}</span></div>) : <p className="py-5 text-xs text-muted-foreground">Nenhum pagamento registrado.</p>}</div></div><div><h3 className="text-sm font-semibold">Conversa</h3><div className="mt-3 max-h-64 space-y-3 overflow-y-auto border-y border-border py-4">{detail.messages.length ? detail.messages.map((message) => <div key={message.id} className={`max-w-[82%] rounded-2xl px-4 py-3 text-xs leading-5 ${message.sender_type === "admin" ? "ml-auto bg-primary text-primary-foreground" : "bg-muted"}`}>{message.content}</div>) : <p className="text-xs text-muted-foreground">Ainda não há mensagens.</p>}</div>{detail.chat && can("clients.manage") && <form onSubmit={sendReply} className="mt-3 flex gap-2"><Input value={reply} onChange={(event) => setReply(event.target.value)} placeholder="Escreva uma resposta" className="h-11 rounded-full"/><Button type="submit" className="h-11 rounded-full px-5">Enviar</Button></form>}</div></div></div>}</DialogContent></Dialog>

      <Dialog open={createClientOpen} onOpenChange={setCreateClientOpen}><DialogContent className="max-w-md rounded-3xl p-7"><DialogTitle className="text-2xl">Novo cliente</DialogTitle><DialogDescription>Crie um acesso manual e escolha o plano inicial.</DialogDescription><form onSubmit={createClient} className="mt-6 space-y-4"><Input placeholder="Nome" value={clientForm.name} onChange={(event) => setClientForm({ ...clientForm, name: event.target.value })} className="h-11 rounded-2xl" required/><Input type="email" placeholder="E-mail" value={clientForm.email} onChange={(event) => setClientForm({ ...clientForm, email: event.target.value })} className="h-11 rounded-2xl" required/><Input type="password" placeholder="Senha inicial (mínimo 8 caracteres)" value={clientForm.password} onChange={(event) => setClientForm({ ...clientForm, password: event.target.value })} className="h-11 rounded-2xl" minLength={8}/><Select value={clientForm.planTier} onValueChange={(value) => setClientForm({ ...clientForm, planTier: value })}><SelectTrigger className="h-11 rounded-2xl"><SelectValue/></SelectTrigger><SelectContent><SelectItem value="free">Gratuito</SelectItem><SelectItem value="starter">Essencial</SelectItem><SelectItem value="pro">Profissional</SelectItem><SelectItem value="enterprise">Escala</SelectItem></SelectContent></Select><Button type="submit" className="h-11 w-full rounded-full">Criar cliente</Button></form></DialogContent></Dialog>

      <Dialog open={createAdminOpen} onOpenChange={setCreateAdminOpen}><DialogContent className="max-w-lg rounded-3xl p-7"><DialogTitle className="text-2xl">Convidar administrador</DialogTitle><DialogDescription>Informe somente o e-mail e escolha o papel. A pessoa criará o próprio nome e senha pelo link seguro.</DialogDescription><form onSubmit={createAdmin} className="mt-6 space-y-4"><Input type="email" placeholder="E-mail do administrador" value={adminForm.email} onChange={(event) => setAdminForm({ ...adminForm, email: event.target.value })} className="h-11 rounded-2xl" required/><Select value={adminForm.roleKey} onValueChange={(value) => setAdminForm({ ...adminForm, roleKey: value })}><SelectTrigger className="h-11 rounded-2xl"><SelectValue placeholder="Selecione o papel"/></SelectTrigger><SelectContent>{roles.map((role) => <SelectItem key={role.key} value={role.key}>{role.name}</SelectItem>)}</SelectContent></Select>{roles.find((role) => role.key === adminForm.roleKey) ? <div className="rounded-2xl border border-border bg-muted/20 p-4"><p className="text-sm font-semibold">{roles.find((role) => role.key === adminForm.roleKey)?.name}</p><p className="mt-1 text-xs leading-5 text-muted-foreground">{roles.find((role) => role.key === adminForm.roleKey)?.description}</p><div className="mt-3 flex flex-wrap gap-2">{roles.find((role) => role.key === adminForm.roleKey)?.permissions.map((permission) => <span key={permission} className="rounded-full bg-background px-3 py-1 text-[11px] text-muted-foreground">{permissionLabels.find((item) => item.id === permission)?.label || permission}</span>)}</div></div> : null}<Button type="submit" className="h-11 w-full rounded-full">Enviar convite</Button></form></DialogContent></Dialog>

      <Dialog open={movementOpen} onOpenChange={setMovementOpen}><DialogContent className="max-w-md rounded-3xl p-7"><DialogTitle className="text-2xl">Novo movimento</DialogTitle><DialogDescription>Registre uma entrada ou saída manual no caixa.</DialogDescription><form onSubmit={createMovement} className="mt-6 space-y-4"><Select value={movementForm.movementType} onValueChange={(value) => setMovementForm({ ...movementForm, movementType: value })}><SelectTrigger className="h-11 rounded-2xl"><SelectValue/></SelectTrigger><SelectContent><SelectItem value="entry">Entrada</SelectItem><SelectItem value="exit">Saída</SelectItem></SelectContent></Select><Input type="number" min="0.01" step="0.01" placeholder="Valor" value={movementForm.amount} onChange={(event) => setMovementForm({ ...movementForm, amount: event.target.value })} className="h-11 rounded-2xl" required/><Input placeholder="Descrição" value={movementForm.description} onChange={(event) => setMovementForm({ ...movementForm, description: event.target.value })} className="h-11 rounded-2xl" required/><Input placeholder="Categoria" value={movementForm.category} onChange={(event) => setMovementForm({ ...movementForm, category: event.target.value })} className="h-11 rounded-2xl"/><Select value={movementForm.paymentMethod} onValueChange={(value) => setMovementForm({ ...movementForm, paymentMethod: value })}><SelectTrigger className="h-11 rounded-2xl"><SelectValue/></SelectTrigger><SelectContent><SelectItem value="Pix">Pix</SelectItem><SelectItem value="Cartão">Cartão</SelectItem><SelectItem value="Boleto">Boleto</SelectItem><SelectItem value="Transferência">Transferência</SelectItem><SelectItem value="Dinheiro">Dinheiro</SelectItem><SelectItem value="Outro">Outro</SelectItem></SelectContent></Select><Input type="date" value={movementForm.movementDate} onChange={(event) => setMovementForm({ ...movementForm, movementDate: event.target.value })} className="h-11 rounded-2xl" required/><Button type="submit" className="h-11 w-full rounded-full">Salvar movimento</Button></form></DialogContent></Dialog>

      <Dialog open={Boolean(promoteTarget)} onOpenChange={(open) => { if (!open) setPromoteTarget(null); }}>
        <DialogContent className="max-w-lg rounded-3xl p-7">
          <DialogTitle className="text-2xl">Tornar administrador</DialogTitle>
          <DialogDescription className="leading-6">
            {promoteTarget?.name} ({promoteTarget?.email}) receberá um convite para criar a senha do painel administrativo. O acesso de cliente continua igual.
          </DialogDescription>
          <form onSubmit={promoteClient} className="mt-6 space-y-4">
            <Select value={promoteRole} onValueChange={setPromoteRole}>
              <SelectTrigger className="h-11 rounded-2xl"><SelectValue placeholder="Selecione o papel" /></SelectTrigger>
              <SelectContent>{roles.map((role) => <SelectItem key={role.key} value={role.key}>{role.name}</SelectItem>)}</SelectContent>
            </Select>
            {(() => {
              const role = roles.find((item) => item.key === promoteRole);
              if (!role) return null;
              return (
                <div className="rounded-2xl border border-border bg-muted/20 p-4">
                  <p className="text-sm font-semibold">{role.name}</p>
                  <p className="mt-1 text-xs leading-5 text-muted-foreground">{role.description}</p>
                  <div className="mt-3 flex flex-wrap gap-2">{role.permissions.map((permission) => <span key={permission} className="rounded-full bg-background px-3 py-1 text-[11px] text-muted-foreground">{permissionLabels.find((item) => item.id === permission)?.label || permission}</span>)}</div>
                </div>
              );
            })()}
            <Button type="submit" disabled={promoting} className="h-11 w-full rounded-full">{promoting ? "Enviando..." : "Enviar convite de administrador"}</Button>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(inviteLink)} onOpenChange={(open) => { if (!open) setInviteLink(null); }}>
        <DialogContent className="max-w-lg rounded-3xl p-7">
          <DialogTitle className="text-2xl">Convite criado</DialogTitle>
          <DialogDescription className="leading-6">
            Não foi possível enviar o e-mail para {inviteLink?.email}. Envie este link para a pessoa. Ele só funciona uma vez e expira em 48 horas.
          </DialogDescription>
          <div className="mt-5 rounded-2xl border border-border bg-muted/20 p-4">
            <p className="break-all font-mono text-xs leading-5">{inviteLink?.url}</p>
          </div>
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setInviteLink(null)} className="rounded-full">Fechar</Button>
            <Button onClick={copyInviteLink} className="rounded-full px-5">{linkCopied ? "Link copiado" : "Copiar link"}</Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(confirmAction)} onOpenChange={(open) => { if (!open) setConfirmAction(null); }}><DialogContent className="max-w-sm rounded-3xl p-6"><DialogTitle className="text-xl">{confirmAction?.title}</DialogTitle><DialogDescription className="mt-2 leading-6">{confirmAction?.description}</DialogDescription><div className="mt-6 flex justify-end gap-2"><Button variant="ghost" onClick={() => setConfirmAction(null)} className="rounded-full">Cancelar</Button><Button variant="destructive" onClick={async () => { const action = confirmAction; setConfirmAction(null); if (action) { try { await action.run(); } catch (error: any) { toast({ title: "Não foi possível excluir", description: error.message, variant: "destructive" }); } } }} className="rounded-full px-5">{confirmAction?.actionLabel}</Button></div></DialogContent></Dialog>
    </main>
  );
}
