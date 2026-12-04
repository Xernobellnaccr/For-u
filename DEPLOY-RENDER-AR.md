# نشر لأجلك 0.4 على Render مجاناً

## قبل البدء
- حساب GitHub وحساب Render.
- مفتاح Gemini API اختياري أولاً؛ الموقع يعمل بدونه لكن التوليد الحقيقي لا يعمل.
- لا ترفع ملف `.env` أو مفاتيح API إلى GitHub.

## 1) رفع المشروع إلى GitHub
1. افتح https://github.com وسجّل الدخول.
2. أنشئ مستودعاً باسم `laajlik` ويمكن جعله Private.
3. ارفع محتويات مجلد `laajlik-v04` إلى المستودع، وليس ملف ZIP نفسه.
4. تأكد من رفع `render.yaml` و`package.json` و`server.js` ومجلدي `public` و`data`.

## 2) النشر على Render
1. افتح https://dashboard.render.com
2. اختر New ثم Blueprint.
3. اربط حساب GitHub واختر مستودع `laajlik`.
4. راجع إعدادات `render.yaml` وابدأ النشر بخطة Free.

إذا لم يظهر Blueprint، أنشئ Web Service واستخدم:
- Build Command: `npm install`
- Start Command: `npm start`
- Instance Type: `Free`
- Health Check Path: `/api/health`

## 3) إضافة مفتاح Gemini
من صفحة الخدمة في Render افتح Environment وأضف `GEMINI_API_KEY` والصق مفتاح Google AI Studio. اترك `AI_PROVIDER=gemini` و`GEMINI_MODEL=gemini-3.5-flash-lite` ثم احفظ وأعد النشر.

## 4) فتح الموقع
بعد نجاح النشر سيعطيك Render رابطاً عاماً ينتهي بـ `onrender.com`. اسم النطاق النهائي يتوقف على توفر الاسم.

## قيود الخطة المجانية
- الخدمة تنام بعد 15 دقيقة من عدم النشاط وقد تتأخر أول زيارة بعدها نحو دقيقة.
- نظام ملفات الخادم مؤقت؛ لا تحفظ عليه قاعدة بيانات دائمة.
- المسودات الحالية محفوظة في localStorage داخل متصفح كل أستاذ، وليست مكتبة مركزية.
- خطة Render المجانية مناسبة للتجربة وليست ضماناً لاستضافة إنتاجية مستمرة.
