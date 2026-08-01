import json
import os
import shutil
import subprocess
import sys
from datetime import datetime, timezone

import mimetypes
import requests
import yt_dlp
from upstash_redis import Redis

PLATFORM = "youtube"
SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, "..", "..", ".."))
VIDEO_ID = os.environ["VIDEO_ID"]
QUALITY = os.environ["QUALITY"]
CHAT_ID = int(os.environ["CHAT_ID"])
MESSAGE_ID = int(os.environ["MESSAGE_ID"])
ASSET_KEY = os.environ["ASSET_KEY"]
TOKEN = os.environ["TELEGRAM_BOT_TOKEN"]

API_BASE = f"http://localhost:8081/bot{TOKEN}"
URL = f"https://www.youtube.com/watch?v={VIDEO_ID}"
WORKDIR = "work"
MAX_SIZE = 1_950_000_000

redis = Redis(
    url=os.environ["UPSTASH_REDIS_REST_URL"],
    token=os.environ["UPSTASH_REDIS_REST_TOKEN"],
)

FORMAT_VIDEO = {
    "360p": "bestvideo[height<=360][ext=mp4]/best[height<=360][ext=mp4]/bestvideo[height<=360]/best[height<=360]",
    "480p": "bestvideo[height<=480][ext=mp4]/best[height<=480][ext=mp4]/bestvideo[height<=480]/best[height<=480]",
    "720p": "bestvideo[height<=720][ext=mp4]/best[height<=720][ext=mp4]/bestvideo[height<=720]/best[height<=720]",
    "1080p": "bestvideo[height<=1080][ext=mp4]/best[height<=1080][ext=mp4]/bestvideo[height<=1080]/best[height<=1080]",
}

STATUS_MESSAGES = {
    "DOWNLOADING": {
        "en": "📥 Downloading...",
        "ar": "📥 جارٍ التحميل...",
        "ru": "📥 Загрузка...",
    },
    "MUXING": {
        "en": "🎬 Muxing...",
        "ar": "🎬 الدمج...",
        "ru": "🎬 Объединение...",
    },
    "UPLOADING": {
        "en": "📤 Uploading...",
        "ar": "📤 جارٍ الرفع...",
        "ru": "📤 Загрузка на сервер...",
    },
    "DONE": {
        "en": "✅ Done",
        "ar": "✅ تم",
        "ru": "✅ Готово",
    },
    "FAILED": {
        "en": "❌ Download failed. Please try again.",
        "ar": "❌ فشل التحميل. حاول مجدداً.",
        "ru": "❌ Ошибка загрузки. Попробуй ещё раз.",
    },
    "TOO_BIG": {
        "en": "⚠️ The file size exceeds the allowed limit. Try a lower quality.",
        "ar": "⚠️ حجم الملف يتجاوز الحد المسموح. جرّب جودة أقل.",
        "ru": "⚠️ Размер файла превышает лимит. Попробуй качество ниже.",
    },
}


def resolve_cookie_file() -> str:
    candidates = [
        os.environ.get("YTDLP_COOKIES_FILE", "").strip(),
        os.path.join(REPO_ROOT, "www.youtube.com_cookies.txt"),
        os.path.join(REPO_ROOT, "youtube_cookies.txt"),
    ]
    for candidate in candidates:
        if not candidate:
            continue
        if os.path.isfile(candidate) and os.path.getsize(candidate) > 0:
            return candidate
    raise FileNotFoundError(
        "YouTube cookies file not found. Set YTDLP_COOKIES_FILE or provide "
        "www.youtube.com_cookies.txt in the repository root."
    )


COOKIE_FILE = resolve_cookie_file()


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def lang_of(chat_id: int) -> str:
    lang = redis.hget(f"user:{chat_id}", "language")
    return lang if lang in ("ar", "ru") else "en"


def msg_for(status: str, chat_id: int) -> str:
    return STATUS_MESSAGES[status][lang_of(chat_id)]


def set_status(status: str, error: str = "") -> None:
    fields = {"status": status, "updated_at": now_iso()}
    if error:
        fields["error"] = error
    redis.hset(ASSET_KEY, values=fields)


