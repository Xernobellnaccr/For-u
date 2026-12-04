import "dotenv/config";
import express from "express";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import HTMLtoDOCX from "@turbodocx/html-to-docx";
import { z } from "zod";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = Number(process.env.PORT || 3000);
const PROVIDER = (process.env.AI_PROVIDER || "gemini").toLowerCase();
const MODEL = PROVIDER === "openrouter"
  ? (process.env.OPENROUTER_MODEL || "openrouter/free")
  : (process.env.GEMINI_MODEL || "gemini-3.5-flash-lite");
const API_KEY = PROVIDER === "openrouter"
  ? process.env.OPENROUTER_API_KEY
  : process.env.GEMINI_API_KEY;
const MAX_OUTPUT = Math.min(8000, Math.max(1000, Number(process.env.AI_MAX_OUTPUT_TOKENS || 5000)));
const curriculum = JSON.parse(await fs.readFile(path.join(__dirname, "data/curriculum.json"), "utf8"));

app.disable("x-powered-by");
app.use(helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false }));
app.use(express.json({ limit: "1mb" }));

const aiLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 15,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "تم بلوغ حد الطلبات التجريبي. حاول لاحقاً." }
});

const assessmentInput = z.object({
  type: z.enum(["فرض", "اختبار", "واجب منزلي", "سلسلة تمارين"]),
  grade: z.enum(["الأولى متوسط", "الثانية متوسط", "الثالثة متوسط", "الرابعة متوسط"]),
  term: z.enum(["الفصل الأول", "الفصل الثاني", "الفصل الثالث"]),
  segment: z.string().max(180).default(""),
  lesson: z.string().min(2).max(220),
  difficulty: z.enum(["سهل", "متوسط", "متقدم", "متدرج"]),
  count: z.number().int().min(1).max(8),
  duration: z.string().max(40),
  totalMarks: z.number().int().min(1).max(20),
  schoolYear: z.string().max(30).default("2026 / 2027"),
  notes: z.string().max(1200).default(""),
  teacherReference: z.string().max(9000).default("")
});

const lessonInput = z.object({
  grade: z.enum(["الأولى متوسط", "الثانية متوسط", "الثالثة متوسط", "الرابعة متوسط"]),
  term: z.enum(["الفصل الأول", "الفصل الثاني", "الفصل الثالث"]),
  segment: z.string().max(180).default(""),
  lesson: z.string().min(2).max(220),
  duration: z.string().max(40),
  lessonType: z.enum(["درس جديد", "تطبيق", "إدماج", "معالجة"]),
  teacherReference: z.string().max(9000).default(""),
  notes: z.string().max(1200).default("")
});

const assessmentJsonSchema = {
  type: "object",
  properties: {
    documentTitle: { type: "string" },
    instructions: { type: "string" },
    totalPoints: { type: "integer" },
    exercises: {
      type: "array",
      items: {
        type: "object",
        properties: {
          title: { type: "string" },
          prompt: { type: "string" },
          solution: { type: "string" },
          points: { type: "integer" },
          skills: { type: "array", items: { type: "string" } },
          markingGuide: {
            type: "array",
            items: {
              type: "object",
              properties: { criterion: { type: "string" }, points: { type: "integer" } },
              required: ["criterion", "points"]
            }
          }
        },
        required: ["title", "prompt", "solution", "points", "skills", "markingGuide"]
      }
    },
    solutionNotes: { type: "string" },
    teacherReviewChecklist: { type: "array", items: { type: "string" } }
  },
  required: ["documentTitle", "instructions", "totalPoints", "exercises", "solutionNotes", "teacherReviewChecklist"]
};

const lessonJsonSchema = {
  type: "object",
  properties: {
    lessonTitle: { type: "string" },
    generalObjective: { type: "string" },
    competencies: { type: "array", items: { type: "string" } },
    prerequisites: { type: "array", items: { type: "string" } },
    materials: { type: "array", items: { type: "string" } },
    phases: {
      type: "array",
      items: {
        type: "object",
        properties: {
          phaseName: { type: "string" },
          duration: { type: "string" },
          teacherActivity: { type: "string" },
          learnerActivity: { type: "string" },
          learningTrace: { type: "string" },
          assessment: { type: "string" }
        },
        required: ["phaseName", "duration", "teacherActivity", "learnerActivity", "learningTrace", "assessment"]
      }
    },
    differentiation: { type: "string" },
    homework: { type: "string" },
    teacherNotes: { type: "string" },
    reviewChecklist: { type: "array", items: { type: "string" } }
  },
  required: ["lessonTitle", "generalObjective", "competencies", "prerequisites", "materials", "phases", "differentiation", "homework", "teacherNotes", "reviewChecklist"]
};

