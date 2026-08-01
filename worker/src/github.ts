import type { Env } from "./types";

export interface DispatchInputs {
  video_id: string;
  quality: string;
  chat_id: string;
  message_id: string;
  asset_key: string;
}

export async function dispatchWorkflow(
  env: Env,
  inputs: DispatchInputs,
): Promise<boolean> {
  const url =
    `https://api.github.com/repos/${env.GITHUB_OWNER}/${env.GITHUB_REPO}` +
    `/actions/workflows/${env.WORKFLOW_FILE}/dispatches`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.GITHUB_PAT}`,
      "Content-Type": "application/json",
      "User-Agent": "yt-telegram-bot",
      "X-GitHub-Api-Version": "2022-11-28",
    },
    body: JSON.stringify({
      ref: env.GITHUB_REF,
      inputs,
    }),
  });
  return res.status === 204 || res.status === 201;
}
