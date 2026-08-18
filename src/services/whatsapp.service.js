// خدمة بوت الواتساب: بتدعم وضعين -
//   shared: رقم واتساب واحد مشترك لكل المنشآت (الوضع الأصلي/الافتراضي)
//   per_establishment: كل منشأة برقم واتساب خاص فيها، متصل لحاله (جلسة Baileys
//     مستقلة لكل منشأة)، بيتحكم فيه سوبر أدمن من الداشبورد (شوف
//     PlatformSettings.whatsappMode + whatsappBot.controller.js)
//
// بتستخدم مكتبة Baileys (@whiskeysockets/baileys) - بتتصل مباشرة ببروتوكول
// واتساب الداخلي (WebSocket، Multi-Device) بدون متصفح آلي مخفي (Puppeteer).
//
// رحلة العميل الكاملة (شوف followUp.service.js للتفاصيل والمواقيت):
//   1) ترحيب + طلب الاسم (لو عميل جديد كلياً)
//   2) تأكيد التسجيل + كود عضوية + نقاط تسجيل تلقائية (قابلة للتعديل من كل منشأة)
//   3) طلب صورة الوجبة + رقم الطاولة → نقاط تلقائية عند الاستلام
//   3.5) طلب اسم الأكلة → AI بيخمّن لو ما رد العميل
//   4) طلب تقييم/رأي بالتجربة → نقاط تلقائية عند الاستلام
//   5) سؤال "هل انتهت زيارتك؟" → عند التأكيد: ملخص الزيارة الكامل بالنقاط
//
// ملاحظة: هاي مكتبة غير رسمية (مش من ميتا)، يعني في احتمال (مش مضمون) يوقف
// واتساب الرقم لو استخدام مكثف/رسائل جماعية.

const fs = require("fs");
const path = require("path");
const pino = require("pino");
const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  downloadMediaMessage,
  fetchLatestBaileysVersion,
} = require("@whiskeysockets/baileys");
const QRCode = require("qrcode");
const {
  Establishment,
  WhatsAppSession,
  Customer,
  CustomerProfile,
  Feedback,
  BotVisit,
  MealPhoto,
  PlatformSettings,
  ReferralCode,
  Product,
  OrderEntry,
  Branch,
} = require("../models");
const { findOrCreateCustomer } = require("../controllers/customer.controller");
const aiService = require("./ai.service");
const followUpService = require("./followUp.service");

// صور الوجبات المستلمة عبر واتساب بتتخزن هون، بتتقرأ عن طريق express.static("/uploads")
const MEAL_PHOTO_UPLOAD_DIR = path.join(__dirname, "..", "..", "uploads", "meal-photos");
fs.mkdirSync(MEAL_PHOTO_UPLOAD_DIR, { recursive: true });

// مجلد أساسي لكل جلسات واتساب - الوضع المشترك بيستخدم SHARED_AUTH_DIR مباشرة،
// وكل منشأة بوضع "لكل منشأة رقمها" بتاخد مجلد فرعي خاص فيها est_<id>
const BASE_AUTH_DIR = path.join(__dirname, "..", "..", ".baileys_auth");
const SHARED_AUTH_DIR = BASE_AUTH_DIR; // نفس المجلد القديم - توافق رجعي مع الجلسة الموجودة

const logger = pino({ level: "silent" }); // بدون طباعة داخلية من المكتبة، منتحكم نحن بالـ logs

// connections: Map<key, entry> - key = "shared" أو establishmentId (نص) حسب
// الوضع. entry = { sock, status, qr, establishmentId, authDir, reconnecting }
const connections = new Map();
let currentMode = "shared"; // بتتحدث من قاعدة البيانات وقت initWhatsApp()/switchMode()

// webChatSockets: Map<waId, adapter> - adapter = { sendMessage, sendPresenceUpdate }
// كل عميل متصل حالياً بشات الويب (socket.io) بيسجّل نفسه هون وقت الاتصال
// (شوف webChat.service.js) - هيك المتابعات المجدولة (طلب الصورة، التقييم،
// سؤال خلصت الزيارة...) بتقدر توصله حتى لو مش عميل واتساب حقيقي
const webChatSockets = new Map();

function registerWebChatSocket(waId, adapter) {
  webChatSockets.set(waId, adapter);
}

function unregisterWebChatSocket(waId) {
  webChatSockets.delete(waId);
}

function isEnabled() {
  return process.env.WHATSAPP_BOT_ENABLED === "true";
}

function connKey(establishmentId) {
  return currentMode === "per_establishment" && establishmentId ? String(establishmentId) : "shared";
}

// ============ دوال مساعدة عامة (نفس المنطق القديم بدون تغيير) ============

// بيستخرج كود المنشأة من نص الرسالة، شكله: "كود: some-slug"
function extractSlugFromMessage(body) {
  if (!body) return null;
  const match = body.match(/كود[:\s]+([a-z0-9\u0600-\u06FF-]+)/i);
  return match ? match[1].trim().toLowerCase() : null;
}

// بيلتقط كود الإحالة (لو موجود) من نص الرسالة - نفس صيغة "كود:" فوق، بس
// بكلمة "دعوة:" (شوف referral.controller.js buildWhatsAppLink لصيغة الرابط
// الكاملة يلي بتنولّد فيها هاي الرسالة تلقائياً)
function extractReferralCodeFromMessage(body) {
  if (!body) return null;
  const match = body.match(/دعوة[:\s]+([a-zA-Z0-9]+)/);
  return match ? match[1].trim().toUpperCase() : null;
}

// بيسحب النص من رسالة Baileys (بأشكالها المختلفة: نص عادي، رد على رسالة، تعليق على صورة...)
function extractText(msg) {
  const m = msg.message;
  if (!m) return "";
  return (
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.videoMessage?.caption ||
    ""
  ).trim();
}

// بيستخرج رقم الهاتف من JID بصيغة "9725xxxxxxxx@s.whatsapp.net" - بيرجع null
// لو الصيغة مش رقم هاتف عادي (مثلاً "xxxx@lid" وهو معرّف داخلي مش رقم حقيقي)
function phoneFromJid(jid) {
  if (!jid) return null;
  const clean = jid.split(":")[0]; // إزالة لاحقة الجهاز إذا وجدت (device id)
  const [user, server] = clean.split("@");
  if (server === "s.whatsapp.net") return user;
  return null;
}

// بيحدد الـ JID الأنسب للاستخدام (تخزين وإرسال) من رسالة واردة - بيفضّل
// remoteJidAlt (نسخة رقم الهاتف الحقيقي لو الرسالة وصلت أصلاً بصيغة @lid؛
// ميزة مدمجة بـ Baileys مخصصة تحديداً لحل مشكلة LID يلي واتساب فعّلها مؤخراً
// لأسباب خصوصية) قبل ما يرجع لـ remoteJid العادي.
function resolveJid(msg) {
  return msg.key.remoteJidAlt || msg.key.remoteJid;
}

// بيرجع { phone, resolved } - resolved:true يعني رقم هاتف حقيقي مؤكد،
// resolved:false يعني اضطرينا نستخدم fallback (معرّف LID خام) لأنه واتساب/
// Baileys ما قدروا يحلوا الرقم الحقيقي لهاي الرسالة تحديداً - بهاي الحالة
// لازم نسأل العميل يأكد رقمه بنفسه (شوف handleIncomingMessage حالة
// awaiting_phone_confirm).
function resolvePhone(msg) {
  const jid = resolveJid(msg);
  const phone = phoneFromJid(jid);
  if (phone) return { phone, resolved: true };
  return { phone: jid ? jid.split("@")[0] : null, resolved: false };
}

// بيتحقق إنه النص المدخل شكله رقم هاتف منطقي (أرقام بس، طول معقول) - نستخدمه
// وقت التأكيد اليدوي من العميل لرقمه
function looksLikePhoneNumber(text) {
  const digits = (text || "").replace(/[^\d]/g, "");
  return digits.length >= 8 && digits.length <= 15 ? digits : null;
}

// بيولّد كود عضوية فريد بصيغة "XX-1234" (XX = أول حرفين من slug المنشأة
// بأحرف كبيرة، 1234 = رقم عشوائي 4 خانات) - بيتأكد إنه فريد على مستوى المنصة
async function generateMembershipCode(establishment) {
  // بادئة الكود بقت اسم المنشأة نفسه (مش أول حرفين من الـ slug) - عشان
  // كود العضوية يكون واضح ومعروف مباشرة لأي منشأة (مثلاً "إيوان-4582")
  const prefix = (establishment.name || "").trim().replace(/\s+/g, "") || "MB";

  for (let attempt = 0; attempt < 10; attempt += 1) {
    const suffix = Math.floor(1000 + Math.random() * 9000); // رقم 4 خانات
    const code = `${prefix}-${suffix}`;
    const exists = await CustomerProfile.exists({ membershipCode: code });
    if (!exists) return code;
  }
  return `${prefix}-${Date.now().toString().slice(-6)}`;
}

function formatPoints(n) {
  return Number(n || 0).toLocaleString("ar");
}

// ============ طابور إرسال عام + محاكاة سلوك إنساني ============
// بمعدل ٢٠٠ زائر باليوم (كل واحد فيهم بياخذ حوالي ٨-٩ رسائل عبر رحلته
// الكاملة)، الرقم ممكن يبعت آلاف الرسائل باليوم - وهاد حجم كبير لرقم غير
// رسمي (Baileys). أكبر إشارة بتفضح البوت مش سرعة الرسالة الواحدة، وإنما
// نمط الإرسال العام: رسائل بتطلع فوراً وبالتوازي لعدة أشخاص بدون أي فاصل
// ولا مؤشر "يكتب الآن..." - شي ما بيصير من إنسان حقيقي عمره.
//
// الحل: كل الرسائل الصادرة (من كل المحادثات، مش بس محادثة وحدة) بتمر من
// طابور وحيد بيبعتها الواحدة ورا الثانية بفاصل عشوائي (مش ثابت) + مؤشر
// "يكتب الآن" قبل كل رسالة لمدة تتناسب مع طولها - هيك حتى لو ٥ عملاء
// كتبوا بنفس الثانية، الردود بتطلع متباعدة وبإيقاع شبه إنساني، مش دفعة
// وحدة متزامنة (وهيك ما تصير Baileys تحاول تبعت أكتر من رسالة بنفس اللحظة
// أصلاً، لأنه هاد نمط تشغيل آلي واضح للغاية بنظر أنظمة كشف واتساب).
const MIN_GAP_MS = 1500;
const MAX_GAP_MS = 4000;
const sendQueue = [];
let queueRunning = false;

function randomGap() {
  return MIN_GAP_MS + Math.random() * (MAX_GAP_MS - MIN_GAP_MS);
}

async function runSendQueue() {
  if (queueRunning) return;
  queueRunning = true;
  while (sendQueue.length > 0) {
    const { sock, jid, text, resolve, reject } = sendQueue.shift();
    try {
      // مؤشر "يكتب الآن..." قبل الإرسال - مدة تتناسب مع طول النص (بحدود
      // معقولة) بدل ما يظهر الرد فجأة بدون أي مقدّمة، تماماً متل إنسان
      // عم يكتب فعلياً
      await sock.sendPresenceUpdate("composing", jid).catch(() => {});
      const typingMs = Math.min(3500, 400 + text.length * 18);
      await new Promise((r) => setTimeout(r, typingMs));
      await sock.sendPresenceUpdate("paused", jid).catch(() => {});

      const result = await sock.sendMessage(jid, { text });
      resolve(result);
    } catch (err) {
      reject(err);
    }
    if (sendQueue.length > 0) {
      await new Promise((r) => setTimeout(r, randomGap()));
    }
  }
  queueRunning = false;
}

// كل إرسال فعلي بالملف (رد مباشر أو متابعة مجدولة) لازم يمر من هون بدل
// sock.sendMessage مباشرة
function enqueueSend(sock, jid, text) {
  return new Promise((resolve, reject) => {
    sendQueue.push({ sock, jid, text, resolve, reject });
    runSendQueue();
  });
}

