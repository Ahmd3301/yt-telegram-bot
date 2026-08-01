# YouTube → Telegram Bot | مواصفات المشروع الكاملة

> هذا الملف هو المرجع الوحيد للمعمارية والقرارات. لا تُغيّر أي قرار معماري هنا دون توضيح صريح.
> **نفّذ كل مرحلة بالترتيب. بعد كل مرحلة: شغّل اختبار التحقق المذكور، تأكد من نجاحه، ثم انتقل للمرحلة التالية. لا تنتقل لمرحلة جديدة قبل أن يعمل اختبار المرحلة الحالية بنجاح.**

---

## 0. نظرة عامة على المعمارية

النظام مقسم لأربعة أجزاء مستقلة تمامًا عن بعضها، لا يعرف أي جزء تفاصيل تنفيذ الجزء الآخر:

```
Telegram (واجهة المستخدم)
    ↓ webhook
Cloudflare Worker (العقل: يستقبل، يقرر، يطلق GitHub Action)
    ↓ يقرأ/يكتب          ↓ يطلق (fire-and-forget)
Redis Upstash (الذاكرة المشتركة)   GitHub Action (العامل: تحميل + دمج + رفع)
                                        ↑ يقرأ/يكتب
                                    (نفس Redis)
```

**قاعدة صارمة:** لا يوجد اتصال مباشر بين Cloudflare Worker وGitHub Action في أي اتجاه بعد لحظة الإطلاق. الوسيط الوحيد بينهما هو Redis.

النظام **Asset-Based** وليس User-Based: الوحدة الأساسية للمعالجة هي `platform:video_id:quality`، وليس المستخدم أو الطلب. لو 100 مستخدم طلبوا نفس الـ Asset، تتم معالجته مرة واحدة فقط.

---

## 1. القرارات المعمارية المُثبّتة (لا تُناقش، فقط تُنفّذ)

| القرار | التفصيل |
|---|---|
| نمط GitHub Action | Ephemeral (job قصيرة لكل Asset تبدأ وتنتهي، ليست long-running) |
| آلية الإطلاق | GitHub **Workflow Dispatch** (وليس Repository Dispatch) |
| الاعتماد على التزامن | حد GitHub الطبيعي (~20 job متزامنة على public repo)، لا حاجة لإدارة إضافية |
| بنية Asset في Redis | **Hash** (ليس JSON string) — لتفادي race conditions في التحديث الجزئي |
| منع تكرار المعالجة | `SETNX` على مفتاح `lock:` منفصل قبل أي عملية أخرى |
| Waiting List | Redis List (`RPUSH`) من عناصر JSON `{chat_id, message_id}` |
| User Lock | Hash بـ **TTL إجباري** (15-20 دقيقة) كشبكة أمان ضد التعليق الدائم |
| حالات الـ Asset | `NEW → DOWNLOADING → MUXING → UPLOADING → CACHED`, أو `FAILED` عند أي خطأ |
| عند الفشل | `FAILED` فوري، بدون إعادة محاولة تلقائية، المستخدم يعيد الطلب يدويًا |
| تحديثات التقدم | GitHub Action → Telegram مباشرة (لا تمر عبر Worker إطلاقًا) |
| رفع الفيديو | عبر **local Bot API server** (`evilfreelancer/docker-telegram-bot-api`) وليس `api.telegram.org` مباشرة — لدعم ملفات حتى 2GB |
| الدمج (Muxing) | `ffmpeg -c copy` فقط — نسخ streams بدون إعادة ترميز، سريع (ثوانٍ) |
| الإرسال من الكاش | Cloudflare Worker نفسه يرسل الفيديو للمستخدم عبر `sendVideo` بـ `file_id` المخزّن — بدون رفع جديد وبدون تشغيل Action |
| اللغات | English (افتراضية، **لا تُخزَّن**) / Arabic / Russian (تُخزَّن في `user:{chat_id}.language` عند التغيير فقط) |
| عرض أزرار اللغة | الثلاث خيارات تظهر دائمًا معًا: 🇬🇧 English / 🇸🇦 عربي / 🇷🇺 Русский |
| تخزين الترجمات | كائن JS واحد بسيط داخل كود الـ Worker (بدون ملفات JSON منفصلة) |

