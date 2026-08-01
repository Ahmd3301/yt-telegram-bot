import type { Language } from "./types";

export const messages: Record<
  Language,
  Record<string, string>
> = {
  en: {
    welcome:
      "👋 Welcome! I can download any YouTube video and send it to you here.\n\nJust paste a YouTube link and pick the quality you want.",
    help:
      "📖 How to use me:\n\n1. Copy any YouTube link (watch, shorts, youtu.be).\n2. Paste it here in the chat.\n3. I'll show you the video info and available qualities.\n4. Tap a quality button and wait — the video arrives automatically.\n\nOnce downloaded, the video is cached, so next time it arrives instantly.\n\nUse /language to change language.",
    language_prompt: "🌐 Choose your language:",
    language_saved: "✅ Language saved.",
    tracks_label: "I can download this tracks:",
    waiting:
      "⏳ This video is already being prepared for you. You'll receive it automatically once it's ready.",
    work_in_progress:
      "⏳ Work in progress... The video will be sent here automatically once ready.",
    processing:
      "⚠️ You already have a request in progress. Wait for it to finish first.",
    invalid_link: "⚠️ Please send a valid YouTube link.",
    video_not_found: "⚠️ Video not found. Check the link and try again.",
    failed: "❌ Download failed: {error}. Please try again.",
    too_big:
      "⚠️ The file size exceeds the limit allowed by Telegram. Try a lower quality.",
  },
  ar: {
    welcome:
      "👋 مرحباً! أستطيع تحميل أي فيديو من يوتيوب وإرساله لك هنا.\n\nفقط أرسل رابط يوتيوب واختر الجودة التي تريدها.",
    help:
      "📖 طريقة الاستخدام:\n\n1. انسخ أي رابط يوتيوب (watch، shorts، youtu.be).\n2. أرسله هنا في المحادثة.\n3. سأعرض لك معلومات الفيديو والجودات المتاحة.\n4. اضغط على زر الجودة وانتظر — سيصل الفيديو تلقائياً.\n\nبعد التحميل يُحفظ الفيديو في الكاش، فيصل في المرة القادمة فوراً.\n\nاستخدم /language لتغيير اللغة.",
    language_prompt: "🌐 اختر لغتك:",
    language_saved: "✅ تم حفظ اللغة.",
    tracks_label: "يمكنني تحميل هذه الجودات:",
    waiting: "⏳ هذا الفيديو قيد التجهيز بالفعل. سيصلك تلقائياً عند جاهزيتها.",
    work_in_progress:
      "⏳ جارٍ المعالجة... سيُرسل الفيديو هنا تلقائياً عند الانتهاء.",
    processing: "⚠️ لديك طلب قيد التنفيذ بالفعل. انتظر حتى يكتمل أولاً.",
    invalid_link: "⚠️ أرسل رابط يوتيوب صحيح.",
    video_not_found: "⚠️ الفيديو غير موجود. تأكد من الرابط وحاول مجدداً.",
    failed: "❌ فشل التحميل: {error}. حاول مجدداً.",
    too_big: "⚠️ حجم الملف يتجاوز الحد المسموح في تيليجرام. جرّب جودة أقل.",
  },
  ru: {
    welcome:
      "👋 Привет! Я могу скачать любое видео с YouTube и отправить его тебе сюда.\n\nПросто пришли ссылку на YouTube и выбери качество.",
    help:
      "📖 Как пользоваться:\n\n1. Скопируй любую ссылку YouTube (watch, shorts, youtu.be).\n2. Пришли её сюда в чат.\n3. Я покажу информацию о видео и доступные качества.\n4. Нажми кнопку качества и жди — видео придёт автоматически.\n\nПосле загрузки видео сохраняется в кэше, и в следующий раз приходит мгновенно.\n\nИспользуй /language для смены языка.",
    language_prompt: "🌐 Выбери язык:",
    language_saved: "✅ Язык сохранён.",
    tracks_label: "Я могу скачать такие дорожки:",
    waiting:
      "⏳ Это видео уже готовится. Ты получишь его автоматически, когда оно будет готово.",
    work_in_progress:
      "⏳ Идёт работа... Видео придёт сюда автоматически, когда будет готово.",
    processing:
      "⚠️ У тебя уже есть активный запрос. Дождись его завершения.",
    invalid_link: "⚠️ Отправь корректную ссылку на YouTube.",
    video_not_found: "⚠️ Видео не найдено. Проверь ссылку и попробуй ещё раз.",
    failed: "❌ Ошибка загрузки: {error}. Попробуй ещё раз.",
    too_big:
      "⚠️ Размер файла превышает лимит Telegram. Попробуй качество ниже.",
  },
};

export function t(lang: Language, key: string, vars?: Record<string, string>): string {
  let text = messages[lang][key] ?? messages.en[key] ?? key;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      text = text.replace(new RegExp(`\\{${k}\\}`, "g"), v);
    }
  }
  return text;
}