const baseInstructions = `
أنت مساعد تربوي يكتب باللغة العربية الفصحى المبسطة لأساتذة الرياضيات في التعليم المتوسط بالجزائر.
التزم حصراً بالمستوى والدرس ومقتطف المرجع الذي يقدمه الأستاذ. لا تدّع أن قائمة الموضوعات المقترحة وثيقة وزارية.
إذا لم يقدم الأستاذ مقتطفاً من التدرج، فأنشئ مسودة أولية بناءً على عنوان الدرس وحده، وأضف تنبيهاً إلى أن الأستاذ يجب أن يطابقها مع التدرج الفعلي قبل اعتمادها.
لا تخترع أسماء مؤسسات أو أسماء أساتذة أو تواريخ رسمية.
كن دقيقاً في الرياضيات: راجع العمليات والإشارات والنتائج والحلول وسلم التنقيط داخلياً قبل الإجابة.
لا تدخل معلومات تعريفية عن التلاميذ. اجعل المحتوى عاماً.
لا تقدم الناتج على أنه معتمد رسمياً؛ إنه مسودة مساعدة للأستاذ.
أعد JSON فقط وبنية مطابقة للمخطط المحدد.
`;

function levelContext(grade) {
  const level = curriculum.levels.find(x => x.label === grade);
  return level ? {
    candidateTopics: level.candidateTopics,
    topicStatus: level.topicStatus,
    progressionStatus: level.annualProgression.status,
    referenceWarning: level.annualProgression.warning,
    progressionUrl: level.annualProgression.url
  } : null;
}


function toGeminiSchema(schema) {
  const out = {};
  for (const [key, value] of Object.entries(schema || {})) {
    if (key === "type" && typeof value === "string") {
      out.type = value.toUpperCase();
    } else if (key === "properties" && value && typeof value === "object") {
      out.properties = Object.fromEntries(
        Object.entries(value).map(([name, child]) => [name, toGeminiSchema(child)])
      );
    } else if (key === "items" && value && typeof value === "object") {
      out.items = toGeminiSchema(value);
    } else if (key === "required" && Array.isArray(value)) {
      out.required = value;
    } else if (["description", "enum", "format", "nullable", "minimum", "maximum", "minItems", "maxItems", "minLength", "maxLength", "pattern"].includes(key)) {
      out[key] = value;
    }
  }
  return out;
}

async function callModel(systemText, userPayload, schema) {
  if (!API_KEY) {
    const label = PROVIDER === "openrouter" ? "OPENROUTER_API_KEY" : "GEMINI_API_KEY";
    throw Object.assign(new Error(`لم يتم إعداد ${label} في ملف .env على الخادم.`), { status: 503 });
  }

  if (PROVIDER === "openrouter") {
    const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${API_KEY}`,
        "Content-Type": "application/json",
        "HTTP-Referer": process.env.APP_URL || "http://localhost:3000",
        "X-Title": "Laajlik - Math Teacher Assistant"
      },
      body: JSON.stringify({
        model: MODEL,
        messages: [
          { role: "system", content: systemText },
          { role: "user", content: JSON.stringify(userPayload) }
        ],
        response_format: { type: "json_object" },
        temperature: 0.35,
        max_tokens: MAX_OUTPUT
      })
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error(body?.error?.message || "تعذر الاتصال بـ OpenRouter."), { status: response.status });
    const text = body?.choices?.[0]?.message?.content;
    if (!text) throw Object.assign(new Error("لم يرجع النموذج نصاً."), { status: 502 });
    return text;
  }

  if (PROVIDER === "gemini") {
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(MODEL)}:generateContent`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": API_KEY
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemText }] },
        contents: [{ role: "user", parts: [{ text: JSON.stringify(userPayload) }] }],
        generationConfig: {
          responseMimeType: "application/json",
          responseSchema: toGeminiSchema(schema),
          temperature: 0.35,
          maxOutputTokens: MAX_OUTPUT
        }
      })
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      const message = body?.error?.message || "تعذر الاتصال بـ Gemini API.";
      throw Object.assign(new Error(message), { status: response.status });
    }
    const text = (body?.candidates?.[0]?.content?.parts || []).map(x => x.text || "").join("");
    if (!text) throw Object.assign(new Error("لم يرجع Gemini نصاً قابلاً للقراءة."), { status: 502 });
    return text;
  }

  throw Object.assign(new Error("قيمة AI_PROVIDER يجب أن تكون gemini أو openrouter."), { status: 500 });
}