---

## 2. مفاتيح Redis (المرجع الوحيد للتسمية — لا تُستخدم أي صيغة أخرى)

```
asset:{platform}:{video_id}:{quality}     → Hash
lock:{platform}:{video_id}:{quality}      → String ("1"), يُستخدم مع SETNX فقط
waiting:{platform}:{video_id}:{quality}   → List من JSON: {"chat_id":123,"message_id":55}
user:{chat_id}                            → Hash (processing, asset_key, language, locked_at) + TTL
stats:downloads_total                     → Counter
stats:cache_hits                          → Counter
stats:active_actions                      → Counter
```

### حقول `asset:*` Hash:
```
status            = NEW | DOWNLOADING | MUXING | UPLOADING | CACHED | FAILED
telegram_file_id  = ""
worker_id         = ""
created_at        = ISO timestamp
updated_at        = ISO timestamp
size              = "0"
error              = ""
```

### حقول `user:{chat_id}` Hash:
```
processing = "true" | "false"
asset_key  = ""
language   = "ar" | "ru"   (لا يُكتب الحقل أصلاً لو اللغة English)
locked_at  = ISO timestamp
```

**قاعدة Atomicity الحرجة:** قبل أي إنشاء Asset جديد، يجب أولاً تنفيذ:
```
SETNX lock:{platform}:{video_id}:{quality} "1"
```
- نتيجة `1` (نجح) → هذا أول طلب، تابع بإنشاء Asset وإطلاق Action.
- نتيجة `0` (Key موجود) → إما Asset قيد المعالجة (أضف لـ Waiting List) أو منتهي (أرسل من الكاش).

---

## 3. أوامر البوت

| الأمر | الوظيفة |
|---|---|
| `/start` | رسالة ترحيب + شرح مختصر لطريقة الاستخدام |
| `/help` | شرح تفصيلي لكيفية إرسال رابط والحصول على فيديو |
| `/language` | عرض الأزرار الثلاثة، وعند الاختيار: تحديث `user:{chat_id}.language` (لا يُكتب شيء لو اختار English) |

---

## 4. تدفق تجربة المستخدم الكامل

### الخطوة 1: استقبال رابط يوتيوب
المستخدم يرسل رابط. الـ Worker يستخرج `video_id` (يدعم صيغ: `youtube.com/watch?v=`, `youtu.be/`, مع أو بدون query params زيادة مثل `?si=`).

### الخطوة 2: جلب المعلومات + فحص الكاش
- استدعاء YouTube Data API v3 (`videos` endpoint، أجزاء `snippet,statistics,contentDetails`)
- لكل جودة من الخمسة (`360p, 480p, 720p, 1080p, audio`)، فحص `asset:youtube:{video_id}:{quality}` — هل `status == CACHED`؟

### الخطوة 3: إرسال رسالة المعلومات
```
[Thumbnail]
{title}

👁 {viewCount} 👍 {likeCount}
📥 {publishedAt}
👤 {channelTitle}
🕒 {duration}

I can download this tracks:
```
أزرار (inline keyboard):
```
📹 360p   📹 480p
📹 720p   📹 1080p
🔉 Audio
```
أي جودة مُخزّنة بالفعل في الكاش تُعرض بـ 📛 قبل النص، مثال: `📛 📹 360p`

### الخطوة 4: عند ضغط زر جودة

**أولاً:** تحقق من User Lock (`user:{chat_id}.processing`):
- لو `true` وليس لنفس الـ asset المطلوب → ارفض برسالة "لديك طلب قيد التنفيذ بالفعل"
- لو `true` ولنفس الـ asset (ضغطة مكررة) → تجاهل بصمت (لا رسالة خطأ مزعجة)

**بعدها، ثلاث حالات ممكنة:**

**الحالة أ — CACHED:**
Worker يرسل الفيديو مباشرة عبر `sendVideo` بـ `telegram_file_id` المخزّن. لا Action، لا انتظار. تحديث `stats:cache_hits`.

