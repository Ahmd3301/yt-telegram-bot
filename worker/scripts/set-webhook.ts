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

async function main(): Promise<void> {
  const url = process.argv[2];
  if (!url) {
    console.error("Usage: npm run set-webhook -- https://your-worker.workers.dev/webhook");
    process.exit(1);
  }
  const env = loadDotEnvVars();
  const token = env.TELEGRAM_BOT_TOKEN;
  const secret = env.WEBHOOK_SECRET;
  if (!token) {
    console.error("❌ TELEGRAM_BOT_TOKEN missing in .dev.vars");
    process.exit(1);
  }
  const res = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      url,
      secret_token: secret,
      allowed_updates: ["message", "callback_query"],
    }),
  });
  console.log(JSON.stringify(await res.json(), null, 2));
}

main().catch((err) => {
  console.error("❌", err.message);
  process.exit(1);
});
