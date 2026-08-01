import { Redis } from "@upstash/redis";
import { readFileSync } from "node:fs";

function loadDotEnvVars(): Record<string, string> {
  const vars: Record<string, string> = {};
  try {
    const raw = readFileSync(".dev.vars", "utf-8");
    for (const line of raw.split("\n")) {
      const match = line.match(/^([A-Z_]+)="?([^"\n]*)"?$/);
      if (match) vars[match[1]] = match[2];
    }
  } catch {
    return vars;
  }
  return vars;
}

function assert(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(message);
  }
}

const env = { ...process.env, ...loadDotEnvVars() };

if (!env.UPSTASH_REDIS_REST_URL || !env.UPSTASH_REDIS_REST_TOKEN) {
  console.error("❌ UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN missing");
  process.exit(1);
}

const redis = new Redis({
  url: env.UPSTASH_REDIS_REST_URL,
  token: env.UPSTASH_REDIS_REST_TOKEN,
});

const VIDEO_ID = "TEST1234567";
const QUALITY = "360p";
const ASSET = `asset:youtube:${VIDEO_ID}:${QUALITY}`;
const LOCK = `lock:youtube:${VIDEO_ID}:${QUALITY}`;
const WAITING = `waiting:youtube:${VIDEO_ID}:${QUALITY}`;
const USER = `user:999999999`;

async function cleanup(): Promise<void> {
  await redis.del(ASSET);
  await redis.del(LOCK);
  await redis.del(WAITING);
  await redis.del(USER);
}

async function main(): Promise<void> {
  await cleanup();

  const first = (await redis.setnx(LOCK, "1")) as unknown as number | boolean;
  assert(first === 1 || first === true, "acquireLock should succeed first time");
  const second = (await redis.setnx(LOCK, "1")) as unknown as number | boolean;
  assert(second !== 1 && second !== true, "acquireLock should fail second time");
  console.log("✓ SETNX lock works");

  const now = new Date().toISOString();
  await redis.hset(ASSET, {
    status: "NEW",
    telegram_file_id: "",
    worker_id: "",
    created_at: now,
    updated_at: now,
    size: "0",
    error: "",
  });
  const created = (await redis.hgetall(ASSET)) as Record<string, any>;
  assert(created.status === "NEW", "asset status should be NEW");
  assert(String(created.size) === "0", "asset size should be 0");
  console.log("✓ Asset create + read works");

  await redis.hset(ASSET, { status: "DOWNLOADING", updated_at: now });
  const updated = (await redis.hgetall(ASSET)) as Record<string, any>;
  assert(updated.status === "DOWNLOADING", "asset status should be DOWNLOADING");
  console.log("✓ Asset status update works");

  await redis.hset(USER, {
    processing: "true",
    asset_key: ASSET,
    locked_at: now,
  });
  await redis.expire(USER, 20 * 60);
  const ttl = await redis.ttl(USER);
  assert(ttl > 0 && ttl <= 20 * 60, "user lock TTL should be ~20 min");
  const processing = await redis.hget(USER, "processing");
  assert(String(processing) === "true", "user lock processing flag should be true");
  console.log("✓ User lock + TTL works");

  await redis.rpush(WAITING, JSON.stringify({ chat_id: 111, message_id: 1 }));
  await redis.rpush(WAITING, JSON.stringify({ chat_id: 222, message_id: 2 }));
  const waiting = await redis.lrange(WAITING, 0, -1);
  assert(waiting.length === 2, "waiting list should have 2 entries");
  const parsed =
    typeof waiting[0] === "string" ? JSON.parse(waiting[0]) : waiting[0];
  assert(parsed.chat_id === 111, "waiting entry should parse chat_id");
  console.log("✓ Waiting list push/read works");

  const counterBefore = Number((await redis.get("stats:downloads_total")) ?? "0");
  await redis.incr("stats:downloads_total");
  const counterAfter = Number((await redis.get("stats:downloads_total")) ?? "0");
  assert(counterAfter === counterBefore + 1, "counter should increment");
  console.log("✓ Counters work");

  await cleanup();
  console.log("✅ Redis layer OK");
}

main().catch((err) => {
  console.error("❌", err.message);
  process.exit(1);
});