**الحالة ب — أول طلب لهذا الـ Asset (lock نجح):**
1. إنشاء سجل `asset:*` بحالة `NEW`
2. تفعيل User Lock بـ TTL
3. إطلاق GitHub Workflow Dispatch مع inputs: `video_id, quality, chat_id, message_id, asset_key`
4. تحديث `stats:downloads_total`

**الحالة ج — Asset قيد المعالجة (lock فشل، status ليس CACHED):**
إضافة `{chat_id, message_id}` إلى `waiting:*`، إرسال رسالة "الفيديو قيد التجهيز، سيصلك تلقائيًا".

### الخطوة 5: أثناء عمل GitHub Action
تحديثات متتالية عبر `editMessageText` مباشرة لنفس `message_id` (بدون المرور بالـ Worker):
```
⏳ Preparing...
📥 Downloading...
🎬 Muxing...
📤 Uploading...
✅ Done
```
(بالإضافة لنسخة عربية/روسية حسب `user:{chat_id}.language`)

### الخطوة 6: عند اكتمال الرفع
1. Action ترسل الفيديو للطالب الأول عبر local Bot API server (رفع فعلي بالبايتات — المرة الوحيدة)
2. تحصل على `file_id` من رد Telegram
3. تحدّث `asset:*`: `status=CACHED`, `telegram_file_id={file_id}`
4. تقرأ `waiting:*`، وترسل لكل مستخدم فيها الفيديو بنفس `file_id` (بدون رفع جديد)
5. تحذف `waiting:*` بالكامل
6. تحذف `lock:*` و `user:{chat_id}` لكل من عولج

### حالات الفشل (يجب تنفيذها بدقة)

| الحالة | التصرف |
|---|---|
| فشل التحميل/الدمج عند أي نسبة | `status=FAILED`, `error="سبب مختصر"`, حذف `lock:*` و`user:{chat_id}`, رسالة فشل لكل من في الطابور + الطالب الأول |
| حجم الملف بعد الدمج يتجاوز حد Bot API المحلي (~2GB) | **لا تحاول الرفع أصلاً**، تحقق من الحجم أولاً، ثم `FAILED` برسالة "الحجم يتجاوز الحد المسموح، جرّب جودة أقل" |
| أي خطأ غير متوقع | `FAILED` + تنظيف كامل (لا تترك lock أو ملفات مؤقتة) |

---

## 5. Cloudflare Worker — المواصفات التقنية

**اللغة:** TypeScript

**المكتبات:**
- `@upstash/redis` — للتعامل مع Redis عبر REST (لا حاجة لـ TCP client)
- Fetch API مباشر (built-in) — للتواصل مع Telegram Bot API و GitHub API. لا تستخدم Octokit أو مكتبات Telegram كاملة؛ الاستخدام محدود ولا يبرر الحجم الإضافي.
- Zod (اختياري) — فقط إذا تعقّد التحقق من شكل الـ webhook payload

**الأسرار المطلوبة (`wrangler secret put`):**
```
TELEGRAM_BOT_TOKEN
YOUTUBE_API_KEY
UPSTASH_REDIS_REST_URL
UPSTASH_REDIS_REST_TOKEN
GITHUB_PAT
```

**مسؤوليات الـ Worker (فقط):**
- استقبال Telegram Webhook والتحقق من صحته
- استخراج video_id من الرابط
- استدعاء YouTube Data API v3
- بناء رسالة المعلومات وأزرار الجودة
- قراءة/كتابة Redis (فحص الكاش، الأقفال، الطوابير)
- إطلاق GitHub Workflow Dispatch عند الحاجة
- إرسال الفيديو من الكاش (fire عبر sendVideo بـ file_id)
- معالجة أوامر `/start`, `/help`, `/language`

**ممنوع على الـ Worker:** أي تحميل، أي ffmpeg، أي Docker، أي رفع ملف جديد (فقط file_id من الكاش).

---

## 6. GitHub Action — المواصفات التقنية

**اللغة:** Python (لاستخدام `yt-dlp` كمكتبة مباشرة مع progress hooks، بدلًا من subprocess)

