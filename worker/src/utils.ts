import type { Quality } from "./types";

export const QUALITIES: Quality[] = ["360p", "480p", "720p", "1080p", "audio"];

export function extractVideoId(text: string): string | null {
  const trimmed = text.trim();
  let match = trimmed.match(
    /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/|v\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/,
  );
  if (match) return match[1];
  match = trimmed.match(/^([A-Za-z0-9_-]{11})$/);
  if (match) return match[1];
  return null;
}

export function formatNumber(value: string): string {
  const n = parseInt(value, 10);
  if (isNaN(n)) return value;
  if (n >= 1_000_000_000) {
    return (n / 1_000_000_000).toFixed(1).replace(/\.0$/, "") + "B";
  }
  if (n >= 1_000_000) {
    return (n / 1_000_000).toFixed(1).replace(/\.0$/, "") + "M";
  }
  if (n >= 1_000) {
    return (n / 1_000).toFixed(1).replace(/\.0$/, "") + "K";
  }
  return String(n);
}

export function formatDuration(iso: string): string {
  const match = iso.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
  if (!match) return iso;
  const h = match[1] ? parseInt(match[1], 10) : 0;
  const m = match[2] ? parseInt(match[2], 10) : 0;
  const s = match[3] ? parseInt(match[3], 10) : 0;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function formatDate(iso: string): string {
  return iso.slice(0, 10);
}

export function qualityLabel(q: Quality): string {
  if (q === "audio") return "🔉 Audio";
  return `📹 ${q}`;
}