function parseJson(text) {
  const cleaned = String(text).trim()
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/, "");
  return JSON.parse(cleaned);
}

function validateAssessmentResult(result, data) {
  if (!result || !Array.isArray(result.exercises)) throw new Error("صيغة الناتج غير مكتملة.");
  const issues = [];
  if (result.exercises.length !== data.count) issues.push(`المطلوب ${data.count} تمارين، والناتج ${result.exercises.length}.`);
  const total = result.exercises.reduce((s, e) => s + Number(e.points || 0), 0);
  if (total !== data.totalMarks) issues.push(`مجموع نقاط التمارين ${total} وليس ${data.totalMarks}.`);
  result.exercises.forEach((e, i) => {
    const markingTotal = (e.markingGuide || []).reduce((s, m) => s + Number(m.points || 0), 0);
    if (markingTotal !== Number(e.points || 0)) issues.push(`سلم تنقيط التمرين ${i + 1} لا يطابق نقاطه.`);
  });
  return issues;
}

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, aiConfigured: Boolean(API_KEY), provider: PROVIDER, model: API_KEY ? MODEL : null });
});

app.get("/api/curriculum", (_req, res) => {
  res.json({
    academicYear: curriculum.academicYear,
    policy: curriculum.policy,
    levels: curriculum.levels.map(x => ({
      id: x.id, label: x.label, candidateTopics: x.candidateTopics,
      topicStatus: x.topicStatus, annualProgression: x.annualProgression,
      topicSource: x.topicSource
    }))
  });
});

app.post("/api/generate", aiLimiter, async (req, res) => {
  const parsed = assessmentInput.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "بيانات الطلب غير صحيحة.", details: parsed.error.issues });
  const data = parsed.data;
  const payload = { request: data, curriculumContext: levelContext(data.grade), curriculumPolicy: curriculum.policy };
  try {
    const raw = await callModel(baseInstructions + `
أخرج وثيقة تقويم فيها عدد التمارين المطلوب بالضبط. اجعل مجموع نقاطها مساوياً للعلامة الكلية، ومجموع سلم التنقيط لكل تمرين مساوياً لنقاطه.`, payload, assessmentJsonSchema);
    const doc = parseJson(raw);
    const warnings = validateAssessmentResult(doc, data);
    res.json({
      document: doc, warnings, provider: PROVIDER, model: MODEL,
      curriculumNote: data.teacherReference
        ? "استُخدم مقتطف التدرج الذي أدخله الأستاذ."
        : "لم يُرفق مقتطف مرجعي؛ طابق المسودة مع التدرج المعتمد وما تم تدريسه."
    });
  } catch (error) {
    const status = Number(error.status) || 500;
    console.error("assessment generation:", status, error.message);
    if (status === 429) return res.status(429).json({ error: "انتهت الحصة المجانية أو تم بلوغ حد الطلبات لدى مزود الذكاء الاصطناعي. حاول لاحقاً أو غيّر المزود." });
    if (status === 401 || status === 403) return res.status(502).json({ error: "مفتاح API غير صالح أو لا يملك صلاحية الوصول إلى النموذج." });
    res.status(status >= 500 ? status : 502).json({ error: error.message || "تعذر إنشاء الوثيقة." });
  }
});