**الأدوات والمكتبات:**
```
yt-dlp          (Python package)
ffmpeg           (نظام، عبر apt أو مثبّت مسبقًا على runner)
upstash-redis    (Python SDK الرسمي)
requests         (للتواصل مع local Bot API server)
```

**Service Container إجباري:**
```yaml
services:
  telegram-bot-api:
    image: evilfreelancer/docker-telegram-bot-api:latest
    env:
      TELEGRAM_API_ID: ${{ secrets.TELEGRAM_API_ID }}
      TELEGRAM_API_HASH: ${{ secrets.TELEGRAM_API_HASH }}
      TELEGRAM_LOCAL: "true"
    ports:
      - 8081:8081
```

**أسرار GitHub المطلوبة (Repository Secrets):**
```
TELEGRAM_BOT_TOKEN
TELEGRAM_API_ID
TELEGRAM_API_HASH
UPSTASH_REDIS_REST_URL
UPSTASH_REDIS_REST_TOKEN
```

**Workflow Inputs (عبر workflow_dispatch):**
```yaml
inputs:
  video_id:
    required: true
    type: string
  quality:
    required: true
    type: choice
    options: [360p, 480p, 720p, 1080p, audio]
  chat_id:
    required: true
    type: string
  message_id:
    required: true
    type: string
  asset_key:
    required: true
    type: string
```

**خطوات الـ Job بالترتيب:**
1. Checkout + تثبيت `yt-dlp`, `ffmpeg` (عبر pip/apt، يُفضّل استخدام cache actions لتسريع الإقلاع)
2. تحديث Redis: `status=DOWNLOADING`
3. تحديث رسالة Telegram: "📥 Downloading..."
4. تحميل الفيديو (وملف الصوت المنفصل لو الجودة تتطلب ذلك) عبر `yt-dlp` كمكتبة Python
5. عند نجاح التحميل: تحديث Redis `status=MUXING` + رسالة Telegram
6. دمج بـ `ffmpeg -c copy` (بدون إعادة ترميز)
7. فحص حجم الملف الناتج — إذا تجاوز الحد: `FAILED` وتوقف هنا
8. تحديث Redis `status=UPLOADING` + رسالة Telegram
9. رفع الملف عبر local Bot API server (`localhost:8081`) بـ `sendVideo`
10. استخراج `file_id` من الرد
11. تحديث Redis: `status=CACHED`, `telegram_file_id`
12. قراءة `waiting:*`، إرسال لكل مستخدم فيها بنفس `file_id`
13. تنظيف: حذف `waiting:*`, `lock:*`, `user:{chat_id}` (لكل من عولج)، حذف الملفات المؤقتة محليًا

**عند أي فشل في أي خطوة من 4 إلى 9:** انتقل فورًا لمسار الفشل الموصوف في القسم 4، وتأكد من تنفيذ خطوة التنظيف (13) حتى في حالة الفشل.

---

## 7. الترجمات (i18n)

كائن JS واحد داخل كود الـ Worker، لا ملفات منفصلة:

```typescript
const messages = {
  en: { welcome: "...", help: "...", ... },
  ar: { welcome: "...", help: "...", ... },
  ru: { welcome: "...", help: "...", ... },
}
```

قاعدة الاختيار: `user:{chat_id}.language` إن وُجد، وإلا `"en"` افتراضيًا (بدون كتابة أي شيء في Redis لهذه الحالة الافتراضية).

أزرار `/language` تظهر دائمًا بالثلاث لغات معًا بغض النظر عن اللغة الحالية:
```
🇬🇧 English   🇸🇦 عربي   🇷🇺 Русский
```

---

## 8. متغيرات البيئة / الأسرار — قائمة كاملة

> ⚠️ القيم الفعلية لا تُكتب في أي ملف داخل الـ repo أو أي مكان نصي. تُدخل فقط عبر `wrangler secret put` (للـ Worker) أو GitHub Secrets UI (للـ Action). القيم أدناه placeholders فقط.