def edit(chat_id: int, message_id: int, text: str) -> None:
    try:
        requests.post(
            f"{API_BASE}/editMessageText",
            json={"chat_id": chat_id, "message_id": message_id, "text": text},
            timeout=30,
        )
    except Exception:
        pass


def delete_message(chat_id: int, message_id: int) -> None:
    try:
        requests.post(
            f"{API_BASE}/deleteMessage",
            json={"chat_id": chat_id, "message_id": message_id},
            timeout=30,
        )
    except Exception:
        pass


def current_waiting():
    wkey = f"waiting:{PLATFORM}:{VIDEO_ID}:{QUALITY}"
    entries = []
    for raw in redis.lrange(wkey, 0, -1):
        try:
            if isinstance(raw, str):
                entries.append(json.loads(raw))
            elif isinstance(raw, dict):
                entries.append(raw)
        except Exception:
            continue
    return entries, wkey


def cleanup_workdir() -> None:
    shutil.rmtree(WORKDIR, ignore_errors=True)


def fail(reason: str) -> None:
    set_status("FAILED", reason)
    if reason == "too_big":
        text = STATUS_MESSAGES["TOO_BIG"][lang_of(CHAT_ID)]
    else:
        text = STATUS_MESSAGES["FAILED"][lang_of(CHAT_ID)]
    edit(CHAT_ID, MESSAGE_ID, text)
    entries, wkey = current_waiting()
    for entry in entries:
        edit(entry["chat_id"], entry["message_id"], text)
    redis.delete(f"lock:{PLATFORM}:{VIDEO_ID}:{QUALITY}")
    redis.delete(wkey)
    redis.delete(f"user:{CHAT_ID}")
    for entry in entries:
        redis.delete(f"user:{entry['chat_id']}")
    cleanup_workdir()
    try:
        redis.decr("stats:active_actions")
    except Exception:
        pass
    sys.exit(1)


progress_pct = [0]


def progress_hook(data) -> None:
    if data.get("status") == "downloading":
        total = data.get("total_bytes") or data.get("total_bytes_estimate") or 0
        downloaded = data.get("downloaded_bytes") or 0
        if total > 0:
            pct = int(downloaded * 100 / total)
            if pct != progress_pct[0] and pct % 10 == 0:
                progress_pct[0] = pct
                edit(CHAT_ID, MESSAGE_ID, f"{msg_for('DOWNLOADING', CHAT_ID)} {pct}%")


CLIENT_SETS = [
    ["default", "web_safari"],
    ["android"],
    ["tv"],
    ["web_embedded"],
    ["ios"],
]


def _bot_blocked(exc: Exception) -> bool:
    message = str(exc)
    return any(
        token in message
        for token in (
            "Sign in to confirm",
            "not a bot",
            "Requested format is not available",
            "Player API returned error code",
            "nsig",
            "SABR-only",
        )
    )


def download_stream(fmt: str, tag: str) -> str:
    last_error: Exception | None = None
    for clients in CLIENT_SETS:
        opts = {
            "format": fmt,
            "outtmpl": os.path.join(WORKDIR, f"{tag}.%(ext)s"),
            "noplaylist": True,
            "quiet": True,
            "no_warnings": True,
            "cookiefile": COOKIE_FILE,
            "js_runtimes": {"node": {}},
            "remote_components": ["ejs:github"],
            "progress_hooks": [progress_hook],
            "extractor_args": {"youtube": {"player_client": clients}},
        }
        try:
            with yt_dlp.YoutubeDL(opts) as ydl:
                info = ydl.extract_info(URL, download=True)
                return info["requested_downloads"][0]["filepath"]
        except Exception as exc:
            last_error = exc
            if not _bot_blocked(exc):
                raise
    assert last_error is not None
    raise last_error


def merge(video_file: str, audio_file: str, output: str) -> None:
    subprocess.run(
        ["ffmpeg", "-y", "-i", video_file, "-i", audio_file, "-c", "copy", output],
        check=True,
        capture_output=True,
    )


