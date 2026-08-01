import { Redis } from "@upstash/redis";
import type { Env, Language, Quality, VideoInfo } from "./types";
import { QUALITIES, extractVideoId, formatDate, formatDuration, formatNumber } from "./utils";
import { t } from "./i18n";
import {
  PLATFORM,
  acquireLock,
  assetKey,
  clearUserLock,
  createAsset,
  getAsset,
  getAssetStatuses,
  getLanguage,
  getUserAssetKey,
  getUserLock,
  lockKey,
  pushToWaitingList,
  setLanguage,
  setUserLock,
  waitingKey,
} from "./redis";
import { getVideoInfo } from "./youtube";
import { dispatchWorkflow } from "./github";
import {
  answerCallbackQuery,
  languageKeyboard,
  qualityKeyboard,
  sendMessage,
  sendPhoto,
  sendVideoByFileId,
} from "./telegram";

function isQuality(value: string): value is Quality {
  return (QUALITIES as string[]).includes(value);
}

function buildInfoText(info: VideoInfo, lang: Language): string {
  return [
    info.title,
    "",
    `👁 ${formatNumber(info.viewCount)} 👍 ${formatNumber(info.likeCount)}`,
    `📥 ${formatDate(info.publishedAt)}`,
    `👤 ${info.channelTitle}`,
    `🕒 ${formatDuration(info.duration)}`,
    "",
    t(lang, "tracks_label"),
  ].join("\n");
}

async function handleVideoMessage(
  env: Env,
  redis: Redis,
  chatId: number,
  text: string,
  lang: Language,
): Promise<void> {
  const videoId = extractVideoId(text);
  if (!videoId) {
    await sendMessage(env.TELEGRAM_BOT_TOKEN, chatId, t(lang, "invalid_link"));
    return;
  }
  const info = await getVideoInfo(env.YOUTUBE_API_KEY, videoId);
  if (!info) {
    await sendMessage(env.TELEGRAM_BOT_TOKEN, chatId, t(lang, "video_not_found"));
    return;
  }
  const cached: Record<string, boolean> = {};
  const statuses = await getAssetStatuses(
    redis,
    QUALITIES.map((quality) => assetKey(videoId, quality)),
  );
  for (const quality of QUALITIES) {
    cached[quality] = statuses[assetKey(videoId, quality)] === "CACHED";
  }
  const textInfo = buildInfoText(info, lang);
  if (info.thumbnail) {
    await sendPhoto(
      env.TELEGRAM_BOT_TOKEN,
      chatId,
      info.thumbnail,
      textInfo,
      qualityKeyboard(videoId, cached),
    );
    return;
  }
  await sendMessage(
    env.TELEGRAM_BOT_TOKEN,
    chatId,
    textInfo,
    qualityKeyboard(videoId, cached),
  );
}

async function handleQualityPress(
  env: Env,
  redis: Redis,
  chatId: number,
  messageId: number,
  videoId: string,
  quality: Quality,
): Promise<void> {
  const lang = await getLanguage(redis, chatId);
  const asset = assetKey(videoId, quality);

  const processing = await getUserLock(redis, chatId);
  if (processing) {
    const currentAsset = await getUserAssetKey(redis, chatId);
    if (currentAsset === asset) return;
    await sendMessage(env.TELEGRAM_BOT_TOKEN, chatId, t(lang, "processing"));
    return;
  }

  const existing = await getAsset(redis, asset);
  if (existing?.status === "CACHED" && existing.telegram_file_id) {
    await sendVideoByFileId(env.TELEGRAM_BOT_TOKEN, chatId, existing.telegram_file_id);
    await redis.incr("stats:cache_hits");
    return;
  }

  const acquired = await acquireLock(redis, lockKey(videoId, quality));
  if (acquired) {
    const statusMessageId =
      (await sendMessage(env.TELEGRAM_BOT_TOKEN, chatId, t(lang, "work_in_progress"))) ??
      messageId;
    await createAsset(redis, asset);
    await setUserLock(redis, chatId, asset);
    await redis.incr("stats:downloads_total");
    await redis.incr("stats:active_actions");
    const ok = await dispatchWorkflow(env, {
      video_id: videoId,
      quality,
      chat_id: String(chatId),
      message_id: String(statusMessageId),
      asset_key: asset,
    });
    if (!ok) {
      await setAssetFailed(redis, asset, "workflow dispatch failed");
      await clearUserLock(redis, chatId);
      await releaseLocalLock(redis, videoId, quality);
      await sendMessage(env.TELEGRAM_BOT_TOKEN, chatId, t(lang, "failed", { error: "dispatch" }));
    }
    return;
  }

  const statusMessageId =
    (await sendMessage(env.TELEGRAM_BOT_TOKEN, chatId, t(lang, "waiting"))) ?? messageId;
  await pushToWaitingList(redis, waitingKey(videoId, quality), {
    chat_id: chatId,
    message_id: statusMessageId,
  });
  await setUserLock(redis, chatId, asset);
}