// بديل msg.reply() القديم - بيبعت رد على نفس المحادثة (مع اقتباس الرسالة
// الأصلية). msg._sock متحقن وقت الاستلام (شوف attachSocketHandlers تحت) -
// هيك كل رسالة عارفة توصل لنفس الاتصال يلي وصلت منه، حتى لو في أكتر من
// اتصال شغال بنفس الوقت (وضع "لكل منشأة رقمها").
// 🩹 [إصلاح] بارامتر تالت اختياري { skipHistory } - لما تكون true، الرسالة
// بتترسل لايف عبر الـsocket بس *ما بتنحفظ* بجدول WebChatMessage (تاريخ
// المحادثة). مخصصة حصراً لثلاث رسائل "هاندشيك التسجيل" الآلية يلي بترسلها
// شاشة "جاري إنشاء حسابك..." وراء الكواليس (الترحيب+طلب الاسم، الشكر+تعريف
// المجتمع، طلب رقم الواتساب - شوف الاستخدامات تحت). الفرونت (WebChat.jsx)
// أصلاً بيخفيهم من العرض المباشر وقت وصولهم (isRegistrationHandshake)،
// بس كانوا لسا يتخزنوا بالتاريخ، فكانوا يطلعوا فجأة لو العميل عمل ريفرش
// أو رجع فتح نفس المحادثة لاحقاً - رغم إنه ما شافهم إطلاقاً أول مرة. هلق
// بما إنهم ما بينحفظوا، ما رح يطلعوا أبداً - لا لايف ولا من التاريخ.
// ⚠️ ما بتأثر على واتساب الحقيقي (msg._isWebChat=false دايماً هناك) ولا
// على أي رسالة تانية بشات الويب (بما فيها رسائل الزيارة المتكررة وقت
// مسح QR جوا المحادثة، رغم إنها كمان بتنبعت بعلامة _silent - هاي فقط
// بتتفعّل صراحةً بالاستدعاءات الثلاث المحددة تحت، مش تلقائياً من _silent).
async function reply(msg, text, { skipHistory = false } = {}) {
  const jid = resolveJid(msg);
  try {
    // ملاحظة: شلنا { quoted: msg } قصداً. لما نقتبس (quote) الرسالة
    // الأصلية بالرد، واتساب بيحتاج يتأكد إنه مرجع الرسالة المقتبسة متوافق
    // تماماً مع الشخص/المحادثة يلي عم نبعتلها - ولو وصلت الرسالة الأصلية
    // بمسار عنونة غير عادي (متل حسابات @lid)، هاد التطابق ممكن ينكسر،
    // فسيرفرات واتساب بترفض الرسالة بصمت من طرفها، حتى لو Baileys محلياً
    // قال "نجح الإرسال" (لأنه بس بيأكد التسليم لطابور الإرسال المحلي، مش
    // التسليم الفعلي عند واتساب). الرد بدون اقتباس أضمن بكثير للتسليم.
    if (msg._isWebChat) {
      // شات الويب مش واتساب - ما في خطر حظر، فما في داعي للطابور المشترك
      // ولا التفاوت العشوائي (مصمّمين أصلاً بس عشان يشبهوا إيقاع إنسان
      // حقيقي على واتساب). بس لسا منحاكي "يكتب الآن..." لتجربة مستخدم أحلى -
      // إلا لو الرسالة يلي عم نرد عليها كانت "صامتة" (_silent، شوف
      // webChat.service.js): رسائل آلية بيرسلها التطبيق نيابة عن العميل
      // وراء شاشة تحميل (تسجيل الاسم/الرقم وراء "جاري إنشاء حسابك...")،
      // مش ظاهرة بأي محادثة، فمحاكاة الكتابة هون بس بتطوّل وقت الانتظار
      // بدون أي فايدة - منتخطاها ومنبعت فوراً.
      let sendResult;
      if (msg._silent) {
        sendResult = await msg._sock.sendMessage(jid, { text, skipHistory });
      } else {
        await msg._sock.sendPresenceUpdate("composing", jid).catch(() => {});
        const typingMs = Math.min(2000, 300 + text.length * 12);
        await new Promise((r) => setTimeout(r, typingMs));
        await msg._sock.sendPresenceUpdate("paused", jid).catch(() => {});
        sendResult = await msg._sock.sendMessage(jid, { text, skipHistory });
      }
      console.log(`✅ تم إرسال رد لـ ${jid}`);
      // 🆕 [تذكير شات الويب] معرّف الرسالة المحفوظة (لو انحفظت - يعني
      // skipHistory=false) - بيستخدمه scheduleStallReminder لاحقاً عشان
      // يقدر يحط علامة "؟!" على هاي الرسالة بالذات لو العميل ما رد عليها
      return sendResult?.id || null;
    } else {
      await enqueueSend(msg._sock, jid, text);
      console.log(`✅ تم إرسال رد لـ ${jid}`);
      return null;
    }
  } catch (err) {
    console.error(`❌ فشل إرسال رد لـ ${jid}:`, err.message);
    throw err;
  }
}

// هل هاد "التواصل" (msg) بيصلح إنه يُحسب كزيارة فعلية (جديدة أو متكررة)؟
// - بوت الواتساب: دايماً true - أصلاً established من كود منشأة موجود
//   بنص الرسالة (رابط/QR واتساب)، ما في طريقة "تفتح المحادثة" بدون هيك.
// - شات الويب: عندنا نوعين من "مسح QR" لازم نفرّق بينهم:
//     1) QR خارجي (مطبوع بالمحل، بيتفتح بكاميرا الجوال العادية، رابط فيه
//        ?src=qr) - هاد بيفتح المحادثة، وبيصلح فقط للـ"تسجيل الأول"
//        (أول عميل كلياً ما عنده حساب). فتحه مرة تانية بعد ما يصير عند
//        العميل حساب وجلسة (حتى لو نفس الرابط بالضبط) ما بيصلح لإنشاء
//        زيارة جديدة أبداً - بيفتح المحادثة بس (شوف msg._viaQr).
//     2) QR داخل المحادثة (InChatQrScanner بـWebChat.jsx) - ماسح مدمج
//        بالشات نفسه، العميل بيفتحه بزر "امسح QR الآن" وهو أصلاً جوا
//        محادثته. هاد الوحيد المسموح إله ينشئ أي زيارة بعد الزيارة
//        الأولى (شوف msg._viaQrRescan و"requireInChatRescan" تحت).
//   فتح التطبيق المثبّت (PWA) أو تاب قديم رجع اتفعّل أو رابط محفوظ
//   بالمفضلة بدون أي مسح فعلي ما بيحمل أي من العلامتين - فهاي الحالات
//   بتفتح المحادثة بس، بدون ما تُحسب زيارة جديدة أبداً.
//
// ⚠️ بما إنه QR مطبوع = ثابت (نفس الرابط دايماً)، علامة ?src=qr لحالها
// مش كافية تماماً - أي حدا معاه الرابط (مسحه مرة وحفظه) فيه يعيد فتحه من
// أي مكان (البيت مثلاً) ويضل ياخذ نقاط زيارة كل ١٢ ساعة. فمنضيف طبقة
// حماية إضافية اختيارية: لو صاحب المنشأة حدد إحداثيات فروعه من الداشبورد،
// لازم كمان الموقع الجغرافي يلي وصل من متصفح العميل (لو أعطى صلاحية) يكون
// قريب فعلياً من أحد الفروع (~٣٠٠ متر) - وإلا ما بتنحسب زيارة.

const EARTH_RADIUS_METERS = 6371000;
const QR_VISIT_RADIUS_METERS = 300;