### Cloudflare Worker Secrets
```
TELEGRAM_BOT_TOKEN=<من BotFather>
YOUTUBE_API_KEY=<من Google Cloud Console>
UPSTASH_REDIS_REST_URL=<من Upstash Dashboard>
UPSTASH_REDIS_REST_TOKEN=<من Upstash Dashboard>
GITHUB_PAT=<Fine-grained token، صلاحية Actions: Read and write على هذا الـ repo فقط>
```

### GitHub Repository Secrets
```
TELEGRAM_BOT_TOKEN=<نفس القيمة أعلاه>
TELEGRAM_API_ID=<من my.telegram.org>
TELEGRAM_API_HASH=<من my.telegram.org>
UPSTASH_REDIS_REST_URL=<نفس القيمة أعلاه>
UPSTASH_REDIS_REST_TOKEN=<نفس القيمة أعلاه>
```

> ملاحظة أمان: إذا كانت أي من هذه القيم قد ظُهرت سابقًا في نص غير آمن (رسالة، محادثة، ملف مشترك)، يجب تجديدها (revoke + regenerate) قبل إدخالها هنا.

---

## 9. خطة التنفيذ المرحلية — نفّذ بالترتيب مع اختبار تحقق بعد كل مرحلة

### المرحلة 0: التهيئة
- إنشاء هيكل المشروع: `/worker` (Cloudflare) و `/.github/workflows` (Action)
- `wrangler.toml` أساسي
- **اختبار التحقق:** `wrangler dev` يعمل محليًا بدون أخطاء، ولو فيه route بسيط (`/health`) يرجع 200.

### المرحلة 1: Redis — الطبقة الأساسية
- كتابة دوال مساعدة (helper functions) للتعامل مع كل مفاتيح القسم 2: `getAsset`, `setAssetStatus`, `acquireLock`, `releaseLock`, `pushToWaitingList`, `getWaitingList`, `clearWaitingList`, `getUserLock`, `setUserLock`, `clearUserLock`
- **اختبار التحقق:** سكريبت اختبار مستقل (`test-redis.ts` أو ما يعادله) يقوم بـ: إنشاء asset وهمي → قراءته → تحديث حالته → التحقق من TTL على user lock → حذف كل شيء. يُطبع "✅ Redis layer OK" عند النجاح، ويتوقف بخطأ واضح عند الفشل.

### المرحلة 2: Cloudflare Worker — استقبال Webhook فقط
- Endpoint يستقبل POST من Telegram، يتحقق من صحة البنية، يطبع الرسالة الواردة (بدون منطق أعمال بعد)
- تسجيل الـ Webhook عند Telegram عبر `setWebhook` API
- **اختبار التحقق:** إرسال رسالة فعلية من تليجرام للبوت، والتأكد من وصولها لـ logs الـ Worker (`wrangler tail`).

### المرحلة 3: أوامر البوت الثابتة
- تنفيذ `/start`, `/help`, `/language` (بما فيها التبديل والتخزين في Redis)
- **اختبار التحقق:** إرسال كل أمر من تليجرام فعليًا، التأكد من الرد الصحيح، والتأكد من أن `/language` يحدّث Redis فعلًا (تحقق يدوي عبر Upstash console) وأن English لا يُخزَّن.

### المرحلة 4: استخراج الفيديو وعرض المعلومات
- استخراج video_id من أشكال الروابط المختلفة
- استدعاء YouTube Data API، بناء رسالة المعلومات والأزرار (بدون فحص كاش بعد)
- **اختبار التحقق:** إرسال رابط يوتيوب حقيقي، التأكد من ظهور thumbnail + بيانات صحيحة + 5 أزرار.

### المرحلة 5: منطق فحص الكاش وعرض 📛
- ربط عرض الأزرار بحالة Redis الفعلية لكل جودة
- **اختبار التحقق:** إدخال بيانات وهمية في Redis يدويًا (asset بحالة CACHED) لفيديو تجريبي، إرسال رابطه، والتأكد من ظهور 📛 في الجودة الصحيحة فقط.