async function setAssetFailed(
  redis: Redis,
  asset: string,
  error: string,
): Promise<void> {
  await redis.hset(asset, {
    status: "FAILED",
    error,
    updated_at: new Date().toISOString(),
  });
}

async function releaseLocalLock(
  redis: Redis,
  videoId: string,
  quality: string,
): Promise<void> {
  await redis.del(lockKey(videoId, quality));
}

async function handleCallback(
  env: Env,
  redis: Redis,
  callback: any,
): Promise<void> {
  const chatId = callback.message?.chat?.id as number | undefined;
  if (chatId == null) return;
  const messageId = callback.message?.message_id as number;
  const data: string = callback.data ?? "";

  if (data.startsWith("lang:")) {
    const lang = data.slice(5) as Language;
    if (lang === "ar" || lang === "ru") {
      await setLanguage(redis, chatId, lang);
    }
    await answerCallbackQuery(env.TELEGRAM_BOT_TOKEN, callback.id);
    await sendMessage(env.TELEGRAM_BOT_TOKEN, chatId, t(lang, "language_saved"));
    return;
  }

  if (data.startsWith("q:")) {
    let payload: { v: string; q: string } | null = null;
    try {
      payload = JSON.parse(data.slice(2));
    } catch {
      return;
    }
    if (!payload || !payload.v || !isQuality(payload.q)) return;
    await answerCallbackQuery(env.TELEGRAM_BOT_TOKEN, callback.id);
    await handleQualityPress(
      env,
      redis,
      chatId,
      messageId,
      payload.v,
      payload.q,
    );
  }
}

async function handleMessage(env: Env, redis: Redis, message: any): Promise<void> {
  const chatId = message.chat?.id as number | undefined;
  if (chatId == null) return;
  const text: string = (message.text ?? "").trim();
  const lang = await getLanguage(redis, chatId);

  if (text === "/start") {
    await sendMessage(env.TELEGRAM_BOT_TOKEN, chatId, t(lang, "welcome"));
    return;
  }
  if (text === "/help") {
    await sendMessage(env.TELEGRAM_BOT_TOKEN, chatId, t(lang, "help"));
    return;
  }
  if (text === "/language") {
    await sendMessage(
      env.TELEGRAM_BOT_TOKEN,
      chatId,
      t(lang, "language_prompt"),
      languageKeyboard(),
    );
    return;
  }
  if (text.startsWith("/")) {
    await sendMessage(env.TELEGRAM_BOT_TOKEN, chatId, t(lang, "invalid_link"));
    return;
  }
  if (text.includes("youtube.com") || text.includes("youtu.be")) {
    await handleVideoMessage(env, redis, chatId, text, lang);
    return;
  }
  await sendMessage(env.TELEGRAM_BOT_TOKEN, chatId, t(lang, "invalid_link"));
}

async function handleUpdate(update: any, env: Env): Promise<void> {
  const redis = new Redis({
    url: env.UPSTASH_REDIS_REST_URL,
    token: env.UPSTASH_REDIS_REST_TOKEN,
  });
  try {
    if (update.callback_query) {
      await handleCallback(env, redis, update.callback_query);
      return;
    }
    if (update.message) {
      await handleMessage(env, redis, update.message);
    }
  } finally {
    void redis;
  }
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/health") {
      return new Response("OK", { status: 200 });
    }

    if (request.method !== "POST" || url.pathname !== "/webhook") {
      return new Response("Not found", { status: 404 });
    }

    if (env.WEBHOOK_SECRET) {
      const header = request.headers.get("X-Telegram-Bot-Api-Secret-Token");
      if (header !== env.WEBHOOK_SECRET) {
        return new Response("Unauthorized", { status: 401 });
      }
    }

    const update = await request.json();
    ctx.waitUntil(handleUpdate(update, env));
    return new Response("OK", { status: 200 });
  },
};
