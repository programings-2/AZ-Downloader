# AZ Downloader PRO

تطبيق تنزيل وسائط من مواقع التواصل، بواجهة عربية أصلية (RTL) ومحرك استخراج مبني على `yt-dlp`.

- **الواجهة:** Flutter (Android APK + نسخة ويب).
- **المحرك:** خدمة Python صغيرة (`server/api.py`) تستخدم `yt-dlp` + `ffmpeg`.
- **الروابط:** تُمرَّر كرموز (sha256) بين التطبيق والخادم، فلا يُكشف رابط الوسيط ولا يمكن استخدام الخادم كوسيط مفتوح.

---

## نطاق الدعم: أي رابط فيديو

المحرك يعمل بأربع طبقات متتالية، فلا يتوقف عند فشل الأولى:

| الطبقة | ماذا تفعل | مثال |
|---|---|---|
| 1. رابط مباشر | يفحص نوع المحتوى ويخدمه كما هو | `.../video.mp4`, `.mp3`, `.jpg` |
| 2. مستخرج yt-dlp | أكثر من 1800 موقع | يوتيوب، تيك توك، إكس، فيسبوك، إنستغرام… |
| 3. المستخرج العام | أي صفحة تحتوي وسائط مضمّنة | مواقع الأخبار والمدونات |
| 4. تحليل HTML | `og:video`, `twitter:player:stream`, JSON-LD, `<video>`, `<source>`, iframes | مواقع بلا مستخرج |

**بث HLS** يُحوَّل إلى MP4 بـffmpeg دون إعادة ترميز (`-c copy`) ليعمل على كل الأجهزة.
**رموز الأخطاء** التي يميّزها الخادم: `login`, `drm`, `geo`, `live`, `unsupported`، ولكل رمز رسالة عربية واضحة في التطبيق.


## 1) تشغيل محرك التنزيل (Backend)

```bash
pip install -r server/requirements.txt   # yt-dlp
sudo apt install -y ffmpeg               # لدمج الصوت مع الفيديو
python3 server/api.py 8080
```

نقاط النهاية:

| المسار | الوصف |
|---|---|
| `GET /api/health` | حالة الخدمة وإصدار yt-dlp |
| `GET /api/resolve?url=` | استخراج العنوان والجودات |
| `GET /api/stream?t=&n=` | بثّ الملف مع دعم Range |
| `GET /api/img?t=` | صورة المعاينة |

**خيارات:** ضع ملف `server/cookies.txt` لتفعيل المواقع التي تتطلب تسجيل دخول (يوتيوب، إنستغرام).

### النشر عبر Docker

```bash
docker build -t az-downloader-api .
docker run -p 8080:8080 az-downloader-api
```

### النشر على Render (طبقة مجانية)

المستودع يحتوي `render.yaml` جاهزًا: Render → **New → Blueprint** → اختر المستودع → Deploy.
سيحصل على رابط مثل `https://az-downloader-api.onrender.com`.

---

## 2) بناء التطبيق

```bash
flutter pub get

flutter build apk --release                        # Android
flutter build web -t lib/main_web.dart --release    # نسخة الويب
```

ملف الـAPK: `build/app/outputs/flutter-apk/app-release.apk`.

### ربط التطبيق بالخادم

عنوان الخادم مكتوب في `assets/ui/core.js` داخل الثابت `AZ_SERVER`، ويمكن تجاوزه بدون تعديل الكود:

- نسخة الويب: أضف `?server=https://your-server` إلى الرابط.
- التطبيق: `localStorage["az-server"]` أو إعادة بناء بعد تغيير `AZ_SERVER`.

---

## 3) بنية المشروع

```
lib/            واجهة Flutter (Android + Web bridge)
assets/ui/      واجهة HTML/CSS/JS المشتركة (app.js, core.js, style.css)
server/api.py   محرك الاستخراج والبث
.github/        بناء APK ونشر الويب تلقائيًا
Dockerfile      صورة الخدمة
render.yaml     نشر بنقرة واحدة
```

---

## 4) ما يعمل

| الموقع | الحالة |
|---|---|
| تيك توك | ✅ فيديو H.264 + MP3 |
| إكس / تويتر | ✅ حتى 1080p |
| فيسبوك | ✅ 720p / 360p |
| يوتيوب | ⚠️ الاستخراج يعمل، والتنزيل يحتاج `cookies.txt` من عنوان IP غير محجوب |
| إنستغرام | ⚠️ المنشورات العامة، والخاصة تحتاج `cookies.txt` |
| PeerTube · Mastodon · روابط مباشرة | ✅ |

---

## الترخيص

راجع `LICENSE-lucide` لأصول الأيقونات.
