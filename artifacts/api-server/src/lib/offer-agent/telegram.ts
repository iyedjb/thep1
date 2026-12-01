import { OfferAgentUserError } from "./types";

// Official Telegram Bot API. The token is part of the request URL, so it is never logged and
// never included in error messages (only Telegram's own "description" is surfaced).
async function telegramCall(token: string, method: string, body: Record<string, unknown>): Promise<any> {
  let response: Response;
  try {
    response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new OfferAgentUserError("Não foi possível conectar ao Telegram.", 502);
  }
  const data: any = await response.json().catch(() => null);
  if (!data?.ok) {
    const description = String(data?.description || `HTTP ${response.status}`);
    if (response.status === 401 || /unauthorized/i.test(description)) {
      throw new OfferAgentUserError("Token do bot inválido. Gere um novo no @BotFather.");
    }
    if (/chat not found/i.test(description)) {
      throw new OfferAgentUserError("Canal/grupo não encontrado. Confira o ID e se o bot foi adicionado como administrador.");
    }
    if (/not enough rights|need administrator|forbidden/i.test(description)) {
      throw new OfferAgentUserError("O bot não tem permissão para postar. Adicione-o como administrador do canal/grupo.");
    }
    throw new OfferAgentUserError(`Telegram: ${description}`, 502);
  }
  return data.result;
}

export async function verifyTelegram(token: string, chatId: string): Promise<{ botUsername: string; chatTitle: string }> {
  const me = await telegramCall(token, "getMe", {});
  const chat = await telegramCall(token, "getChat", { chat_id: chatId });
  return {
    botUsername: String(me?.username || ""),
    chatTitle: String(chat?.title || chat?.username || chat?.first_name || chatId),
  };
}

export async function sendTelegramTest(token: string, chatId: string): Promise<void> {
  await telegramCall(token, "sendMessage", {
    chat_id: chatId,
    text: "✅ <b>Bot conectado ao ClicqLab.</b>\nAs ofertas do Agente de Ofertas serão publicadas aqui.",
    parse_mode: "HTML",
  });
}

export async function sendTelegramOffer(
  token: string,
  chatId: string,
  offer: { caption: string; imageUrl: string; affiliateUrl: string },
): Promise<void> {
  const reply_markup = { inline_keyboard: [[{ text: "🛒 Ver oferta", url: offer.affiliateUrl }]] };
  if (offer.imageUrl && offer.caption.length <= 1024) {
    try {
      await telegramCall(token, "sendPhoto", {
        chat_id: chatId,
        photo: offer.imageUrl,
        caption: offer.caption,
        parse_mode: "HTML",
        reply_markup,
      });
      return;
    } catch (err) {
      // Bad/unreachable product image: fall through to a text post instead of losing the offer.
      // Auth/permission problems would fail the text post too and surface from there.
      if (!(err instanceof OfferAgentUserError) || !/Telegram:/.test(err.message)) throw err;
    }
  }
  await telegramCall(token, "sendMessage", {
    chat_id: chatId,
    text: offer.caption,
    parse_mode: "HTML",
    reply_markup,
  });
}
