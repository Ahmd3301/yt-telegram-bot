import type { VideoInfo } from "./types";

export async function getVideoInfo(
  apiKey: string,
  videoId: string,
): Promise<VideoInfo | null> {
  const url =
    `https://www.googleapis.com/youtube/v3/videos` +
    `?part=snippet,statistics,contentDetails&id=${videoId}&key=${apiKey}`;
  const res = await fetch(url);
  const data = (await res.json()) as any;
  const items = data?.items;
  if (!items || items.length === 0) return null;
  const item = items[0];
  return {
    title: item.snippet?.title ?? "",
    viewCount: item.statistics?.viewCount ?? "0",
    likeCount: item.statistics?.likeCount ?? "0",
    publishedAt: item.snippet?.publishedAt ?? "",
    channelTitle: item.snippet?.channelTitle ?? "",
    duration: item.contentDetails?.duration ?? "",
    thumbnail:
      item.snippet?.thumbnails?.high?.url ??
      item.snippet?.thumbnails?.default?.url ??
      null,
  };
}
