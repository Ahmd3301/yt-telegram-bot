export async function telegramCall(
  token: string,
  method: string,
  params: Record<string, unknown>,
): Promise<any> {
  const url = `https://api.telegram.org/bot${token}/${method}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  return res.json();
}

export async function sendMessage(
  token: string,
  chatId: number | string,
  text: string,
  replyMarkup?: object,
): Promise<number | undefined> {
  const params: Record<string, unknown> = { chat_id: chatId, text };
  if (replyMarkup) params.reply_markup = replyMarkup;
  const res = await telegramCall(token, "sendMessage", params);
  return res?.ok ? res.result?.message_id : undefined;
}

export async function sendPhoto(
  token: string,
  chatId: number | string,
  photoUrl: string,
  caption?: string,
  replyMarkup?: object,
): Promise<void> {
  const params: Record<string, unknown> = { chat_id: chatId, photo: photoUrl };
  if (caption) params.caption = caption;
  if (replyMarkup) params.reply_markup = replyMarkup;
  await telegramCall(token, "sendPhoto", params);
}

export async function sendVideoByFileId(
  token: string,
  chatId: number | string,
  fileId: string,
): Promise<void> {
  await telegramCall(token, "sendVideo", { chat_id: chatId, video: fileId });
}

export async function answerCallbackQuery(
  token: string,
  callbackQueryId: string,
): Promise<void> {
  await telegramCall(token, "answerCallbackQuery", {
    callback_query_id: callbackQueryId,
  });
}

export interface LanguageKeyboard {
  inline_keyboard: { text: string; callback_data: string }[][];
}

export function languageKeyboard(): LanguageKeyboard {
  return {
    inline_keyboard: [
      [
        { text: "🇬🇧 English", callback_data: "lang:en" },
        { text: "🇸🇦 عربي", callback_data: "lang:ar" },
        { text: "🇷🇺 Русский", callback_data: "lang:ru" },
      ],
    ],
  };
}

export interface QualityKeyboard {
  inline_keyboard: { text: string; callback_data: string }[][];
}

export function qualityKeyboard(
  videoId: string,
  cached: Record<string, boolean>,
): QualityKeyboard {
  const button = (quality: string) => ({
    text: `${cached[quality] ? "📛 " : ""}${qualityLabel(quality)}`,
    callback_data: `q:${JSON.stringify({ v: videoId, q: quality })}`,
  });
  return {
    inline_keyboard: [
      [button("360p"), button("480p")],
      [button("720p"), button("1080p")],
      [button("audio")],
    ],
  };
}

function qualityLabel(quality: string): string {
  return quality === "audio" ? "🔉 Audio" : `📹 ${quality}`;
}
