// خدمة الرد الذكي على رسائل واتساب العامة (اللي مش جزء من تسجيل عميل جديد
// ولا فيها كود منشأة). بتستخدم Anthropic API (Claude) عشان ترد بشكل طبيعي
// ومبني على بيانات العميل الفعلية (نقاطه، تصنيفه، المنشآت المسجل فيها)
// بدل رد ثابت واحد للجميع.
//
// معطّلة تلقائياً لو ANTHROPIC_API_KEY مش موجود بـ .env - بترجع null وقتها
// والبوت بيرجع للرد الافتراضي الثابت (شوف whatsapp.service.js).

const ANTHROPIC_API_URL = "https://api.anthropic.com/v1/messages";
const MODEL = "claude-sonnet-4-6";

function isEnabled() {
  return !!process.env.ANTHROPIC_API_KEY;
}

// بيبني نص وصفي مختصر عن العميل ومنشآته عشان يعرف الموديل يرد بمعلومات صحيحة
// (رصيد النقاط، اسم المنشأة، التصنيف...) بدل ما يخترع أرقام.
function buildCustomerContext({ customer, profiles }) {
  if (!customer) {
    return "هاد الشخص لسا مش مسجّل بأي برنامج ولاء على المنصة.";
  }

  const profilesText = (profiles || [])
    .map((p) => {
      const estName = p.establishmentId?.name || "منشأة غير معروفة";
      return `- ${estName}: رصيد نقاط ${p.pointsBalance ?? 0}, تصنيف "${p.segment || "new"}", عدد زيارات ${p.visitsCount ?? 0}`;
    })
    .join("\n");

  return [
    `اسم العميل: ${customer.name}`,
    profilesText ? `برامج الولاء المسجّل فيها:\n${profilesText}` : "مش مسجّل بأي منشأة لسا.",
  ].join("\n");
}

const SYSTEM_PROMPT = `انت مساعد آلي عبر واتساب لمنصة "Lotality" — منصة برامج ولاء للمطاعم والمحلات
بفلسطين. بترد على استفسارات العملاء بشكل ودود ومختصر باللهجة الفلسطينية/العربية
العامية البسيطة (زي رسائل واتساب عادية).

قواعد مهمة يجب الالتزام فيها بدقة:
- استخدم فقط المعلومات المعطاة لك عن العميل بالسياق. لا تخترع أرقام نقاط أو
  عروض أو أسماء منشآت مش موجودة بالسياق.
- لو سُئلت عن معلومة مش موجودة بالسياق (مثلاً تفاصيل عرض معين، سياسة استبدال
  نقاط محددة)، قول بصراحة إنك مش متأكد واقترح التواصل مع المحل مباشرة.
- خلي الرد قصير (2-4 أسطر كحد أقصى) ومناسب لواتساب.
- لا ترسل روابط أو معلومات حساسة (كلمات سر، بيانات دخول، معلومات مالية).
- لو الرسالة مش متعلقة ببرنامج الولاء إطلاقاً، رد بلطف واشرح إنك مختص بس
  باستفسارات برنامج الولاء.`;

async function generateReply({ userMessage, customer, profiles }) {
  if (!isEnabled()) return null;

  const context = buildCustomerContext({ customer, profiles });

  try {
    const res = await fetch(ANTHROPIC_API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": process.env.ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: MODEL,
        max_tokens: 300,
        system: `${SYSTEM_PROMPT}\n\n--- بيانات العميل الحالي ---\n${context}`,
        messages: [{ role: "user", content: userMessage }],
      }),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      console.error("AI service: فشل استدعاء Anthropic API:", res.status, errText);
      return null;
    }

    const data = await res.json();
    const textBlock = (data.content || []).find((b) => b.type === "text");
    return textBlock?.text?.trim() || null;
  } catch (err) {
    console.error("AI service: خطأ بالاتصال بـ Anthropic API:", err.message);
    return null;
  }
}

module.exports = { generateReply, isEnabled };

// بتحلل صورة وجبة وترجع { name, category } - name: اسم الأكلة المتوقع بالعربي،
// category: تصنيف عام (شرقي/غربي/أخرى). تُستخدم كخطة احتياطية لو العميل ما
// كتب اسم الأكلة بنفسه خلال المهلة المحددة (شوف followUp.service.js).
async function guessMealFromImage(imageBase64, mimetype) {
  if (!isEnabled()) return null;

  try {
    const res = await fetch(ANTHROPIC_API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": process.env.ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: MODEL,
        max_tokens: 60,
        system:
          'انت مساعد بيحدد اسم الأكلة/الوجبة الظاهرة بالصورة. رد بصيغة JSON فقط بدون أي نص إضافي: {"name": "اسم الأكلة بالعربي بكلمتين لثلاث كحد أقصى", "category": "شرقي" أو "غربي" أو "أخرى"}. لو الصورة مش واضحة أو مش أكل، رجع {"name": "غير محدد", "category": "أخرى"}.',
        messages: [
          {
            role: "user",
            content: [
              { type: "image", source: { type: "base64", media_type: mimetype, data: imageBase64 } },
              { type: "text", text: "شو اسم هاي الأكلة، وشو تصنيفها؟" },
            ],
          },
        ],
      }),
    });

    if (!res.ok) return null;
    const data = await res.json();
    const textBlock = (data.content || []).find((b) => b.type === "text");
    if (!textBlock?.text) return null;

    const parsed = JSON.parse(textBlock.text.trim());
    return { name: parsed.name || null, category: parsed.category || null };
  } catch (err) {
    console.error("AI service: فشل تحليل صورة الوجبة:", err.message);
    return null;
  }
}

// بتصنّف اسم أكلة مكتوب (نص من العميل) لتصنيف عام - استدعاء خفيف/رخيص
// (بدون صور)، يفيد وقت العميل يكتب اسم الأكلة بنفسه
async function classifyMealCategory(mealName) {
  if (!isEnabled() || !mealName) return null;

  try {
    const res = await fetch(ANTHROPIC_API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": process.env.ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: MODEL,
        max_tokens: 10,
        system: 'صنّف اسم الأكلة المعطى إلى واحدة بالضبط: "شرقي" أو "غربي" أو "أخرى". رد بالكلمة فقط بدون أي شي إضافي.',
        messages: [{ role: "user", content: mealName }],
      }),
    });

    if (!res.ok) return null;
    const data = await res.json();
    const textBlock = (data.content || []).find((b) => b.type === "text");
    const category = textBlock?.text?.trim();
    return ["شرقي", "غربي", "أخرى"].includes(category) ? category : null;
  } catch (err) {
    console.error("AI service: فشل تصنيف اسم الأكلة:", err.message);
    return null;
  }
}

module.exports.guessMealFromImage = guessMealFromImage;
module.exports.classifyMealCategory = classifyMealCategory;