def merge_smart(video_file: str, audio_file: str) -> str:
    for output in ("final.mp4", "final.webm"):
        try:
            merge(video_file, audio_file, os.path.join(WORKDIR, output))
            return os.path.join(WORKDIR, output)
        except Exception:
            continue
    raise RuntimeError("merge failed: incompatible codecs")


def mime_for(path: str) -> str:
    guessed = mimetypes.guess_type(path)[0]
    return guessed or "application/octet-stream"


def upload(filepath: str) -> str:
    ext = os.path.splitext(filepath)[1].lstrip(".")
    if QUALITY == "audio":
        method = "sendAudio"
        field = "audio"
    else:
        method = "sendVideo"
        field = "video"
    data = {"chat_id": str(CHAT_ID)}
    if QUALITY != "audio":
        data["supports_streaming"] = "true"
    filename = f"{field}.{ext}"
    with open(filepath, "rb") as f:
        resp = requests.post(
            f"{API_BASE}/{method}",
            data=data,
            files={field: (filename, f, mime_for(filepath))},
            timeout=600,
        )
    payload = resp.json()
    if not payload.get("ok"):
        raise RuntimeError(payload.get("description", "upload failed"))
    return payload["result"][field]["file_id"]


def send_cached(chat_id: int, file_id: str) -> None:
    method = "sendAudio" if QUALITY == "audio" else "sendVideo"
    field = "audio" if QUALITY == "audio" else "video"
    try:
        requests.post(
            f"{API_BASE}/{method}",
            json={"chat_id": chat_id, field: file_id},
            timeout=60,
        )
    except Exception:
        pass


def success_cleanup(entries: list) -> None:
    redis.delete(f"lock:{PLATFORM}:{VIDEO_ID}:{QUALITY}")
    redis.delete(f"user:{CHAT_ID}")
    for entry in entries:
        redis.delete(f"user:{entry['chat_id']}")
    cleanup_workdir()
    try:
        redis.decr("stats:active_actions")
    except Exception:
        pass


def run() -> None:
    os.makedirs(WORKDIR, exist_ok=True)
    try:
        set_status("DOWNLOADING")
        edit(CHAT_ID, MESSAGE_ID, msg_for("DOWNLOADING", CHAT_ID))

        if QUALITY == "audio":
            audio_file = download_stream("bestaudio[ext=m4a]/bestaudio/best", "audio")
            ext = os.path.splitext(audio_file)[1].lower()
            if ext not in (".m4a", ".mp3", ".ogg"):
                set_status("MUXING")
                edit(CHAT_ID, MESSAGE_ID, msg_for("MUXING", CHAT_ID))
                final = os.path.join(WORKDIR, "final.m4a")
                subprocess.run(
                    ["ffmpeg", "-y", "-i", audio_file, "-c:a", "aac", "-b:a", "128k", final],
                    check=True,
                    capture_output=True,
                )
            else:
                final = audio_file
        else:
            video_file = download_stream(FORMAT_VIDEO[QUALITY], "video")
            audio_file = download_stream("bestaudio[ext=m4a]/bestaudio/best", "audio")
            set_status("MUXING")
            edit(CHAT_ID, MESSAGE_ID, msg_for("MUXING", CHAT_ID))
            final = merge_smart(video_file, audio_file)

        size = os.path.getsize(final)
        if size > MAX_SIZE:
            fail("too_big")

        redis.hset(ASSET_KEY, values={"size": str(size)})
        set_status("UPLOADING")
        edit(CHAT_ID, MESSAGE_ID, msg_for("UPLOADING", CHAT_ID))

        file_id = upload(final)
        redis.hset(ASSET_KEY, values={
            "telegram_file_id": file_id,
            "size": str(size),
        })
        set_status("CACHED")

        entries, wkey = current_waiting()
        delete_message(CHAT_ID, MESSAGE_ID)
        for entry in entries:
            send_cached(entry["chat_id"], file_id)
            delete_message(entry["chat_id"], entry["message_id"])
        redis.delete(wkey)
        success_cleanup(entries)
    except SystemExit:
        raise
    except Exception as exc:
        fail(str(exc))


if __name__ == "__main__":
    run()
