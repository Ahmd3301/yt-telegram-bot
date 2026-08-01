import { Redis } from "@upstash/redis";
import type { AssetStatus, Language, WaitingEntry } from "./types";

export const PLATFORM = "youtube";

export function assetKey(videoId: string, quality: string): string {
  return `asset:${PLATFORM}:${videoId}:${quality}`;
}

export function lockKey(videoId: string, quality: string): string {
  return `lock:${PLATFORM}:${videoId}:${quality}`;
}

export function waitingKey(videoId: string, quality: string): string {
  return `waiting:${PLATFORM}:${videoId}:${quality}`;
}

export function userKey(chatId: number | string): string {
  return `user:${chatId}`;
}

export interface Asset {
  status?: AssetStatus;
  telegram_file_id?: string;
  worker_id?: string;
  created_at?: string;
  updated_at?: string;
  size?: string;
  error?: string;
}

export async function getAsset(redis: Redis, key: string): Promise<Asset | null> {
  const raw = await redis.hgetall(key);
  if (!raw || Object.keys(raw).length === 0) return null;
  const asset = {} as Record<string, string>;
  for (const [field, value] of Object.entries(raw)) {
    if (value !== undefined && value !== null) {
      asset[field] = String(value);
    }
  }
  return asset as unknown as Asset;
}

export async function getAssetStatuses(
  redis: Redis,
  keys: string[],
): Promise<Record<string, string>> {
  if (keys.length === 0) return {};
  const pipeline = redis.pipeline();
  for (const key of keys) {
    pipeline.hgetall(key);
  }
  const results = await pipeline.exec();
  const statuses: Record<string, string> = {};
  results.forEach((result, index) => {
    if (!result) return;
    const raw = result as Record<string, unknown>;
    if (raw.status !== undefined && raw.status !== null) {
      statuses[keys[index]] = String(raw.status);
    }
  });
  return statuses;
}

export async function createAsset(
  redis: Redis,
  key: string,
  extra?: Partial<Record<string, string>>,
): Promise<void> {
  const now = new Date().toISOString();
  await redis.hset(key, {
    status: "NEW",
    telegram_file_id: "",
    worker_id: "",
    created_at: now,
    updated_at: now,
    size: "0",
    error: "",
    ...extra,
  });
}

export async function setAssetField(
  redis: Redis,
  key: string,
  field: string,
  value: string,
): Promise<void> {
  await redis.hset(key, { [field]: value, updated_at: new Date().toISOString() });
}

export async function acquireLock(redis: Redis, key: string): Promise<boolean> {
  const result = (await redis.setnx(key, "1")) as unknown as number | boolean;
  return result === 1 || result === true;
}

export async function releaseLock(redis: Redis, key: string): Promise<void> {
  await redis.del(key);
}

export async function pushToWaitingList(
  redis: Redis,
  key: string,
  entry: WaitingEntry,
): Promise<void> {
  await redis.rpush(key, JSON.stringify(entry));
}

export async function getWaitingList(redis: Redis, key: string): Promise<WaitingEntry[]> {
  const raw = await redis.lrange(key, 0, -1);
  const entries: WaitingEntry[] = [];
  for (const item of raw) {
    try {
      if (typeof item === "string") {
        entries.push(JSON.parse(item));
      } else {
        entries.push(item as unknown as WaitingEntry);
      }
    } catch {
      continue;
    }
  }
  return entries;
}

export async function clearWaitingList(redis: Redis, key: string): Promise<void> {
  await redis.del(key);
}

export async function getUserLock(
  redis: Redis,
  chatId: number | string,
): Promise<boolean> {
  const processing = await redis.hget(userKey(chatId), "processing");
  return String(processing) === "true";
}

export async function getUserAssetKey(
  redis: Redis,
  chatId: number | string,
): Promise<string> {
  return (await redis.hget(userKey(chatId), "asset_key")) ?? "";
}

export async function setUserLock(
  redis: Redis,
  chatId: number | string,
  asset: string,
): Promise<void> {
  const now = new Date().toISOString();
  await redis.hset(userKey(chatId), {
    processing: "true",
    asset_key: asset,
    locked_at: now,
  });
  await redis.expire(userKey(chatId), 20 * 60);
}

export async function clearUserLock(
  redis: Redis,
  chatId: number | string,
): Promise<void> {
  await redis.del(userKey(chatId));
}

export async function setLanguage(
  redis: Redis,
  chatId: number | string,
  lang: Language,
): Promise<void> {
  await redis.hset(userKey(chatId), { language: lang });
  await redis.expire(userKey(chatId), 60 * 60 * 24 * 30);
}

export async function getLanguage(
  redis: Redis,
  chatId: number | string,
): Promise<Language> {
  const lang = await redis.hget(userKey(chatId), "language");
  return lang === "ar" || lang === "ru" ? lang : "en";
}