function haversineMeters(lat1, lon1, lat2, lon2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return EARTH_RADIUS_METERS * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// بترجع true/false لو فعلاً قدرنا نتحقق (فيه فروع محدّدة إحداثيات + وصل
// موقع من العميل)، وبترجع null لو ما فيه شي نتحقق منه أصلاً (لا فروع
// محدّدة ولا موقع وصل) - يعني الميزة "معطّلة" لهاي الحالة، فبنرجع للسلوك
// القديم (نقبل الزيارة بس بعلامة ?src=qr)
async function isWithinBranchRadius(establishmentId, geo) {
  const branches = await Branch.find({
    businessId: establishmentId,
    isActive: true,
    latitude: { $ne: null },
    longitude: { $ne: null },
  }).select("latitude longitude");

  if (branches.length === 0) return null; // صاحب المنشأة ما حدد إحداثيات أي فرع - الميزة معطّلة
  if (!geo || typeof geo.lat !== "number" || typeof geo.lng !== "number") return false; // فيه فروع محدّدة بس ما وصل موقع من العميل (رفض الصلاحية مثلاً) - نرفض بحذر

  return branches.some((b) => haversineMeters(geo.lat, geo.lng, b.latitude, b.longitude) <= QR_VISIT_RADIUS_METERS);
}

// "requireInChatRescan" (افتراضي false): لما تكون true، ما بيكفي إنه
// الاتصال مبدئياً جاي من رابط فيه ?src=qr (فتح خارجي بكاميرا الجوال أو
// إعادة فتح تاب/تطبيق مثبّت) - لازم تحديداً يكون العميل استخدم ماسح QR
// الموجود جوا المحادثة نفسها (InChatQrScanner بـWebChat.jsx، شوف
// msg._viaQrRescan بـwebChat.service.js). هاد الفرق هو جوهر الفصل المطلوب
// بين "QR الخارجي" (يفتح المحادثة + التسجيل الأول بس) و"QR الداخلي/جوا
// الشات" (الوحيد المسموح إله ينشئ أي زيارة بعد الزيارة الأولى) - غير هيك،
// أي حدا يعيد فتح رابط الـQR الخارجي المحفوظ (حتى بعد سنة) كان رح يقدر
// يخلق زيارة جديدة كل ١٢ ساعة بدون ما يكون فعلياً بالمحل أو يمسح شي جديد.
async function isValidQrVisit(msg, establishmentId, { requireInChatRescan = false } = {}) {
  if (!msg._isWebChat) return true;

  if (requireInChatRescan) {
    if (!msg._viaQrRescan) return false;
  } else if (!msg._viaQr) {
    return false;
  }

  // 🩹 [إصلاح] فحص نطاق الموقع الجغرافي بس منطبّقه على "زيارة متكررة" (مسح
  // QR جوا الشات، requireInChatRescan === true) - مش على "التسجيل الأول"
  // (requireInChatRescan === false). ليش: الهدف الموثّق فوق (isWithinBranchRadius)
  // هو منع حدا يعيد استخدام رابط QR خارجي محفوظ من مكان بعيد كل ١٢ ساعة -
  // هاد خطر خاص بالزيارات *المتكررة* بس، ما بينطبق على التسجيل الأول
  // إطلاقاً (بيصير مرة وحدة بالعمر لكل عميل، مش قابل للتكرار أصلاً).
  // قبل هالإصلاح، كان الفحص مطبّق على التسجيل الأول كمان - فأي عميل ما
  // وصل موقعه الجغرافي بسرعة كافية (رفض الصلاحية، تأخّر GPS داخل مبنى
  // مغلق وين الدقة عادةً أسوأ بكثير من ٣٠٠ متر، أو المتصفح ما دعمها) كان
  // يترفض تسجيله بالكامل ويرجعله "لازم تمسح رمز QR" رغم إنه فعلاً ماسحه
  // - مشكلة حقيقية صارت تصيب عملاء حقيقيين (أندرويد وحتى متصفح عادي بلا
  // أي اختصار PWA)، مش بس آيفون. هلق التسجيل الأول بيتقبل بمجرد وصوله من
  // رابط QR حقيقي (msg._viaQr)، بدون ما يعتمد على دقة/توفر GPS إطلاقاً.
  if (requireInChatRescan) {
    const withinRadius = await isWithinBranchRadius(establishmentId, msg._geo);
    if (withinRadius === false) return false; // بعيد عن كل الفروع المحدّدة إحداثيات - مرفوض
  }
  return true;
}

// بتحسب لحظة "قراءة QR" الفعلية اعتماداً حصراً على ساعة السيرفر - مش على
// أي توقيت مطلق جاي من المتصفح (شوف الشرح المفصّل بـWebChat.jsx/pageLoadAtRef
// ليش هيك بالضبط: ساعة جهاز العميل ممكن تكون مش مضبوطة صح، فلو اعتمدنا
// توقيت مطلق منه كان ممكن يوصل رسالة طلب صورة الوجبة بسرعة أو حتى فوراً
// بدل ما تستنى الـ15 دقيقة كاملة). "msAgoRaw" هون فرق زمني بس (كم ملي ثانية
// مرّت من لحظة تحميل صفحة شات الويب لحد "join") - محسوب بالكامل من ساعة
// جهاز العميل نفسه (فرق بين قراءتين متتاليتين)، فدقيق بغض النظر عن ضبط
// ساعته المطلق. بواتساب أصلاً ما في هيك قيمة (undefined)، فبترجع الوقت
// الحالي دايماً - أقرب تقريب متوفر عنّا هناك للحظة المسح الحقيقية.
const MAX_QR_SCAN_BACKDATE_MS = 60 * 60 * 1000; // ساعة كحد أقصى
function resolveQrScannedAt(msAgoRaw) {
  const msAgo = typeof msAgoRaw === "number" && Number.isFinite(msAgoRaw) ? msAgoRaw : null;
  if (msAgo === null || msAgo < 0 || msAgo > MAX_QR_SCAN_BACKDATE_MS) return new Date();
  return new Date(Date.now() - msAgo);
}

async function handleIncomingMessage(msg) {
  if (!msg.message) return; // رسائل نظامية (حذف، تفاعل...) بدون محتوى فعلي

  // رسائل "بروتوكول" (تغيير مؤقّت اختفاء الرسائل، حذف رسالة، تحديثات مفاتيح
  // التشفير...) بتوصل كـ"رسالة" فعلية من ناحية Baileys (بيكون msg.message
  // موجود)، بس مافيها أي رد حقيقي من العميل. لو ما تجاهلناها، بيتفسر
  // النص الفاضي منها كـ"رد قصير/غير صالح" وبيتبعت سؤال التسجيل مرة تانية
  // بالغلط فوق بعضها (بالظبط زي المثال يلي صار).
  if (msg.message.protocolMessage) return;

  const jid = resolveJid(msg);
  // تجاهل الجروبات (@g.us)، وقنوات/نشرات واتساب الإخبارية (@newsletter -
  // بث عادي ممكن رقم البوت يكون مشترك فيه زي أي رقم واتساب، مش عميل حقيقي
  // إطلاقاً)، ورسائل البوت نفسه. قبل هيك كنا بنعالج رسائل @newsletter
  // بالغلط كأنها عملاء حقيقيين - وده كان بيسبب تلف بجلسات العملاء
  // الحقيقيين، وردود تلقائية عبثية عالقنوات (سلوك بيشبه السبام من ناحية
  // واتساب، واحتمال كبير يكون ساهم بتقييد/حظر الحساب)
  if (!jid || jid.endsWith("@g.us") || jid.endsWith("@newsletter") || jid.endsWith("@broadcast") || msg.key.fromMe)
    return;

  const waId = jid;
  const { phone: resolvedPhone, resolved: phoneResolved } = resolvePhone(msg);
  const body = extractText(msg);

  let session = await WhatsAppSession.findOne({ waId });
  console.log(
    `🔎 waId=${waId} | resolvedPhone=${resolvedPhone || "غير محلول"} | body="${body}" | ` +
      `session.state=${session?.state || "ما في جلسة (جديد كلياً)"}`
  );

  // 🩹 حماية من "جلسة عالقة": لو العميل وقف بمنتصف خطوة (awaiting_*) ومر وقت
  // طويل جداً من دون رد (SESSION_STALE_MS)، بننسى هاي الحالة القديمة ومنعتبره
  // تواصل جديد كلياً. بدون هاي الحماية، أي جلسة اتعلقت (مثلاً: العميل تجاهل
  // البوت نهائياً وخلصت محاولات التذكير MAX_STALL_REPEATS، أو السيرفر انطفى
  // ورجع اشتغل ووقعت المتابعات المجدولة) بتضل عالقة *للأبد* - وأي رسالة
  // جديدة منه بعد هيك (حتى لو مسح QR من الأول) بتتفسر غلط على أساس آخر
  // خطوة قديمة (مثلاً يترد عليه "ابعت رقمك" بدل ما ترحب فيه من جديد).
  const SESSION_STALE_MS = 24 * 60 * 60 * 1000; // ٢٤ ساعة
  if (
    session &&
    session.state !== "idle" &&
    session.lastMessageAt &&
    Date.now() - session.lastMessageAt.getTime() > SESSION_STALE_MS
  ) {
    console.log(`🩹 جلسة ${waId} عالقة بحالة "${session.state}" من أكتر من 24 ساعة - عم نصفّرها ونعتبره تواصل جديد.`);
    session.state = "idle";
    session.establishmentId = null;
    session.pendingName = null;
    session.pendingReferralCode = null;
    await session.save();
  }

  // 🆕 [إصلاح - أولوية مطلقة لمسح QR جوا الشات] لو هاي الرسالة تحديداً هي
  // إشارة "مسح QR جوا الشات" (msg._viaQrRescan، شوف InChatQrScanner/
  // handleQrRescanSuccess بـWebChat.jsx) - لازم تُعامل دايماً كـ"محاولة
  // بدء زيارة جديدة" بغض النظر شو كانت حالة الجلسة (session.state) وقتها.
  // بدون هيك، لو الجلسة عالقة بحالة awaiting_* قديمة من محادثة/زيارة
  // سابقة ما اكتملت (مثلاً "الإغلاق التلقائي" المجدول ما وصل وقته بعد،
  // أو فشل لأي سبب)، إشارة مسح الـQR الجديدة كانت بتنبلع بصمت تام جوا
  // منطق الحالة القديمة (أوضح مثال: awaiting_photo بترجع بصمت تماماً لو
  // النص مش صورة - شوف handlePhotoResponse) - يعني العميل يمسح QR فعلياً
  // صح وما يوصله أي رد إطلاقاً، رغم إنه فعلياً "زيارة جديدة" مستحقة.
  if (msg._viaQrRescan) {
    await resolveNewOrReturnVisit({ msg, waId, resolvedPhone, body });
    return;
  }

  // 🩹 [إصلاح] "فحص زيارة تقني" (msg._visitCheck، شوف webChat.service.js) -
  // رسالة صامتة بيبعتها الفرونت إند تلقائياً لوحده لما عميل قديم يفتح
  // الشات، مش رد فعلي كتبه الزبون. لو الزبون أصلاً بمنتصف خطوة (مستني يرد
  // على سؤال - أي حالة awaiting_* غير idle)، لازم نتجاهلها بالكامل هون
  // وما نخليها توصل لمعالج الخطوة الحالية (كانت قبل هيك بتتفسر غلط كجواب
  // فعلي، مثلاً بتفعّل رسالة تصحيح "ممكن تكتبلنا اسم الأكلة؟" رغم إنه
  // الزبون ما كتب شي). لو كانت الجلسة idle فعلاً (أو ما في جلسة أصلاً)،
  // منخليها تكمل مسارها الطبيعي تحت (فحص زيارة جديدة/راجعة).
  if (msg._visitCheck && session && session.state !== "idle") {
    return;
  }

  // 0) مستنيين تأكيد رقم الواتساب يدوياً (النظام ما قدر يحله تلقائياً)
  if (session && session.state === "awaiting_phone_confirm" && session.establishmentId) {
    const confirmedPhone = looksLikePhoneNumber(body);
    if (!confirmedPhone) {
      await reply(msg, "ممكن تكتب رقم واتسابك بالأرقام بس (مثلاً 972521234567)؟ 🙏");
      return;
    }
    await followUpService.cancelPendingStallReminder(waId);

    const establishment = await Establishment.findById(session.establishmentId);
    if (!establishment) {
      session.state = "idle";
      session.establishmentId = null;
      session.pendingName = null;
      await session.save();
      return;
    }

    const customer = await findOrCreateCustomer({ name: session.pendingName || "عميل", phone: confirmedPhone, email: null });
    if (customer.waId !== waId) {
      customer.waId = waId;
      await customer.save();
    }
    // 🩹 ما عاد منلمس الجلسة هون بعد الاستدعاء - completeFirstVisitRegistration
    // (وhandleReturnVisit جواها لو تعارض) هلق بيتكفلوا هني بحطّ الجلسة على
    // الحالة الصح (awaiting_photo) بنفسهم مباشرة. كنا قبل هيك دايماً
    // نصفّرها لـ"idle" هون بعد الاستدعاء مباشرة - يعني حتى لو الفنكشن فوق
    // حطت الحالة صح، كنا منمسحها وننسف الشغل فوراً بنفس اللحظة.
    await completeFirstVisitRegistration({ msg, customer, establishment, waId, referralCode: session.pendingReferralCode, qrScannedAt: session.qrScannedAt });
    return;
  }

  // 1) في محادثة تسجيل شغالة ومستنيين الاسم
  if (session && session.state === "awaiting_name" && session.establishmentId) {
    if (!body) return; // رسالة بدون نص فعلي (مش رد حقيقي من العميل) - نتجاهلها بصمت
    if (body.length < 2) {
      await reply(msg, "ممكن تبعت اسمك كامل عشان نسجلك؟ 🙏");
      return;
    }
    await followUpService.cancelPendingStallReminder(waId);

    const establishment = await Establishment.findById(session.establishmentId);
    if (!establishment) {
      session.state = "idle";
      session.establishmentId = null;
      await session.save();
      return;
    }

    // رسالة شكر انتقالية بعد ما ياخد الاسم، قبل ما ننتقل للخطوة الجاية
    // (تأكيد الرقم لو احتاج، أو إتمام التسجيل مباشرة)
    // 🩹 [إصلاح] skipHistory:true - جزء من هاندشيك التسجيل الآلي (شوف تعليق
    // reply() فوق) - ما بدنا نحفظها بالمحادثة، الطلب صراحة إنها تنشال.
    await reply(
      msg,
      `شكراً | ${body}\n` +
        `لإنضمامك لمجتمع ${establishment.name} تجربة ممتعة \n` +
        `نتمناها لكــــــ داخل صالات المطعم 🌿\n\n\n` +
        `للحصول على نقاطـــ الــزيارة \n` +
        `الأولى تابع خطوات الإنضمام\n` +
        `*لمجتمع ${establishment.name}* ™️`,
      { skipHistory: true }
    );

    if (!phoneResolved) {
      session.state = "awaiting_phone_confirm";
      session.pendingName = body;
      session.lastMessageAt = new Date();
      await session.save();
      const phoneConfirmMessageText =
        `${body} | لضمان تحقيق\n` +
        `تواصل فاعل داخل *مجتمع ${establishment.name}*\n\n` +
        `يرجي تزويدي برقمــــــ الواتســـــ\n` +
        `الخاص فيكم مع المقدمـة الدولية\n\n` +
        `شكراً لكم 🌹🫡`;
      // 🩹 [إصلاح] skipHistory:true - نفس تفسير رسالة الشكر فوق (جزء من
      // هاندشيك التسجيل الآلي، مطلوب صراحة إنه ما يظهر بالمحادثة إطلاقاً)
      const sentId = await reply(msg, phoneConfirmMessageText, { skipHistory: true });
      await followUpService.scheduleStallReminder({
        customerId: null,
        establishmentId: establishment._id,
        waId,
        state: "awaiting_phone_confirm",
        message: phoneConfirmMessageText,
        webChatMessageId: msg._isWebChat ? sentId : null,
      });
      return;
    }

    const customer = await findOrCreateCustomer({ name: body, phone: resolvedPhone, email: null });
    if (customer.waId !== waId) {
      customer.waId = waId;
      await customer.save();
    }
    // 🩹 نفس تفسير التعليق المطابق فوق - ما عاد منصفّر الجلسة هون، صارت
    // مسؤولية completeFirstVisitRegistration تحطها صح مباشرة.
    await completeFirstVisitRegistration({ msg, customer, establishment, waId, referralCode: session.pendingReferralCode, qrScannedAt: session.qrScannedAt });
    return;
  }

  // 2) مستنيين صورة الوجبة (+ رقم الطاولة اختياري)
  if (session && session.state === "awaiting_photo" && session.establishmentId) {
    await handlePhotoResponse({ msg, waId, phone: resolvedPhone, body, session });
    return;
  }

  // 2.5) مستنيين اسم الأكلة (بعد الصورة، قبل التقييم)
  if (session && session.state === "awaiting_meal_name" && session.establishmentId) {
    await handleMealNameResponse({ msg, waId, phone: resolvedPhone, body, session });
    return;
  }

  // 3) مستنيين رأي العميل بتجربته
  if (session && session.state === "awaiting_rating" && session.establishmentId) {
    await handleRatingResponse({ msg, waId, phone: resolvedPhone, body, session });
    return;
  }

  // 4) مستنيين تأكيد إنه خلص زيارته (نعم/لا)
  if (session && session.state === "awaiting_visit_end" && session.establishmentId) {
    await handleVisitEndResponse({ msg, waId, phone: resolvedPhone, body, session });
    return;
  }

  // 5) رسالة جديدة (أول تواصل) - نفس المنطق يلي فوق بالضبط (استخدمناه هون
  // وباستثناء الأولوية لمسح QR جوا الشات فوق - شوف resolveNewOrReturnVisit)
  const handledAsNewOrReturnVisit = await resolveNewOrReturnVisit({ msg, waId, resolvedPhone, body });
  if (handledAsNewOrReturnVisit) return;

  // 6) رسالة عامة مش مرتبطة بأي كود منشأة ولا اتصال مخصص - نحاول رد ذكي
  // (AI) مبني على بيانات العميل الفعلية، وإلا نرجع للرد الافتراضي الثابت
  if (body) {
    const aiReply = await tryAiReply({ waId, phone: resolvedPhone, userMessage: body });
    if (aiReply) {
      await reply(msg, aiReply);
      return;
    }
    await reply(msg, "أهلاً 👋 لتنضم لبرنامج ولاء أحد المطاعم/المحلات، امسح كود QR الخاص فيهم من عندهم مباشرة.");
  }
}

// 🩹 [جديد] استخرجناها من منطق "رسالة جديدة" (كانت جوا handleIncomingMessage
// مباشرة) لدالة مستقلة - عشان نقدر نستدعيها بأولوية مطلقة لرسالة "مسح QR
// جوا الشات" (شوف msg._viaQrRescan فوق) بدون ما تمر أولاً عبر فحوصات
// session.state (awaiting_*) يلي ممكن تبلعها بصمت لو الجلسة عالقة بحالة
// قديمة. بترجع true لو تعاملت مع الرسالة (والاستدعاء الأصلي لازم يعمل
// return فوراً)، أو false لو ما في establishment مرتبط (يكمل الاستدعاء
// الأصلي لمنطق "رسالة عامة" - القسم 6).
async function resolveNewOrReturnVisit({ msg, waId, resolvedPhone, body }) {
  // نحاول نلاقي كود منشأة جوا النص، وإلا (لو هاد الاتصال مخصص أصلاً
  // لمنشأة واحدة بوضع "لكل منشأة رقمها") منستخدم المنشأة الافتراضية تبع
  // الاتصال مباشرة بدون ما نحتاج الكود إطلاقاً
  const slug = extractSlugFromMessage(body);
  // كود إحالة اختياري (QR مشاهير أو رابط دعوة صديق) - بواتساب بيجي جوا نص
  // الرسالة نفسها ("دعوة: CODE")، بس بشات الويب بيجي مباشرة عن طريق
  // ?ref=CODE بالرابط (شوف webChat.service.js/join و WebChat.jsx) لأنه ما
  // في نص رسالة مُعبّأ مسبقاً زي واتساب - msg._referralCode بتنمرّر جاهزة
  const referralCodeStr = msg._referralCode || extractReferralCodeFromMessage(body);
  let establishment = null;
  if (slug) {
    establishment = await Establishment.findOne({ slug, isActive: true });
    if (!establishment) {
      await reply(msg, "ما لقينا هاد المطعم/المحل، تأكد إنك ماسح QR الصحيح 🙏");
      return true;
    }
  } else if (msg._defaultEstablishmentId) {
    establishment = await Establishment.findById(msg._defaultEstablishmentId);
  }

  if (!establishment) return false;

  // منفضّل البحث عن العميل عن طريق waId (معرّف واتساب ثابت ومضمون) قبل
  // الرقم - عشان لو رقم العميل كان اتحل غلط قبل هيك واتصحح يدوياً، لسا
  // نقدر نتعرف عليه صح بالمرات الجاية
  const existingCustomer = (await Customer.findOne({ waId })) || (await Customer.findOne({ phone: resolvedPhone }));

  if (existingCustomer) {
    if (existingCustomer.waId !== waId) {
      existingCustomer.waId = waId;
      await existingCustomer.save();
    }

    const existingProfile = await CustomerProfile.findOne({
      customerId: existingCustomer._id,
      establishmentId: establishment._id,
    });

    if (!existingProfile) {
      await completeFirstVisitRegistration({ msg, customer: existingCustomer, establishment, waId, referralCode: referralCodeStr });
      return true;
    }

    await handleReturnVisit({ msg, customer: existingCustomer, profile: existingProfile, establishment, waId });
    return true;
  }

  // 🔒 رجّعنا شرط "لازم يكون جاي فعلياً من مسح QR" (isValidQrVisit) قبل
  // ما نبلّش تسجيل عميل جديد كلياً - بطلب صريح: أول تسجيل لازم يجي من
  // مسح QR حقيقي بكاميرا الجوال العادية (?src=qr بالرابط، أو حتى ماسح
  // QR جوا الشات لو صار بطريقة ما بدون ذلك). الزيارات يلي بعد هيك (بعد
  // أول تسجيل) لازم حصراً تجي من الماسح جوا الشات (InChatQrScanner
  // بـWebChat.jsx) - شوف isValidQrVisit فوق و"requireInChatRescan" يلي
  // بتستخدمه handleReturnVisit تحت. بينطبق بس على شات الويب (شوف
  // isValidQrVisit فوق - بترجع true دايماً لرسائل واتساب العادية).
  //
  // ⚠️ ملاحظة: هاد بالضبط الشرط يلي كان اتشال قبل هيك لأنه سبّب احتكاك
  // حقيقي على آيفون تحديداً (اختلاف سياق التخزين بين المتصفح والتطبيق
  // المثبّت بيخلي إشارة "مسح QR" ما توصل صح أحياناً، فيضل العميل عالق
  // ما يقدر يسجل). لو رجعت نفس المشكلة، هاد أول مكان نرجع نفحصه.
  if (!(await isValidQrVisit(msg, establishment._id))) {
    await reply(msg, "لتسجّل لأول مرة، لازم تمسح رمز QR الموجود بالمحل عن طريق كاميرا جوالك مباشرة 📷🙏");
    return true;
  }

  // عميل جديد كلياً - منسأله عن اسمه ومنخزن حالة المحادثة
  // لحظة "قراءة QR" الفعلية (شوف qrScannedAt بموديل WhatsAppSession) -
  // بشات الويب بتوصل جاهزة من الفرونت إند (msg._qrScannedMsAgo، فرق
  // زمني من لحظة تحميل الصفحة فعلياً - شوف pageLoadAtRef بـWebChat.jsx)، وبواتساب ما في
  // زرار "قراءة" منفصل عندنا فبنعتبر أول رسالة توصلنا هي أقرب تقريب
  // (نفس اللحظة). resolveQrScannedAt بترفض أي قيمة غير منطقية (مستقبلية،
  // أو قديمة جداً - أكتر من ساعة - يمكن تلاعب أو ساعة جهاز غلط) وترجع
  // الوقت الحالي بدلها بهيك الحالات.
  const qrScannedAt = resolveQrScannedAt(msg._qrScannedMsAgo);
  await WhatsAppSession.findOneAndUpdate(
    { waId },
    { waId, establishmentId: establishment._id, state: "awaiting_name", pendingReferralCode: referralCodeStr, lastMessageAt: new Date(), qrScannedAt },
    { upsert: true }
  );
  const welcomeMessageText =
    `أهلاً بكــــــــ في مجتمع ${establishment.name} 🫶🏻 \n` +
    `يسعدنا انضمامك إلى المجتمع 🌿\n\n` +
    `كــــل زيارة للمطعم تعني نقاط أكثر \n\n` +
    `لتكون جزء من هذا المجتمع \n` +
    `يُرجى تزويدي بالإسم الكريم 〽️`;
  // 🩹 [إصلاح] skipHistory:true - نفس تفسير رسائل الهاندشيك فوق. ما
  // بيأثر على واتساب الحقيقي (skipHistory بيتجاهل بالكامل بمسار
  // enqueueSend، مالوش علاقة بحفظ رسائل واتساب أصلاً) - بيأثر بس على
  // شات الويب لما تكون الرسالة "صامتة" (msg._silent، شوف reply() فوق).
  await reply(msg, welcomeMessageText, { skipHistory: true });
  await followUpService.scheduleStallReminder({
    customerId: null,
    establishmentId: establishment._id,
    waId,
    state: "awaiting_name",
    message: welcomeMessageText,
    webChatMessageId: null,
  });
  return true;
}

// بتعامل مع "زيارة متكررة" (عميل عنده CustomerProfile أصلاً بهاي المنشأة) -
// بتحسب نقاط الزيارة، بترسل رسالة "أهلاً ألف"، وبتجدول طلب صورة الوجبة.
// نفس المنطق مستخدم بمكانين، وبفرق مهم بينهم بخصوص "شرط مسح QR جوا الشات":
//   (1) المسار الطبيعي - جلسة/تاب موجود أصلاً وعرفنا العميل فوراً (waId أو
//       رقمه اتحل تلقائياً) - هون لازم نتشدد (requireInChatRescan: true)،
//       وإلا أي حدا بس يعيد فتح تاب/رابط قديم رح ياخذ زيارة جديدة مجاناً.
//   (2) 🆕 كحماية إضافية جوا completeFirstVisitRegistration - لما عميل
//       يوصل بجلسة جديدة كلياً (ما في chatId محفوظ، مثلاً حذف اختصار
//       PWA المثبّت ومسح الكاش، أو فتح من جهاز/متصفح تاني) وعبّى فورم
//       التسجيل من الصفر (اسم + رقم)، فاكتشفنا إنه أصلاً عنده حساب/بروفايل
//       سابق بنفس رقمه. هاد العميل ما كان قدامه أي خيار "امسح QR جوا
//       الشات" أصلاً (ما دخل شات فيه هاد الزر لسا) - هوية حضوره بالمحل
//       أصلاً مثبتة بمسح QR الخارجي بأول رسالة إله بهاي الجلسة (نفس شرط
//       التسجيل الجديد العادي، isValidQrVisit بدون requireInChatRescan
//       فوق بـhandleIncomingMessage). فمنمرر requireInChatRescan: false
//       هون تحديداً - وإلا كان رح يظل عالق ما تنحسب زيارته ويشوف رسالة
//       "انتهت الزيارة السابقة" بمنتصف تسجيله بدل ما يكمل بشكل طبيعي.
async function handleReturnVisit({ msg, customer, profile, establishment, waId, requireInChatRescan = true }) {
  // قاعدة "نافذة الزيارة" (Visit Window) لمنع التلاعب: أي تواصل خلال
  // VISIT_WINDOW_MS من آخر زيارة بيعتبر جزء من نفس الزيارة (مش زيارة
  // جديدة تُحسب لوحدها) - وبعد ما تنتهي النافذة، أي تواصل جديد يُحسب
  // كزيارة مستقلة. ١٢ ساعة افتراضياً (قابلة للتعديل عن طريق متغير
  // البيئة VISIT_WINDOW_HOURS لو احتجتوا قيمة مختلفة لاحقاً).
  // 🩹 [إصلاح] القيمة نفسها هلق محسوبة بمكان واحد بس (followUp.service.js/
  // getVisitWindowMs) - عشان تضل متطابقة تماماً مع توقيت "الإغلاق التلقائي"
  // للزيارة (scheduleVisitAutoClose تحت) بدون ما تتكرر وتنحرف بملفين.
  const VISIT_WINDOW_MS = followUpService.getVisitWindowMs();
  const msSinceLastVisit = profile.lastVisitAt ? Date.now() - profile.lastVisitAt.getTime() : Infinity;

  if (msSinceLastVisit < VISIT_WINDOW_MS) {
    // ما منبعت أي رسالة للعميل بهاي الحالة - مسح الـ QR أكتر من مرة
    // بنفس الفترة (مثلاً بالغلط أو فضول) ما لازم يوصله أي رد أصلاً،
    // بس منضل ما نحسبها زيارة جديدة بالنظام
    return;
  }

  // عدّت نافذة الزيارة، يعني هاد رح يُحسب "زيارة جديدة" - لشات الويب
  // تحديداً هاد لازم يكون جاي فعلياً من ماسح QR الموجود جوا المحادثة
  // (InChatQrScanner بـWebChat.jsx)، مش مجرد وصول عادي للمحادثة (فتح
  // رابط الـQR الخارجي من جديد، تطبيق مثبّت PWA، تاب قديم رجع اتفعّل...).
  // requireInChatRescan: true هون تحديداً هو الفرق الجوهري بين "QR
  // الخارجي" (يفتح المحادثة بس بعد أول زيارة، ما بينشئ زيارة جديدة أبداً)
  // و"QR جوا الشات" (الوحيد المسموح إله ينشئ زيارة جديدة) - شوف الشرح
  // المفصّل فوق isValidQrVisit. لو ما تحقق الشرط، منضل بصمت من غير ما
  // نسجّل زيارة ولا نقاط - بالظبط زي حالة "ضمن نفس الزيارة" فوق، لحد ما
  // يمسح QR فعلي جوا الشات ويسجّلها صح (الواجهة بتعرض زر "امسح QR الآن"
  // تلقائياً لما تكون الزيارة السابقة خلصت - شوف chatLocked بـWebChat.jsx)
  //
  // 🆕 requireInChatRescan صار بارامتر (شوف شرح الفرق فوق جنب تعريف
  // الدالة) - افتراضياً true (نفس السلوك القديم)، بس completeFirstVisitRegistration
  // بيمررها false تحديداً لحالة "اكتشاف حساب قديم أثناء تسجيل جديد".
  if (!(await isValidQrVisit(msg, establishment._id, { requireInChatRescan }))) {
    // 🩹 [إصلاح] لازم نفرّق بين حالتين مختلفتين تماماً هون:
    //   (أ) العميل مجرد وصل/بعت رسالة عادية بدون ما يمسح شي جوا الشات
    //       أصلاً (requireInChatRescan فشل لأنه msg._viaQrRescan أصلاً
    //       false) - هون منطقي نطلب منه يستخدم الماسح، وتهدئة الـ٥ دقايق
    //       (NOTICE_COOLDOWN) منطقية عشان ما نكرر نفس الطلب على كل رسالة.
    //   (ب) العميل فعلياً استخدم ماسح QR جوا الشات هلق تواً (msg._viaQrRescan
    //       === true) بس الفحص فشل بسبب الموقع الجغرافي (isWithinBranchRadius
    //       رجعت false - بعيد عن الفرع، أو صلاحية الموقع مرفوضة/لسا ما
    //       وصلت). قبل هالإصلاح، كانت هاي الحالة تدخل بنفس مسار التهدئة
    //       فوق - فلو كان في تنبيه "انتهت الزيارة" انبعت قبل شوي (مثلاً من
    //       مجرد فتح المحادثة بشكل عادي)، العميل يمسح QR فعلي صح بعدها
    //       بدقيقتين وما يوصله أي رد إطلاقاً (بصمت تام) - بالظبط المشكلة
    //       يلي بتصير: "مسحت الـQR بس ما إجاني شي، وبعدين رجعت فتحت
    //       الاختصار ولسا طالبني امسح من جديد" - لأنه الزيارة أصلاً ما
    //       انسجلت أبداً بالسيرفر (لا BotVisit جديد ولا تحديث chatLocked).
    //       هون لازم نرد عليه *دايماً* (بدون تهدئة) برسالة واضحة تفسر
    //       ليش تحديداً فشل (الموقع)، بدل الرسالة العامة "استخدم الماسح"
    //       يلي أصلاً استخدمه ومربكة إله.
    if (msg._isWebChat && msg._viaQrRescan) {
      await reply(
        msg,
        "ما قدرنا نتأكد إنك داخل المحل حالياً (الموقع الجغرافي). فعّل صلاحية الموقع من إعدادات المتصفح وتأكد إنك قريب من المحل، وجرب تمسح QR من جديد 📍🙏"
      );
      return;
    }

    // 🆕 الزيارة السابقة خلصت فعلياً (عدّت نافذة الزيارة) بس الوصول هلق
    // ما كان عن طريق ماسح QR جوا الشات (مثلاً إعادة فتح رابط الـQR
    // الخارجي، أو تطبيق مثبّت، أو مجرد رسالة عادية والجلسة لسا شغالة) -
    // هون تحديداً لازم نوضّح للعميل صراحة الطريقة الصحيحة لبدء زيارة
    // جديدة، بدل ما نتجاهله بصمت زي حالة "ضمن نفس الزيارة" فوق. منطبّق
    // تهدئة بسيطة (كحد أقصى مرة كل ٥ دقايق) عشان ما نكرر نفس الرسالة على
    // كل رسالة عادية يبعتها العميل وهو أصلاً واقف بنفس الحالة
    if (msg._isWebChat) {
      const NOTICE_COOLDOWN_MS = 5 * 60 * 1000;
      const session = await WhatsAppSession.findOne({ waId });
      const lastNoticeAt = session?.lastVisitEndedNoticeAt;
      if (!lastNoticeAt || Date.now() - lastNoticeAt.getTime() > NOTICE_COOLDOWN_MS) {
        await reply(msg, "انتهت الزيارة السابقة. لبدء زيارة جديدة، استخدم ماسح QR الموجود داخل المحادثة.");
        await WhatsAppSession.findOneAndUpdate(
          { waId },
          { waId, establishmentId: establishment._id, lastVisitEndedNoticeAt: new Date() },
          { upsert: true }
        );
      }
    }
    return;
  }

  profile.visitsCount = (profile.visitsCount || 0) + 1;
  profile.lastVisitAt = new Date();

  const visitPoints = establishment.engagementPoints?.visit ?? 0;
  profile.pointsBalance = (profile.pointsBalance || 0) + visitPoints;
  profile.totalPointsEarned = (profile.totalPointsEarned || 0) + visitPoints;
  await profile.save();

  await BotVisit.create({
    customerId: customer._id,
    establishmentId: establishment._id,
    waId,
    visitPoints,
  });

  // تصفير تنبيه "انتهت الزيارة السابقة" (لو كان انبعت سابقاً) - عشان
  // يشتغل من جديد بشكل نظيف لو خلصت هاي الزيارة الجديدة واحتجنا ننبهه
  // تاني بالمستقبل
  await WhatsAppSession.findOneAndUpdate({ waId }, { $set: { lastVisitEndedNoticeAt: null } });

  // إعادة حساب تصنيف العميل (نشاط + حالة recency) فوراً بعد الزيارة الجديدة
  const { classifyProfile } = require("./classification.service");
  await classifyProfile(profile);

  await reply(
    msg,
    `أهلاً ألف  | ${customer.name}\n` +
      `هذه زيارتك رقم  *${profile.visitsCount}* لل${establishment.name}\n\n` +
      `سعداء جداً بزيارتكـــــــ الجديدة\n` +
      `نتمنى لكم وقتاً ســــعيداً وزيارة\n` +
      `ممتعة 😉\n\n` +
      `لقد حصلت على *${formatPoints(visitPoints)}* نقطة في\n` +
      `هذه الزيارة ✨🌹\n\n` +
      `*لا تنسى تفاعلكـ مع الرسائل يعني*\n` +
      `*المزيد والمزيد من النقاط*`
  );

  // 🩹 [جديد] لو صاحب المنشأة عطّل مؤقتاً سلسلة رسائل المتابعة لعملاء
  // شات الويب (establishment.webChatFollowUpsPaused) - ما منجدول أي شي
  // بعد رسالة الترحيب فوق (طلب صورة/تقييم/إغلاق تلقائي...). بتضل الحالة
  // "idle" (بدل "awaiting_photo") عشان ما يصير في أي تذكير أو ملاحقة
  // تلقائية - العميل حر يرسل إلنا وقتما بده بدون أي إلحاح آلي. ما بيأثر
  // على بوت الواتساب الحقيقي إطلاقاً (شرط msg._isWebChat).
  const skipWebChatFollowUps = msg._isWebChat && establishment.webChatFollowUpsPaused;

  if (skipWebChatFollowUps) {
    await WhatsAppSession.findOneAndUpdate(
      { waId },
      {
        waId,
        establishmentId: establishment._id,
        state: "idle",
        pendingName: null,
        pendingReferralCode: null,
        lastMessageAt: new Date(),
      },
      { upsert: true }
    );
    return;
  }

  await WhatsAppSession.findOneAndUpdate(
    { waId },
    {
      waId,
      establishmentId: establishment._id,
      state: "awaiting_photo",
      pendingName: null,
      pendingReferralCode: null,
      lastMessageAt: new Date(),
      photoRequestSentAt: null,
      invalidReplyNoticeSentAt: null,
    },
    { upsert: true }
  );

  await followUpService.schedulePhotoRequest({
    customerId: customer._id,
    establishmentId: establishment._id,
    waId,
  });

  // 🩹 [جديد] منجدول إغلاق تلقائي لهاي الزيارة قبل نهاية نافذة الـ12 ساعة
  // بشوي (شوف الشرح المفصّل جنب scheduleVisitAutoClose بـ followUp.service.js)
  // - لو العميل طنّش سلسلة الرسائل (كلها أو بعضها) وما أكد صراحة إنه خلص،
  // بيوصله ملخص نقاطه بروحنا قبل ما تنفتح نافذة زيارة جديدة
  await followUpService.scheduleVisitAutoClose({
    customerId: customer._id,
    establishmentId: establishment._id,
    waId,
  });
}

// بتكمّل تسجيل أول زيارة للعميل بهاي المنشأة
async function completeFirstVisitRegistration({ msg, customer, establishment, waId, referralCode, qrScannedAt }) {
  // 🩹 حماية من تعارض التسجيل المزدوج: ممكن يصير (خصوصاً بشات الويب، لو
  // نفس العميل الحقيقي فتح المتصفح من جهازين/جلستين مختلفتين وعبّى الفورم
  // بكل وحدة قبل ما يكمّل بالأولى) إنه نفس الزبون (نفس رقم الهاتف) توصله
  // لهون وهو أصلاً عنده CustomerProfile سابق بهاي المنشأة. من غير هاي
  // الحماية، محاولة إنشاء profile ثاني كانت رح تفشل بخطأ duplicate key
  // (customerId+establishmentId فريد بقاعدة البيانات) وتوقف الرد نهائياً -
  // فبدل هيك، منعاملها كزيارة متكررة عادية.
  const existingProfile = await CustomerProfile.findOne({ customerId: customer._id, establishmentId: establishment._id });
  if (existingProfile) {
    await handleReturnVisit({ msg, customer, profile: existingProfile, establishment, waId, requireInChatRescan: false });
    return;
  }

  // عميل موجود أصلاً بمنشأة تانية (أو وصل هون بطريقة تانية) بس أول زيارة
  // إله بهاي المنشأة تحديداً - نفس منطق العميل الجديد كلياً: ما عاد في
  // شرط "لازم يكون جاي فعلياً من مسح QR" هون (شوف الشرح فوق بالفرع
  // المقابل)، بنبلّش تسجيل عضويته/زيارته الأولى فيها مباشرة

  const signupPoints = establishment.engagementPoints?.signup ?? 0;
  const membershipCode = await generateMembershipCode(establishment);

  // كود الإحالة (لو موجود) - بيحدد مصدر العميل الدقيق (source) ومين
  // المُحيل (لو نوعه "customer") عشان نكافئه بنقاط الإحالة
  let referral = null;
  if (referralCode) {
    referral = await ReferralCode.findOne({ code: referralCode, establishmentId: establishment._id, isActive: true });
  }

  const profile = await CustomerProfile.create({
    customerId: customer._id,
    establishmentId: establishment._id,
    source: referral
      ? referral.type === "celebrity"
        ? "celebrity_qr"
        : "referral_link"
      : msg._isWebChat
      ? "web_chat"
      : "whatsapp_bot",
    referredByCode: referral ? referral.code : null,
    visitsCount: 1,
    lastVisitAt: new Date(),
    membershipCode,
    pointsBalance: signupPoints,
    totalPointsEarned: signupPoints,
  });

  await BotVisit.create({ customerId: customer._id, establishmentId: establishment._id, waId, signupPoints });

  // تصنيف العميل الأولي (بيطلع activityTier: "new" - زائر جديد، أول زيارة إله)
  const { classifyProfile } = require("./classification.service");
  await classifyProfile(profile);

  if (referral) {
    referral.signupCount += 1;
    await referral.save();

    // كود عميل (مش مشهور) -> صاحب الكود بياخد نقاط إحالة + إشعار واتساب بسيط
    if (referral.type === "customer" && referral.referrerCustomerId) {
      const referralPoints = establishment.engagementPoints?.referral ?? 0;
      const referrerProfile = await CustomerProfile.findOne({
        customerId: referral.referrerCustomerId,
        establishmentId: establishment._id,
      });
      if (referrerProfile && referralPoints > 0) {
        referrerProfile.pointsBalance += referralPoints;
        referrerProfile.totalPointsEarned += referralPoints;
        referrerProfile.referralPointsEarned = (referrerProfile.referralPointsEarned || 0) + referralPoints;
        await referrerProfile.save();

        const referrerCustomer = await Customer.findById(referral.referrerCustomerId);
        if (referrerCustomer?.waId) {
          sendMessage(
            referrerCustomer.waId,
            `🎉 صديقك ${customer.name} انضم لمجتمع ${establishment.name} عن طريق رابط دعوتك!\n` +
              `مبروك، حصلت على ${formatPoints(referralPoints)} نقطة إحالة إضافية 🙌`,
            establishment._id
          ).catch(() => {}); // إشعار "nice to have" - ما بدنا نوقف عملية التسجيل لو فشل الإرسال
        }
      }
    }
  }

  await reply(
    msg,
    `أهلاً بكم | ${customer.name}  🫶🏻\n` +
      `تم إنشاء عضويتكـــ في *مجتمع ${establishment.name}*  بنجاح\n` +
      ` *رمز العضوية* الخاص بك : [${membershipCode}]\n\n` +
      `مباركـ لقد حصلت على :\n` +
      ` *${formatPoints(signupPoints)} نقطة*  تضاف إلى\n\n` +
      `رصيد نقاطكـ في \n` +
      `*مجتمع ${establishment.name}*™️\n\n` +
      `كل زيارة جديدة وتفاعل مع المجتمع تزيد من فرصـة\n` +
      ` جمع نقاطـــــــ أعلى للحصول على *مكافئات  أكثر*\n \n` +
      `نتمنى لك تجربة ممتعة مع *مجتمع ${establishment.name}* ™️ ❤️`
  );

  // 🩹 نفس تفسير التعليق المطابق فوق بـhandleReturnVisit - منحط الجلسة على
  // "مستنيين صورة" فوراً هون بدل ما نستنى الرسالة المجدولة تحت.
  //
  // 🩹 [جديد] ونفس منطق الإيقاف المؤقت لعملاء شات الويب (شوف الشرح المفصّل
  // بـhandleReturnVisit فوق) - لو establishment.webChatFollowUpsPaused
  // مفعّل، بتوقف السلسلة هون مباشرة بعد رسالة "أهلاً بكم" فوق، وتضل
  // الحالة "idle" بدون أي تذكير أو ملاحقة تلقائية
  const skipWebChatFollowUps = msg._isWebChat && establishment.webChatFollowUpsPaused;

  if (skipWebChatFollowUps) {
    await WhatsAppSession.findOneAndUpdate(
      { waId },
      {
        waId,
        establishmentId: establishment._id,
        state: "idle",
        pendingName: null,
        pendingReferralCode: null,
        lastMessageAt: new Date(),
      },
      { upsert: true }
    );
    return;
  }

  await WhatsAppSession.findOneAndUpdate(
    { waId },
    {
      waId,
      establishmentId: establishment._id,
      state: "awaiting_photo",
      pendingName: null,
      pendingReferralCode: null,
      lastMessageAt: new Date(),
      photoRequestSentAt: null,
      invalidReplyNoticeSentAt: null,
    },
    { upsert: true }
  );

  await followUpService.schedulePhotoRequest({ customerId: customer._id, establishmentId: establishment._id, waId, baseAt: qrScannedAt });

  // 🩹 [جديد] نفس تفسير التعليق المطابق فوق بـhandleReturnVisit - إغلاق
  // تلقائي لهاي الزيارة (الأولى) قبل نهاية نافذة الـ12 ساعة بشوي
  await followUpService.scheduleVisitAutoClose({
    customerId: customer._id,
    establishmentId: establishment._id,
    waId,
  });
}

// بيدور على العميل بـ waId أول (معرّف واتساب ثابت وموثوق) قبل الرقم
async function findCustomerByWaIdOrPhone(waId, phone) {
  return (await Customer.findOne({ waId })) || (phone ? await Customer.findOne({ phone }) : null);
}

// معالجة رد العميل وهو بحالة "awaiting_photo" - لازم صورة، رقم الطاولة اختياري
async function handlePhotoResponse({ msg, waId, phone, body, session }) {
  const customer = await findCustomerByWaIdOrPhone(waId, phone);
  if (!customer) {
    session.state = "idle";
    await session.save();
    return;
  }

  const imageMessage = msg.message?.imageMessage;
  if (!imageMessage && !msg._webImageUrl) {
    // 🩹 الحالة صارت "awaiting_photo" فوراً وقت التسجيل (قبل ما توصل رسالة
    // "ابعت صورة الوجبة" الفعلية بـ15 دقيقة - شوف الشرح المفصّل بموديل
    // WhatsAppSession/photoRequestSentAt) - عشان نقدر نستقبل الصورة صح لو
    // العميل بعتها من راسه بدري. بس هيك معناه أي رسالة نص عادي (شكر،
    // رياكشن، "تمام"...) بيبعتها العميل خلال هاي الفترة الصامتة كانت قبل
    // هيك بتتفسر غلط كـ"محاولة صورة فشلت" وترجع تبعتله نص الطلب فوراً -
    // يعني كان يبين للعميل إنه "طلب الصورة طلع بسرعة" فور التسجيل لمجرد
    // إنه رد بأي شي، مش فعلياً قبل الـ15 دقيقة. فهلق: لو الرسالة الفعلية
    // لسا ما انبعتت (photoRequestSentAt لسا null)، منتجاهل أي رد نصي
    // بصمت بدل ما نرجع نطلب الصورة قبل وقتها.
    if (!session.photoRequestSentAt) return;

    // 🩹 [إصلاح] ما بعتش صورة (وهاد بعد ما توصلته الرسالة الفعلية فعلاً) -
    // منعيد بعتله نفس رسالة طلب الصورة الأصلية بالحرف، بس *مرة وحدة بس*
    // (نفس مبدأ stall_reminder) - قبل هيك كانت تنبعت من جديد على *كل*
    // رسالة نصية يبعتها العميل بهاي الأثناء، يعني تكرار فعلي مستقل عن
    // مؤقت التذكير المجدول. هلق أول رسالة غلط بتاخد التصحيح، وبعدها
    // البوت ساكت وواقف يستنى الصورة الفعلية (تذكير "؟!" المجدول لسا
    // شغّال بشكل مستقل زي العادة).
    if (session.invalidReplyNoticeSentAt) return;

    const est = await Establishment.findById(session.establishmentId);
    const originalText = followUpService.MESSAGES.meal_photo_request({
      customerName: customer.name || "",
      estName: est?.name || "",
    });
    await reply(msg, originalText);
    session.invalidReplyNoticeSentAt = new Date();
    await session.save();
    return;
  }
  await followUpService.cancelPendingStallReminder(waId);

  let imageUrl = null;
  if (msg._webImageUrl) {
    // الصورة وصلت أصلاً عن طريق رفع REST عادي (شات الويب) - مش رسالة
    // واتساب حقيقية، فما في داعي نحمّلها من جديد عبر Baileys
    imageUrl = msg._webImageUrl;
  } else {
    try {
      const buffer = await downloadMediaMessage(msg, "buffer", {}, { logger, reuploadRequest: msg._sock.updateMediaMessage });
      const ext = (imageMessage.mimetype || "image/jpeg").split("/")[1]?.split(";")[0] || "jpg";
      const filename = `${Date.now()}-${Math.round(Math.random() * 1e9)}.${ext}`;
      fs.writeFileSync(path.join(MEAL_PHOTO_UPLOAD_DIR, filename), buffer);
      imageUrl = `/uploads/meal-photos/${filename}`;
    } catch (err) {
      console.error("WhatsApp bot: فشل تحميل صورة الوجبة:", err.message);
    }
  }

  if (!imageUrl) {
    await reply(msg, "ما قدرت أفتح الصورة، ممكن تبعتها من جديد؟ 🙏");
    return;
  }

  const establishment = await Establishment.findById(session.establishmentId);
  const profile = await CustomerProfile.findOne({ customerId: customer._id, establishmentId: session.establishmentId });
  const botVisit = await BotVisit.findOne({ waId, status: "active" }).sort({ createdAt: -1 });

  const mealPhotoPoints = establishment?.engagementPoints?.mealPhoto ?? 0;

  const mealPhoto = await MealPhoto.create({
    customerId: customer._id,
    establishmentId: session.establishmentId,
    botVisitId: botVisit?._id || null,
    imageUrl,
    tableNumber: body || null,
    pointsAwarded: mealPhotoPoints,
    channel: msg._isWebChat ? "web_chat" : "whatsapp",
  });

  if (profile) {
    profile.pointsBalance = (profile.pointsBalance || 0) + mealPhotoPoints;
    profile.totalPointsEarned = (profile.totalPointsEarned || 0) + mealPhotoPoints;
    await profile.save();
  }
  if (botVisit) {
    botVisit.mealPhotoPoints = mealPhotoPoints;
    await botVisit.save();
  }

  const visitOrdinalSuffix = profile?.visitsCount > 1 ? ` للمرة الـ ${profile.visitsCount}` : "";
  await reply(
    msg,
    `الصورة فعلاً مميزة ســــعداء\n` +
      `جداً لمشاركتك تجربتك الفنية\n` +
      `مع ${establishment?.name || ""}${visitOrdinalSuffix} 🥰\n\n` +
      `مبارك لقد حصلتم على *${formatPoints(mealPhotoPoints)} نقاط* \n` +
      `رصيد نقاطكـــ الحالي: *${formatPoints(profile?.pointsBalance ?? mealPhotoPoints)} نقطة*\n\n` +
      `*مجتمع ${establishment?.name || ""}* ™️`
  );

  // فوراً بعد الشكر، منسأل عن اسم الأكلة (نفس هيكلية رسالة طلب الصورة) -
  // الجلسة بتصير "awaiting_meal_name" وبناخد نفس تذكير "لسا ما جاوبت" يلي
  // بياخده أي سؤال awaiting_* تاني. 🩹 [إصلاح] لو ما رد أبداً رغم
  // التذكيرات، ما منكمل الرحلة (لا تخمين AI ولا انتقال لطلب التقييم) -
  // منوقف بس ونستنى جوابه الفعلي، لما يوصل الرحلة بتكمل طبيعي (شوف
  // processDueFollowUps بـ followUp.service.js).
  const mealNameRequestText = followUpService.MESSAGES.meal_name_request({ customerName: customer.name || "" });
  const sentId = await reply(msg, mealNameRequestText);

  session.state = "awaiting_meal_name";
  session.lastMessageAt = new Date();
  session.invalidReplyNoticeSentAt = null;
  await session.save();

  await followUpService.scheduleStallReminder({
    customerId: customer._id,
    establishmentId: session.establishmentId,
    waId,
    state: "awaiting_meal_name",
    message: mealNameRequestText,
    mealPhotoId: mealPhoto._id,
    webChatMessageId: msg._isWebChat ? sentId : null,
  });
}

// معالجة رد العميل وهو بحالة "awaiting_meal_name"
async function handleMealNameResponse({ msg, waId, phone, body, session }) {
  if (!body) return; // رسالة بدون نص فعلي - نتجاهلها بصمت
  if (body.length < 2) {
    // 🩹 [إصلاح] نفس مبدأ التصحيح لمرة وحدة بس (شوف handlePhotoResponse/
    // handleVisitEndResponse فوق) - بدل ما تتكرر على كل رسالة قصيرة
    if (session.invalidReplyNoticeSentAt) return;
    await reply(msg, "ممكن تكتبلنا اسم الأكلة؟ 🙏");
    session.invalidReplyNoticeSentAt = new Date();
    await session.save();
    return;
  }

  await followUpService.cancelPendingMealNameFallback(waId);
  await followUpService.cancelPendingStallReminder(waId);

  const customer = await findCustomerByWaIdOrPhone(waId, phone);
  const latestPhoto = customer
    ? await MealPhoto.findOne({ customerId: customer._id, establishmentId: session.establishmentId }).sort({
        createdAt: -1,
      })
    : null;

  if (latestPhoto && !latestPhoto.mealName) {
    latestPhoto.mealName = body;
    latestPhoto.mealNameSource = "customer";
    try {
      latestPhoto.mealCategory = await aiService.classifyMealCategory(body);
    } catch (err) {
      console.error("WhatsApp bot: فشل تصنيف اسم الأكلة:", err.message);
    }
    await latestPhoto.save();

    // === تسجيل طلبية تلقائياً بناءً على اسم الأكلة يلي قالها العميل ===
    // لما العميل يبعت صورة وجبته ويقول اسمها عبر البوت، هاي فعلياً "طلبية"
    // حقيقية - فبندورلها على صنف مطابق بمنيو المنشأة (مطابقة نصية بسيطة،
    // بغض النظر عن كبير/صغير الأحرف) ولو لقينا تطابق، منسجلها تلقائياً
    // بـ "سجل الطلبات" (OrderEntry) بنفس سعر الصنف - بدون ما نحتاج أي
    // تدخل يدوي من الموظف.
    try {
      const normalizedMealName = body.trim();
      const matchedProduct = await Product.findOne({
        establishmentId: session.establishmentId,
        name: { $regex: `^${normalizedMealName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" },
      });

      if (matchedProduct && customer) {
        await OrderEntry.create({
          customerId: customer._id,
          establishmentId: session.establishmentId,
          amount: matchedProduct.price,
          orderedAt: latestPhoto.createdAt || new Date(),
          notes: `تسجيل تلقائي من بوت الواتساب - صورة وجبة + اسم الصنف "${matchedProduct.name}"`,
        });

        await CustomerProfile.updateOne(
          { customerId: customer._id, establishmentId: session.establishmentId },
          { $inc: { totalSpent: matchedProduct.price } }
        );
      }
    } catch (err) {
      console.error("WhatsApp bot: فشل تسجيل طلبية تلقائية من اسم الأكلة:", err.message);
    }
  }

  await reply(msg, "صحة وعافية 😉");

  session.state = "idle";
  session.lastMessageAt = new Date();
  await session.save();

  await followUpService.scheduleRatingRequest({
    customerId: customer?._id,
    establishmentId: session.establishmentId,
    waId,
  });
}

// معالجة رد العميل وهو بحالة "awaiting_rating"
// 🩹 [جديد] ما عاد بتعالج الرد فوراً على أول رسالة - العميل كتير بيرد
// بأكتر من رسالة متتالية (رسالة قصيرة الأول وبعدها تفاصيل/شكوى حقيقية).
// بدل ما نقفل السؤال ونرسل الشكر فوراً (وبالتالي نضيّع أي رسالة تانية
// توصل بعدها لأنه الجلسة أصلاً بتكون خرجت من awaiting_rating)، منجمع كل
// رسالة توصل بحالة awaiting_rating عبر followUpService.scheduleRatingFinalize
// (ديباونس RATING_DEBOUNCE_MS) - الجلسة بتضل awaiting_rating طول ما
// العميل عم يرسل، والمعالجة الفعلية (finalizeRating) بتصير بس لما يهدأ.
async function handleRatingResponse({ waId, phone, body, session }) {
  if (!body) return; // رسالة بدون نص فعلي - نتجاهلها بصمت (مش رد حقيقي من العميل)
  await followUpService.cancelPendingStallReminder(waId);

  const customer = await findCustomerByWaIdOrPhone(waId, phone);
  if (!customer) {
    session.state = "idle";
    await session.save();
    return;
  }

  // منحدّث lastMessageAt عشان الجلسة تضل "حيّة" (مش عالقة) طول ما العميل
  // عم يرسل رسايله المتتالية
  session.lastMessageAt = new Date();
  await session.save();

  await followUpService.scheduleRatingFinalize({
    customerId: customer._id,
    establishmentId: session.establishmentId,
    waId,
    text: body,
  });
}

// 🩹 [جديد] المعالجة الفعلية لرد العميل على سؤال التقييم/الملاحظات - بتصير
// بس بعد ما تهدأ فترة الديباونس (شوف handleRatingResponse فوق وscheduleRatingFinalize
// بـfollowUp.service.js). "text" هون هو كل رسايل العميل المتتالية مجمّعة
// سوا (مفصولة بسطر جديد). مستخدمة استباقياً (مش رد على رسالة وارد معينة)
// فمنستخدم sendMessage العامة بدل reply(msg, ...).
async function finalizeRating({ customerId, establishmentId, waId, text }) {
  const customer = customerId ? await Customer.findById(customerId) : await Customer.findOne({ waId });
  if (!customer) return;

  const establishment = await Establishment.findById(establishmentId);
  const profile = await CustomerProfile.findOne({ customerId: customer._id, establishmentId });
  const botVisit = await BotVisit.findOne({ waId, status: "active" }).sort({ createdAt: -1 });

  const ratingMatch = text.match(/\b[1-5]\b/);
  const ratingValue = ratingMatch ? parseInt(ratingMatch[0], 10) : null;
  // شكوى = تقييم سلبي (١-٢ من ٥) - نفس تعريف "شكوى" المستخدم بـ classification.service.js
  // (findLikelyComplaintReason). بهاي الحالة منمنح engagementPoints.complaint بدل
  // engagementPoints.rating - تعويض العميل لأنه بلّغ عن مشكلته بدل ما يسكت.
  const isComplaint = ratingValue !== null && ratingValue <= 2;
  const ratingPoints = isComplaint
    ? establishment?.engagementPoints?.complaint ?? 0
    : establishment?.engagementPoints?.rating ?? 0;

  await Feedback.create({
    customerId: customer._id,
    establishmentId,
    message: text,
    ratingValue,
  });

  if (profile) {
    profile.pointsBalance = (profile.pointsBalance || 0) + ratingPoints;
    profile.totalPointsEarned = (profile.totalPointsEarned || 0) + ratingPoints;
    await profile.save();
  }
  if (botVisit) {
    botVisit.ratingPoints = ratingPoints;
    await botVisit.save();
  }

  const visitOrdinalPhrase = profile?.visitsCount > 1 ? `الـ *${profile.visitsCount}*` : "الأولى";
  await sendMessage(
    waId,
    isComplaint
      ? `يعطيك العافية على صراحتك 🙏 آسفين إنه تجربتك ما كانت بالمستوى المطلوب، ملاحظتك وصلتنا وراح نشتغل عليها.\n` +
          `تعويضاً عن هيك، مبارك حصلت على ${formatPoints(ratingPoints)} نقاط 🥳\n` +
          `رصيدك الحالي: ${formatPoints(profile?.pointsBalance ?? ratingPoints)} نقطة`
      : `شكراً لكم على وقتكم 🕚 \n` +
          `وعلى تقيمكم لتجربة الزيارة\n` +
          `${visitOrdinalPhrase} لـ مطعم ${establishment?.name || ""}\n\n` +
          `لقد حصلت على *${formatPoints(ratingPoints)}* نقاطـــ \n` +
          `مقابل استمرار تفاعلك داخل \n` +
          `المجتمع\n\n` +
          `رصيد نقاطك الحالي: *${formatPoints(profile?.pointsBalance ?? ratingPoints)}* نقطة\n` +
          `*مجتمع ${establishment?.name || ""}* ™️`,
    establishmentId
  );

  await WhatsAppSession.findOneAndUpdate(
    { waId },
    { waId, establishmentId, state: "idle", lastMessageAt: new Date() },
    { upsert: true }
  );

  await followUpService.scheduleVisitEndCheck({ customerId: customer._id, establishmentId, waId });
}

function isAffirmative(body) {
  const normalized = (body || "").trim().toLowerCase();
  return /^(نعم|ايوا|أيوا|ايوة|أيوة|اه|أه|yes|y|ok|تمام|خلص|خلصت)/.test(normalized);
}

// معالجة رد العميل وهو بحالة "awaiting_visit_end"
async function handleVisitEndResponse({ msg, waId, phone, body, session }) {
  if (!isAffirmative(body)) {
    // 🩹 [إصلاح] رسالة توضيحية مرة وحدة بس (نفس مبدأ stall_reminder) - قبل
    // هيك كانت تنبعت من جديد على *كل* رسالة ما تحتوي "نعم" يبعتها العميل
    // بهاي الأثناء، يعني تكرار فعلي مستقل عن مؤقت التذكير المجدول.
    if (session.invalidReplyNoticeSentAt) return;

    const est = await Establishment.findById(session.establishmentId);
    await reply(
      msg,
      `نتمنى لكم في ${est?.name || ""}\n` +
        `مزيداً من الأوقات الجملية\n\n` +
        `لا تنسى كرماً فور انتهاء الزيارة\n` +
        `إبلاغنا حتى تعرف إجمالي عدد\n` +
        `النقاط لهذه الزيارة 🙂‍↔️\n\n` +
        `فقط أكتب نعم فور الإنتهاء من\n` +
        `الزيارة ✨\n` +
        `مجتمع ${est?.name || ""} ™️`
    );
    session.invalidReplyNoticeSentAt = new Date();
    await session.save();
    return;
  }
  await followUpService.cancelPendingStallReminder(waId);
  // 🩹 [جديد] أكد صراحة إنه خلص - منلغي الإغلاق التلقائي المجدول (شوف
  // scheduleVisitAutoClose) عشان ما يوصله نفس ملخص النقاط مرتين
  await followUpService.cancelPendingVisitAutoClose(waId);

  const customer = await findCustomerByWaIdOrPhone(waId, phone);

  // 🩹 [إصلاح] نفس منطق ملخص الزيارة صار بدالة مشتركة (finalizeVisit
  // بـ followUp.service.js) - نفس الدالة يلي بتستخدمها processDueFollowUps
  // لحالة الإغلاق التلقائي، عشان النص يضل متطابق تماماً بالحالتين
  await followUpService.finalizeVisit({
    customerId: customer?._id,
    establishmentId: session.establishmentId,
    waId,
  });

  session.state = "idle";
  session.establishmentId = null;
  session.lastMessageAt = new Date();
  await session.save();
}

async function tryAiReply({ waId, phone, userMessage }) {
  if (!aiService.isEnabled()) return null;

  try {
    const customer = await findCustomerByWaIdOrPhone(waId, phone);
    let profiles = [];
    if (customer) {
      profiles = await CustomerProfile.find({ customerId: customer._id }).populate("establishmentId", "name");
    }
    return await aiService.generateReply({ userMessage, customer, profiles });
  } catch (err) {
    console.error("WhatsApp bot: خطأ أثناء توليد رد AI:", err.message);
    return null;
  }
}

// ============ إدارة الاتصالات (شغّالة لأكتر من رقم بنفس الوقت) ============

// بترسل رسالة استباقية (مش رد على رسالة وارد) - مستخدمة من followUp.service.js.
// establishmentId بيحدد أي اتصال نستخدم لو الوضع "لكل منشأة رقمها".
async function sendMessage(waId, text, establishmentId) {
  // لو العميل متصل حالياً بشات الويب، منبعتله مباشرة من هون - قبل ما ندوّر
  // على اتصال واتساب أصلاً (نفس waId ما بيكون إله اتصال Baileys حقيقي)
  const webAdapter = webChatSockets.get(waId);
  if (webAdapter) {
    await webAdapter.sendPresenceUpdate("composing").catch(() => {});
    await new Promise((r) => setTimeout(r, Math.min(2000, 300 + text.length * 12)));
    await webAdapter.sendPresenceUpdate("paused").catch(() => {});
    const sendResult = await webAdapter.sendMessage(waId, { text });
    // 🆕 [تذكير شات الويب] معرّف الرسالة المحفوظة - بيستخدمه
    // followUp.service.js لاحقاً عشان يقدر يحط علامة "؟!" على هاي الرسالة
    // بالذات لو العميل ما رد عليها (شوف scheduleStallReminder)
    return sendResult?.id || null;
  }

  // عميل شات ويب (مش واتساب حقيقي) بس مش متصل حالياً (تاب مسكّر) - منبعتله
  // إشعار Push بدل ما نحاول اتصال Baileys يلي أصلاً ما بيخصه إطلاقاً
  if (waId.endsWith("@webchat")) {
    // 🩹 [إصلاح] لازم نخزّن الرسالة بتاريخ المحادثة *دايماً*، حتى لو رح
    // نبعتها Push بس - وإلا الرسالة بتوصل كإشعار وبس (زي "جاوب على اسم
    // الأكلة")، بس تضيع نهائياً من المحادثة نفسها (ما بيشوفها العميل لو
    // رجع فتح الشات، لا هلق ولا من جهاز/جلسة تانية). قبل هالإصلاح كان
    // الحفظ صايرة بس بفرع "متصل حالياً" فوق (webAdapter.sendMessage)، مش
    // هون - وهاد بالظبط سبب اختفاء رسائل التخمين بالذكاء الاصطناعي ورسائل
    // طلب التقييم/التذكيرات لما توصل والتاب مسكّر (الحالة الشائعة، لأنها
    // بتنبعت بعد تأخير أصلاً).
    const webChatService = require("./webChat.service");
    let savedDoc = null;
    try {
      savedDoc = await webChatService.persistBotMessage({ waId, establishmentId, text });
    } catch (err) {
      console.error("whatsapp.service: تعذّر حفظ رسالة البوت بتاريخ شات الويب:", err.message);
    }

    const pushService = require("./push.service");
    // العنوان قابل للتخصيص من صاحب المنشأة بالداشبورد (صفحة الفروع →
    // "عنوان إشعار الرسالة الجديدة") - بدل ما يكون نص ثابت واحد لكل
    // المنشآت. لو ما حدد شي، منستخدم النص الافتراضي
    let title = "عندك رسالة جديدة 🔔";
    try {
      const { Establishment } = require("../models");
      const establishment = await Establishment.findById(establishmentId).select("notificationSettings").lean();
      if (establishment?.notificationSettings?.newMessageTitle) {
        title = establishment.notificationSettings.newMessageTitle;
      }
    } catch (err) {
      console.error("whatsapp.service: تعذّر جلب عنوان الإشعار المخصّص:", err.message);
    }

    // 🩹 [إصلاح] "الإرسال" هلق لازم يعتبر ناجح طالما الرسالة انحفظت
    // بالتاريخ (السطر فوق) - بغض النظر عن نجاح/فشل Push (ممكن يفشل لأسباب
    // مالها علاقة بوصول الرسالة الأساسي: اشتراك منتهي، مفاتيح VAPID غير
    // مضبوطة...). قبل هالإصلاح، فشل/غياب اشتراك الـPush كان يرمي Exception
    // حتى لو الرسالة أصلاً محفوظة (مافي مشكلة) - وهاد كان يسبب console error
    // مضلّل ("مش متصل...") - وهاد كان بالذات مؤثر بحالات إرسال رسائل
    // تلقائية متأخرة (تذكيرات، طلب تقييم...) لو انرمى قبل ما توصل لسطر
    // sendMessageFn هناك - رغم إنه الرسالة نفسها كانت محفوظة فعلياً.
    await pushService.sendPush(waId, {
      title,
      body: text.length > 90 ? `${text.slice(0, 90)}...` : text,
    }).catch((err) => {
      console.error("whatsapp.service: تعذّر إرسال إشعار Push (الرسالة محفوظة بالتاريخ رغم هيك):", err.message);
    });
    return savedDoc?._id ? String(savedDoc._id) : null;
  }

  const key = connKey(establishmentId);
  const entry = connections.get(key);
  if (!entry || entry.status !== "connected") {
    throw new Error("WhatsApp bot: مش متصل حالياً، ما فيني ابعت رسالة");
  }
  await enqueueSend(entry.sock, waId, text);
}

// بيبني اتصال Baileys جديد (مشترك أو خاص بمنشأة) - نفس المنطق بغض النظر عن
// النوع، غير بس بمجلد الجلسة والمنشأة الافتراضية المرتبطة فيه
async function createConnection({ key, authDir, establishmentId }) {
  if (connections.has(key)) return; // شغّال أو بيتصل أصلاً

  const entry = { sock: null, status: "disconnected", qr: null, establishmentId, authDir, reconnecting: false };
  connections.set(key, entry);

  try {
    fs.mkdirSync(authDir, { recursive: true });
    const { state, saveCreds } = await useMultiFileAuthState(authDir);

    let version;
    try {
      const versionInfo = await fetchLatestBaileysVersion();
      version = versionInfo.version;
    } catch (err) {
      console.error(`WhatsApp bot [${key}]: تعذّر جلب آخر نسخة واتساب ويب:`, err.message);
    }

    const sock = makeWASocket({
      auth: state,
      logger,
      browser: ["Lotality", "Chrome", "1.0.0"],
      ...(version ? { version } : {}),
    });
    entry.sock = sock;

    sock.ev.on("creds.update", saveCreds);

    sock.ev.on("connection.update", async (update) => {
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        entry.status = "qr";
        entry.qr = await QRCode.toDataURL(qr);
        console.log(`WhatsApp bot [${key}]: في QR جديد لازم يتمسح.`);
      }

      if (connection === "open") {
        entry.status = "connected";
        entry.qr = null;
        entry.reconnecting = false;
        console.log(`WhatsApp bot [${key}]: متصل وجاهز ✅`);
        followUpService.startFollowUpScheduler();

        // لو اتصال خاص بمنشأة، منسجل رقمه الفعلي ونفعّله بقاعدة البيانات
        if (establishmentId) {
          const phone = phoneFromJid(sock.user?.id) || sock.user?.id?.split(":")[0] || null;
          await Establishment.findByIdAndUpdate(establishmentId, {
            "ownWhatsApp.enabled": true,
            "ownWhatsApp.phoneNumber": phone,
          }).catch((err) => console.error("WhatsApp bot: فشل تحديث رقم المنشأة:", err.message));
        }
      }

      if (connection === "close") {
        entry.status = "disconnected";
        entry.qr = null;

        const statusCode = lastDisconnect?.error?.output?.statusCode;
        const loggedOut = statusCode === DisconnectReason.loggedOut;

        if (loggedOut) {
          console.log(`WhatsApp bot [${key}]: تسجيل الخروج من الجهاز نفسه - لازم مسح QR جديد.`);
          fs.rmSync(authDir, { recursive: true, force: true });
          connections.delete(key);
          if (establishmentId) {
            await Establishment.findByIdAndUpdate(establishmentId, {
              "ownWhatsApp.enabled": false,
              "ownWhatsApp.phoneNumber": null,
            }).catch(() => {});
          }
        } else if (!entry.reconnecting) {
          entry.reconnecting = true;
          console.log(
            `WhatsApp bot [${key}]: انقطع الاتصال، عم نحاول نرجع نتصل... (السبب:`,
            lastDisconnect?.error?.message || statusCode || "غير معروف",
            ")"
          );
          connections.delete(key); // نمسحه عشان createConnection تقدر تعيد الإنشاء
          setTimeout(() => {
            createConnection({ key, authDir, establishmentId }).catch((err) =>
              console.error(`WhatsApp bot [${key}]: فشلت إعادة الاتصال:`, err.message)
            );
          }, 5000);
        }
      }
    });

    sock.ev.on("messages.upsert", ({ messages, type }) => {
      console.log(`📩 WhatsApp bot [${key}]: وصل حدث messages.upsert (type=${type}, عدد الرسائل=${messages.length})`);
      if (type !== "notify") return;
      for (const msg of messages) {
        console.log(
          `📩 WhatsApp bot [${key}]: رسالة من ${resolveJid(msg) || "؟"} - fromMe=${msg.key.fromMe} - نوع المحتوى=${Object.keys(msg.message || {}).join(",") || "بدون محتوى"}`
        );
        msg._sock = sock;
        msg._defaultEstablishmentId = establishmentId;
        handleIncomingMessage(msg).catch((err) => console.error(`WhatsApp bot [${key}] message error:`, err));
      }
    });
  } catch (err) {
    console.error(`WhatsApp bot [${key}]: فشل التشغيل:`, err);
    entry.status = "disconnected";
  }
}

// ============ إدارة الوضع (مشترك ↔ لكل منشأة رقمها) ============

async function loadMode() {
  const settings = await PlatformSettings.getSingleton();
  currentMode = settings.whatsappMode;
  return currentMode;
}

function getMode() {
  return currentMode;
}

async function connectShared() {
  followUpService.configure({ sendMessage });
  await createConnection({ key: "shared", authDir: SHARED_AUTH_DIR, establishmentId: null });
}

async function connectEstablishment(establishmentId) {
  followUpService.configure({ sendMessage });
  const key = String(establishmentId);
  const authDir = path.join(BASE_AUTH_DIR, `est_${key}`);
  await createConnection({ key, authDir, establishmentId: key });
}

async function disconnectEstablishment(establishmentId) {
  const key = String(establishmentId);
  const entry = connections.get(key);
  if (entry?.sock) {
    try {
      await entry.sock.logout();
    } catch (err) {
      console.error(`WhatsApp bot [${key}]: خطأ أثناء تسجيل الخروج:`, err.message);
    }
  }
  connections.delete(key);
  await Establishment.findByIdAndUpdate(establishmentId, {
    "ownWhatsApp.enabled": false,
    "ownWhatsApp.phoneNumber": null,
  }).catch(() => {});
}

// بيبدّل وضع المنصة كاملة بين "مشترك" و"لكل منشأة رقمها" - سوبر أدمن بس
async function switchMode(mode) {
  if (!["shared", "per_establishment"].includes(mode)) {
    throw new Error("وضع غير صحيح");
  }

  const settings = await PlatformSettings.getSingleton();
  if (settings.whatsappMode === mode) return settings;

  if (mode === "shared") {
    // منقفل اتصالات كل المنشآت (بدون logout - منحافظ على جلساتهم لو رجعنا
    // نفعّلهم بالمستقبل) ومنشغّل الاتصال المشترك
    for (const [key, entry] of connections) {
      if (key !== "shared") {
        try {
          entry.sock?.end?.(undefined);
        } catch {}
        connections.delete(key);
      }
    }
    currentMode = "shared";
    await connectShared();
  } else {
    // منقفل الاتصال المشترك ومنشغّل كل منشأة كانت مفعّلة قبل هيك
    const sharedEntry = connections.get("shared");
    if (sharedEntry) {
      try {
        sharedEntry.sock?.end?.(undefined);
      } catch {}
      connections.delete("shared");
    }
    currentMode = "per_establishment";
    const ests = await Establishment.find({ "ownWhatsApp.enabled": true });
    for (const est of ests) {
      await connectEstablishment(est._id.toString());
    }
  }

  settings.whatsappMode = mode;
  await settings.save();
  return settings;
}

// حالة اتصال واحد - establishmentId اختياري (بيستخدم بس بوضع per_establishment)
function getStatus(establishmentId) {
  const key = connKey(establishmentId);
  const entry = connections.get(key);
  return {
    status: entry?.status || "disconnected",
    qr: entry?.qr || null,
    enabled: isEnabled(),
    mode: currentMode,
  };
}

// قائمة كل المنشآت مع حالة اتصالها الخاص (لصفحة إدارة سوبر أدمن)
async function getAllEstablishmentConnections() {
  const establishments = await Establishment.find().select("name slug ownWhatsApp");
  return establishments.map((est) => {
    const key = est._id.toString();
    const entry = connections.get(key);
    return {
      establishmentId: key,
      name: est.name,
      slug: est.slug,
      enabled: est.ownWhatsApp?.enabled || false,
      phoneNumber: est.ownWhatsApp?.phoneNumber || null,
      status: entry?.status || (est.ownWhatsApp?.enabled ? "disconnected" : "not_connected"),
      qr: entry?.qr || null,
    };
  });
}

async function initWhatsApp() {
  if (!isEnabled()) {
    console.log("WhatsApp bot: WHATSAPP_BOT_ENABLED != true، ما رح يشتغل.");
    return;
  }

  await loadMode();

  if (currentMode === "shared") {
    await connectShared();
  } else {
    followUpService.configure({ sendMessage });
    const ests = await Establishment.find({ "ownWhatsApp.enabled": true });
    for (const est of ests) {
      await connectEstablishment(est._id.toString());
    }
  }
}

// تسجيل خروج الاتصال المشترك تحديداً (توافق رجعي مع الزر القديم بالداشبورد)
async function logout() {
  const entry = connections.get("shared");
  if (!entry?.sock) return;
  try {
    await entry.sock.logout();
  } catch (err) {
    console.error("WhatsApp bot: خطأ أثناء تسجيل الخروج:", err.message);
  }
  connections.delete("shared");
  followUpService.stopFollowUpScheduler();
  fs.rmSync(SHARED_AUTH_DIR, { recursive: true, force: true });
}

module.exports = {
  initWhatsApp,
  getStatus,
  logout,
  sendMessage,
  getMode,
  switchMode,
  connectEstablishment,
  disconnectEstablishment,
  getAllEstablishmentConnections,
  handleIncomingMessage,
  registerWebChatSocket,
  unregisterWebChatSocket,
  formatPoints,
  finalizeRating,
};