### المرحلة 6: منطق الضغط على الأزرار (بدون تشغيل Action فعلي بعد)
- عند الضغط: فحص User Lock → فحص Asset (CACHED / DOWNLOADING / NEW) → التفريع الصحيح للحالات الثلاث (بدون استدعاء GitHub API فعليًا، فقط طباعة "سيتم إطلاق Action" للتأكد من صحة المنطق)
- **اختبار التحقق:** محاكاة الحالات الثلاث يدويًا عبر تعديل Redis وإرسال ضغطات، والتأكد من التفريع الصحيح لكل حالة، بما فيها رفض الطلب المكرر ورسالة الطابور.

### المرحلة 7: إطلاق GitHub Workflow Dispatch من الـ Worker
- الاستدعاء الفعلي لـ GitHub API
- **اختبار التحقق:** ضغط زر جودة حقيقي، والتأكد من ظهور run جديد في تبويب Actions بالـ repo خلال ثوانٍ، بالـ inputs الصحيحة.

### المرحلة 8: GitHub Action — التحميل فقط
- كتابة الـ workflow: استقبال الـ inputs، تحميل الفيديو فقط عبر yt-dlp (بدون دمج أو رفع بعد)، تحديث Redis وTelegram بالتقدم
- **اختبار التحقق:** تشغيل يدوي (workflow_dispatch من واجهة GitHub مباشرة) بفيديو قصير، التأكد من نجاح التحميل ووصول رسالة "📥 Downloading..." فعليًا في تليجرام.

### المرحلة 9: الدمج والرفع
- إضافة خطوات ffmpeg + رفع عبر local Bot API server
- **اختبار التحقق:** تشغيل كامل بفيديو قصير (أقل من دقيقة، جودة 360p)، التأكد من وصول الفيديو فعليًا للمستخدم عبر تيليجرام، وأن `telegram_file_id` تخزّن بشكل صحيح في Redis.

### المرحلة 10: معالجة الطابور (Waiting List)
- محاكاة طلبين لنفس الفيديو في نفس الوقت تقريبًا
- **اختبار التحقق:** التأكد من أن الطلب الثاني لا يُطلق Action جديدة، ويحصل على رسالة انتظار، ثم يستلم الفيديو تلقائيًا بعد اكتمال الأول.

### المرحلة 11: معالجة الفشل والتنظيف
- محاكاة فشل متعمد (رابط غير صالح، أو تعديل مؤقت لإجبار خطأ)
- **اختبار التحقق:** التأكد من `FAILED` الصحيحة، وصول رسالة الفشل، وأن `lock:*` و`user:{chat_id}` تُحذف فعليًا (لا يبقى المستخدم محظورًا).

### المرحلة 12: اختبار شامل من البداية للنهاية
- تجربة الرحلة الكاملة: `/start` → رابط → معلومات → ضغط جودة → انتظار → استلام الفيديو → إعادة إرسال نفس الرابط (يجب أن يظهر 📛 ويصل فوريًا من الكاش)
- تجربة `/language` والتأكد من ظهور الرسائل بلغة مختلفة
- **اختبار التحقق النهائي:** تشغيل السيناريو أعلاه بالكامل بدون أي تدخل يدوي في Redis، والتأكد من عمل كل خطوة تلقائيًا كما هو مخطط.

---

## 10. ملاحظات صارمة لـ opencode أثناء التنفيذ

- لا تنتقل لمرحلة جديدة قبل نجاح اختبار المرحلة الحالية فعليًا (ليس افتراضًا نظريًا).
- عند أي فشل في الاختبار، أصلح المشكلة في نفس المرحلة قبل المتابعة — لا تراكم الأخطاء للمراحل التالية.
- لا تُدرج أي قيمة سرية فعلية داخل الكود أو ملفات الإعداد أو الـ commits؛ استخدم فقط `env.SECRET_NAME` أو `${{ secrets.SECRET_NAME }}`.
- التزم بأسماء مفاتيح Redis كما وردت حرفيًا في القسم 2 — لا تُنشئ تنسيقًا بديلًا.
- الـ Worker لا يقوم بأي عملية تحميل/دمج/رفع تحت أي ظرف.
- الـ Action لا تتواصل مع الـ Worker مباشرة تحت أي ظرف — فقط عبر Redis.