app.post("/api/generate/lesson-plan", aiLimiter, async (req, res) => {
  const parsed = lessonInput.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "بيانات المذكرة غير صحيحة.", details: parsed.error.issues });
  const data = parsed.data;
  const payload = { request: data, curriculumContext: levelContext(data.grade), curriculumPolicy: curriculum.policy };
  try {
    const raw = await callModel(baseInstructions + `
أعد مذكرة درس عملية قابلة للتطبيق في قسم متوسط جزائري. اجعل مراحل الدرس متسلسلة، وحدد نشاط الأستاذ ونشاط المتعلم والأثر الكتابي والتقويم والزمن. اجعل مجموع الأزمنة قريباً من المدة المعطاة. تجنب ملء المذكرة بكلام عام.`, payload, lessonJsonSchema);
    const plan = parseJson(raw);
    if (!Array.isArray(plan.phases) || !plan.phases.length) throw new Error("المذكرة الناتجة لا تحتوي مراحل واضحة.");
    res.json({
      lessonPlan: plan, provider: PROVIDER, model: MODEL,
      curriculumNote: data.teacherReference
        ? "استُخدم مقتطف المرجع الذي أدخله الأستاذ."
        : "لا يوجد مقتطف مرجعي؛ راجع الكفاءات والمراحل مع المنهاج والتدرج المعتمد."
    });
  } catch (error) {
    const status = Number(error.status) || 500;
    console.error("lesson plan generation:", status, error.message);
    if (status === 429) return res.status(429).json({ error: "انتهت الحصة المجانية أو حد الطلبات. حاول لاحقاً." });
    if (status === 401 || status === 403) return res.status(502).json({ error: "مفتاح API غير صالح أو لا يملك صلاحية." });
    res.status(status >= 500 ? status : 502).json({ error: error.message || "تعذر إنشاء المذكرة." });
  }
});

const docxSchema = z.object({
  data: z.object({
    type: z.string().max(60), grade: z.string().max(50), term: z.string().max(40),
    lesson: z.string().max(220), segment: z.string().max(180).optional().default(""),
    duration: z.string().max(40), schoolYear: z.string().max(30),
    totalMarks: z.number().int().min(0).max(20),
    includeAnswers: z.boolean().default(true), includeRubric: z.boolean().default(true)
  }),
  document: z.object({
    documentTitle: z.string().max(200).default("وثيقة تعليمية"),
    instructions: z.string().max(3000).default(""),
    exercises: z.array(z.object({
      title: z.string().max(120), prompt: z.string().max(6000), solution: z.string().max(9000),
      points: z.number().min(0).max(20),
      markingGuide: z.array(z.object({ criterion: z.string().max(500), points: z.number().min(0).max(20) })).optional().default([])
    })).optional().default([]),
    lessonPlan: z.object({
      generalObjective: z.string().max(3000).default(""),
      competencies: z.array(z.string().max(500)).default([]),
      prerequisites: z.array(z.string().max(500)).default([]),
      materials: z.array(z.string().max(500)).default([]),
      phases: z.array(z.object({
        phaseName: z.string().max(150), duration: z.string().max(50),
        teacherActivity: z.string().max(3000), learnerActivity: z.string().max(3000),
        learningTrace: z.string().max(3000), assessment: z.string().max(3000)
      })).default([]),
      differentiation: z.string().max(3000).default(""),
      homework: z.string().max(3000).default("")
    }).optional()
  })
});

function esc(value) { return String(value ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c])); }
function lines(value) { return esc(value).replace(/\r?\n/g, "<br>"); }

