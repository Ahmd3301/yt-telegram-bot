export interface Env {
  TELEGRAM_BOT_TOKEN: string;
  YOUTUBE_API_KEY: string;
  UPSTASH_REDIS_REST_URL: string;
  UPSTASH_REDIS_REST_TOKEN: string;
  GITHUB_PAT: string;
  WEBHOOK_SECRET: string;
  GITHUB_OWNER: string;
  GITHUB_REPO: string;
  WORKFLOW_FILE: string;
  GITHUB_REF: string;
}

export type Quality = "360p" | "480p" | "720p" | "1080p" | "audio";

export type AssetStatus =
  | "NEW"
  | "DOWNLOADING"
  | "MUXING"
  | "UPLOADING"
  | "CACHED"
  | "FAILED";

export type Language = "en" | "ar" | "ru";

export interface VideoInfo {
  title: string;
  viewCount: string;
  likeCount: string;
  publishedAt: string;
  channelTitle: string;
  duration: string;
  thumbnail: string | null;
}

export interface WaitingEntry {
  chat_id: number;
  message_id: number;
}