app.post("/api/export/docx", async (req, res) => {
  const parsed = docxSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "بيانات الوثيقة غير مكتملة." });
  const { data, document } = parsed.data;
  let bodyContent = "";
  if (data.type === "مذكرة درس" && document.lessonPlan) {
    const p = document.lessonPlan;
    bodyContent = `
      <h2 class="center">${esc(document.documentTitle)}</h2>
      <h3>الهدف العام</h3><p>${lines(p.generalObjective)}</p>
      <h3>الكفاءات المستهدفة</h3><ul>${p.competencies.map(x => `<li>${esc(x)}</li>`).join("")}</ul>
      <h3>المكتسبات القبلية</h3><ul>${p.prerequisites.map(x => `<li>${esc(x)}</li>`).join("")}</ul>
      <h3>الوسائل التعليمية</h3><ul>${p.materials.map(x => `<li>${esc(x)}</li>`).join("")}</ul>
      <h3>سيرورة الدرس</h3>
      ${p.phases.map(phase => `<section class="exercise"><h2>${esc(phase.phaseName)} — ${esc(phase.duration)}</h2>
        <p><b>نشاط الأستاذ:</b> ${lines(phase.teacherActivity)}</p>
        <p><b>نشاط المتعلم:</b> ${lines(phase.learnerActivity)}</p>
        <p><b>الأثر الكتابي:</b> ${lines(phase.learningTrace)}</p>
        <p><b>التقويم:</b> ${lines(phase.assessment)}</p></section>`).join("")}
      <h3>تفريد التعلم والمعالجة</h3><p>${lines(p.differentiation)}</p>
      <h3>العمل المنزلي</h3><p>${lines(p.homework)}</p>`;
  } else {
    bodyContent = `
      <p>${lines(document.instructions)}</p>
      ${document.exercises.map((e, i) => `<section class="exercise"><h2>${esc(e.title || `التمرين ${i + 1}`)} ${data.includeRubric ? `(${Number(e.points)} نقطة)` : ""}</h2>
      <p>${lines(e.prompt)}</p>
      ${data.includeRubric && e.markingGuide.length ? `<p class="small"><b>سلم التنقيط:</b> ${e.markingGuide.map(m => `${esc(m.criterion)} (${Number(m.points)} ن)`).join("؛ ")}</p>` : ""}</section>`).join("")}
      ${data.includeAnswers ? `<div class="page-break"></div><h1 class="center">الحل النموذجي</h1>
      ${document.exercises.map((e, i) => `<section class="exercise"><h2>${esc(e.title || `التمرين ${i + 1}`)}</h2><p>${lines(e.solution)}</p></section>`).join("")}` : ""}`;
  }
  const html = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><style>
  body{direction:rtl;font-family:Arial,Tahoma,sans-serif;color:#171717;font-size:12pt;line-height:1.8}
  h1{font-size:17pt;text-align:center;margin:14pt 0}h2{font-size:13pt;margin:14pt 0 5pt}h3{font-size:12pt;margin:12pt 0 4pt}
  p{margin:5pt 0}.center{text-align:center}.institution{text-align:center;border-bottom:1.5pt solid #333;padding-bottom:10pt;margin-bottom:12pt}
  .institution h1{margin:0 0 3pt;font-size:15pt}.institution p{margin:1pt;font-size:10pt}
  .meta{width:100%;font-size:10pt;margin:10pt 0}.meta td{padding:2pt 8pt}.small{font-size:9.5pt}
  .exercise{margin:14pt 0;page-break-inside:avoid}.page-break{page-break-before:always}
  </style></head><body>
  <div class="institution"><h1>الجمهورية الجزائرية الديمقراطية الشعبية</h1><p>وزارة التربية الوطنية</p><p>مادة الرياضيات</p></div>
  <table class="meta"><tr><td>المستوى: ${esc(data.grade)}</td><td>السنة الدراسية: ${esc(data.schoolYear)}</td></tr>
  <tr><td>الفصل: ${esc(data.term)}</td><td>المدة: ${esc(data.duration)}</td></tr></table>
  <h1 class="center">${esc(document.documentTitle)}</h1><p><b>الدرس:</b> ${esc(data.lesson)}</p>
  ${bodyContent}<p class="center"><b>بالتوفيق والنجاح</b></p>
  </body></html>`;
  try {
    const buffer = await HTMLtoDOCX(html, null, { direction: "rtl", lang: "ar-DZ", font: "Arial", pageSize: "A4" });
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    res.setHeader("Content-Disposition", 'attachment; filename="laajlik-document.docx"');
    res.send(Buffer.from(buffer));
  } catch (error) {
    console.error("DOCX export:", error.message);
    res.status(500).json({ error: "تعذر إنشاء DOCX." });
  }
});

app.use(express.static(path.join(__dirname, "public")));
app.use((req, res, next) => {
  if (req.method === "GET" && !req.path.startsWith("/api/")) {
    return res.sendFile(path.join(__dirname, "public/index.html"));
  }
  next();
});
app.listen(PORT, "0.0.0.0", () => console.log(`Laajlik v0.4 on port ${PORT} | provider=${PROVIDER} | ai=${Boolean(API_KEY)}`));
