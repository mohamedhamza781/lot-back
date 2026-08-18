// خدمة "شات الويب" - قناة بديلة كاملة عن واتساب (Baileys)، بتعطي نفس تجربة
// المحادثة بالضبط (نفس النصوص، نفس منطق الحالات awaiting_*، نفس النقاط)
// بدون أي اعتماد على واتساب إطلاقاً - يعني بدون خطر حظر نهائياً.
//
// الفكرة الأساسية: مش منعيد كتابة منطق الرحلة من الصفر. منبني "رسالة
// وهمية" (fake msg) بنفس الشكل يلي whatsapp.service.js متوقعه من Baileys
// (msg.message, msg.key.remoteJid, msg._sock...)، ومنمررها لنفس دالة
// handleIncomingMessage الموجودة أصلاً - فكل الحالات، النصوص، الجدولة،
// النقاط... كل شي بيشتغل زي ما هو بالظبط، من غير أي تكرار كود.
//
// كل عميل شات ويب بياخد waId مصطنع بصيغة "web_<uuid>@webchat" (مش رقم
// هاتف حقيقي) - وهاد فعلياً بيفعّل تلقائياً نفس مسار "تأكيد رقم الواتساب"
// الموجود أصلاً بالكود (لأنه phoneFromJid ما بيعرف يحل رقم من @webchat)،
// فالعميل بينسأل يكتب رقمه بنفسه - بالظبط الشي يلي بدنا ياه لشات ويب
// أصلاً (ما عندنا رقم حقيقي مرتبط بالجلسة زي واتساب).

const crypto = require("crypto");
const { Server } = require("socket.io");
const { Establishment, WebChatMessage, Customer, BotVisit, CustomerProfile, WhatsAppSession } = require("../models");
const whatsappService = require("./whatsapp.service");
const { getAllowedOrigins } = require("../utils/clientOrigin");
const pushService = require("./push.service");

// أقصى عدد رسائل قديمة منرجعها عند الانضمام (كافي لسياق محادثة كامل بدون
// ما نحمّل الصفحة ببيانات زايدة لو محادثة قديمة طويلة كتير)
const HISTORY_LIMIT = 200;

// 🩹 [إصلاح جذري] نفس نافذة الـ١٢ ساعة يلي whatsapp.service.js (VISIT_WINDOW_MS)
// وWebChat.jsx (QR_REMINDER_WINDOW_MS) بيعتمدوا عليها - هلق منحسب هون
// مباشرة "لازم تظهر أيقونة امسح QR ولا لأ" على السيرفر نفسه (مصدر الحقيقة
// الوحيد)، ومنبعتها كـboolean جاهز (showQrRescanIcon) بدل ما نسيب الفرونت
// إند يحسبها بنفسه اعتماداً على localStorage/ساعة الجهاز المحلية - يلي
// ممكن تضيع أو تتأخر بالمزامنة (كاش، جهاز/متصفح تاني، PWA بالخلفية...).
// هيك ضمنّا إنه أي جهاز عدّت عليه فعلياً ١٢ ساعة، أول ما يتصل (أو يعيد
// الاتصال - شوف visibilitychange بـWebChat.jsx) بيوصله القرار جاهز
// وصحيح ١٠٠% من السيرفر مباشرة، بغض النظر عن أي حالة محلية عنده.
const QR_REMINDER_WINDOW_MS = 12 * 60 * 60 * 1000;

// رسالة "التفعيل الصامت" (زي مسح QR متكرر) - مش رسالة حقيقية من العميل،
// فما بنخزّنها بالتاريخ عشان ما تظهر كفقاعة فاضية بالمحادثة بعد الريفرش
const SILENT_TRIGGER_TEXT = "•";

async function saveMessage({ waId, establishmentId, from, text, clientMsgId, imageUrl, hidden }) {
  // [Change 5] نسمح بحفظ رسائل الصور (imageUrl موجود حتى لو text فاضي)
  if ((!text || text === SILENT_TRIGGER_TEXT) && !imageUrl) return null;
  if (text === SILENT_TRIGGER_TEXT) return null;
  try {
    // 🆕 [تذكير شات الويب] رجّعنا الدوكيومنت المحفوظ (بدل ما نرجع شي) عشان
    // نقدر نربط تذكير "لسا ما جاوبت" لاحقاً بمعرّف هاي الرسالة بالذات
    // (شوف buildAdapter.sendMessage تحت وscheduleStallReminder)
    return await WebChatMessage.create({
      waId,
      establishmentId: establishmentId || null,
      from,
      text: text || "",
      clientMsgId: clientMsgId || null,
      imageUrl: imageUrl || null,
      hidden: Boolean(hidden),
    });
  } catch (err) {
    // E11000 = clientMsgId مكرر (نفس الرسالة انبعتت مرتين، نادر بس ممكن
    // بحالة سباق - شوف الشرح جنب دالة client_message تحت) - مش خطأ حقيقي،
    // مجرد حماية إضافية عالمستوى قاعدة البيانات، ما في داعي نصرخ فيها
    if (err.code !== 11000) {
      console.error("webChat.service: تعذّر حفظ رسالة بالتاريخ:", err.message);
    }
    return null;
  }
}

let io = null;

// waId -> { socket, establishmentId }
const activeChats = new Map();

const WEBCHAT_JID_SUFFIX = "@webchat";

// 🩹 [Scalability - Chat performance / spam protection] حد أقصى بسيط على
// حجم الرسالة (حرف) وعدد الرسائل بالثانية لكل socket - قبل هيك ما كان في
// أي حد، فمستخدم واحد (أو بوت هجوم) قادر يبعت آلاف الرسائل/ثانية وكل وحدة
// فيهم بتعمل query على WebChatMessage (clientMsgId check) + write + استدعاء
// كامل handleIncomingMessage - أول شي بيسبب Database Overload تحت حمل.
const MAX_MESSAGE_LENGTH = 2000;
const MESSAGE_RATE_WINDOW_MS = 10000; // نافذة 10 ثواني
const MESSAGE_RATE_MAX = 15; // بحد أقصى 15 رسالة كل 10 ثواني لكل عميل (~1.5/ثانية) - كافي لأي محادثة بشرية حقيقية

function isRateLimited(socket) {
  const now = Date.now();
  const timestamps = (socket.data._msgTimestamps || []).filter((t) => now - t < MESSAGE_RATE_WINDOW_MS);
  timestamps.push(now);
  socket.data._msgTimestamps = timestamps;
  return timestamps.length > MESSAGE_RATE_MAX;
}

function isValidWebChatId(id) {
  return typeof id === "string" && /^web_[a-f0-9-]{20,}@webchat$/.test(id);
}

function buildAdapter(waId, establishmentId) {
  // نفس الشكل يلي reply()/sendMessage() بـ whatsapp.service.js بتتوقعه من
  // "sock" (sendMessage + sendPresenceUpdate) - بس هون بيبعت عبر socket.io
  // بدل Baileys
  return {
    // 🩹 [إصلاح] { skipHistory } - شوف تعليق reply() بـwhatsapp.service.js.
    // لما تكون true، منتخطى الحفظ بقاعدة البيانات بالكامل ومنكتفي بالبث
    // اللايف عبر الـsocket (لو العميل متصل حالياً) - مخصصة لرسائل هاندشيك
    // التسجيل الآلية (الترحيب/الشكر/طلب الرقم) يلي أصلاً مش المفروض تظهر
    // بالمحادثة إطلاقاً، لا هلق ولا بعد ريفرش.
    sendMessage: async (jid, { text, skipHistory }) => {
      const entry = activeChats.get(waId);
      let savedDoc = null;
      if (!skipHistory) {
        savedDoc = await saveMessage({ waId, establishmentId: establishmentId || entry?.establishmentId, from: "bot", text });
      }
      if (entry) {
        entry.socket.emit("bot_message", { text, at: new Date().toISOString() });
      } else if (!skipHistory) {
        // 🆕 [Push لرسائل البوت] العميل مسكّر التاب حالياً - نفس منطق
        // sendAdminMessage تماماً: منجرّب نوصله إشعار Push بدل ما تضيع
        // رسالة البوت بصمت (كان قبل هالإصلاح ما في أي إشعار إطلاقاً لردود
        // البوت أثناء المحادثة الحية - awaiting_name، awaiting_photo...).
        // skipHistory=true (هاندشيك التسجيل الآلي) مستثناة عمداً هون زي
        // ما هي فوق بالحفظ - رسائل خلفية مش مفروض العميل يشوفها أصلاً.
        try {
          const estId = establishmentId || entry?.establishmentId;
          let title = "عندك رسالة جديدة 🔔";
          if (estId) {
            const establishment = await Establishment.findById(estId).select("notificationSettings").lean();
            if (establishment?.notificationSettings?.newMessageTitle) {
              title = establishment.notificationSettings.newMessageTitle;
            }
          }
          await pushService.sendPush(waId, { title, body: text.length > 90 ? `${text.slice(0, 90)}...` : text }).catch(() => {});
        } catch (err) {
          console.error("webChat.service: تعذّر إرسال إشعار Push لرسالة بوت:", err.message);
        }
      }
      // 🆕 [تذكير شات الويب] منرجع معرّف الرسالة المحفوظة (لو انحفظت فعلاً)
      // عشان whatsapp.service.js/scheduleStallReminder يقدر يربطها لاحقاً
      return { id: savedDoc?._id ? String(savedDoc._id) : null };
    },
    sendPresenceUpdate: async (status) => {
      const entry = activeChats.get(waId);
      if (!entry) return;
      entry.socket.emit("bot_typing", { typing: status === "composing" });
    },
  };
}

// بتتنادى من الداشبورد (صفحة العملاء أو صفحة المحادثات) لما صاحب المنشأة
// يبعت رسالة يدوية لعميل شات الويب مباشرة - مختلفة كلياً عن رحلة البوت
// الأوتوماتيكية (handleIncomingMessage)، هاي مجرد رسالة "من صاحب المنشأة"
// بتترسل زي ما هي بدون أي منطق حالات. بتنحفظ بالتاريخ دايماً (عشان تبين
// لما العميل يفتح/يريفرش شاته)، وبتتوصل لايف لو العميل متصل هلق بالـ
// socket، وإلا بتترسل كإشعار Push (لو مشترك فيه ومفعّل VAPID بالباك إند)
//
// 🆕 imageUrl اختياري - بتسمح لصاحب المنشأة يرفق صورة مع رسالته (أو يبعت
// صورة لحالها بدون نص) - نفس فكرة رسائل صور الوجبات يلي العميل بيبعتها،
// بس بالاتجاه المعاكس. لازم نص أو صورة على الأقل (مش الاثنين فاضيين).
async function sendAdminMessage({ waId, establishmentId, text, imageUrl, establishmentName }) {
  if (!isValidWebChatId(waId)) throw new Error("هاد العميل مش عنده حساب شات ويب - ما فينا نوصله رسالة من هون");

  const trimmed = (text || "").trim();
  if (!trimmed && !imageUrl) throw new Error("لازم نص أو صورة على الأقل");

  await saveMessage({ waId, establishmentId, from: "bot", text: trimmed, imageUrl: imageUrl || null });

  const entry = activeChats.get(waId);
  if (entry) {
    entry.socket.emit("bot_message", { text: trimmed, imageUrl: imageUrl || null, at: new Date().toISOString() });
  } else {
    // العميل مسكّر التاب حالياً - منجرّب نوصله إشعار Push بدل ما تضيع
    // الرسالة بصمت (ensureConfigured بترجع false بهدوء لو ما في مفاتيح
    // VAPID، وsendPush بترجع false لو ما عنده اشتراك أصلاً - مافي مشكلة)
    const pushBody = trimmed || "📷 صورة جديدة";
    await pushService.sendPush(waId, { title: establishmentName || "رسالة جديدة", body: pushBody }).catch(() => {});
  }
}

// 🩹 [Scalability - Horizontal scaling] activeChats/webChatSockets فوق هوي
// In-Memory Map جوا الـprocess الواحد - لو شغّلنا أكتر من instance واحد
// (المطلوب أصلاً بالقسم 12/13 عشان نوصل لـ2000-5000 مستخدم)، socket.io
// بشكل افتراضي بيستخدم In-Memory Adapter، فـbroadcast/emit من instance
// لعميل متصل بـinstance تانية ببساطة ما بتوصله إطلاقاً - يعني رسائل
// الأدمن (sendAdminMessage) ورسائل البوت ممكن تضيع بصمت حسب أي instance
// وقع عليها العميل. الحل القياسي: Redis Adapter - كل الـinstances
// بتشترك بنفس قناة الـpub/sub، فالـbroadcast بيوصل صح بغض النظر عن أي
// instance متصل فيها العميل فعلياً. مفعّل فقط لو REDIS_URL موجودة (نفس
// فلسفة باقي الميزات الاختيارية بالمشروع - cache.service.js) - بدون
// Redis، الشات بيشتغل عادي بس على instance واحدة بس (زي ما هو حالياً).
async function attachRedisAdapter(io) {
  if (!process.env.REDIS_URL) return;
  try {
    const { Redis } = require("ioredis");
    const { createAdapter } = require("@socket.io/redis-adapter");
    const pubClient = new Redis(process.env.REDIS_URL);
    const subClient = pubClient.duplicate();
    pubClient.on("error", (err) => console.error("webChat.service: Redis pub client error:", err.message));
    subClient.on("error", (err) => console.error("webChat.service: Redis sub client error:", err.message));
    io.adapter(createAdapter(pubClient, subClient));
    console.log("webChat.service: Socket.io Redis Adapter مفعّل (جاهز لـHorizontal Scaling).");
  } catch (err) {
    // فشل الاتصال بـRedis ما لازم يمنع تشغيل الشات - بيرجع لوضع instance
    // واحدة عادي، بس بدون دعم Horizontal Scaling لحد ما تنحل مشكلة Redis
    console.error("webChat.service: تعذّر تفعيل Redis Adapter، الشات هيشتغل بوضع instance واحدة:", err.message);
  }
}

function initWebChat(server) {
  io = new Server(server, {
    path: "/socket.io",
    // 🩹 [إصلاح] كنا منمرر process.env.CLIENT_ORIGIN كنص خام مباشرة هون -
    // شغّال طالما فيه دومين واحد بس بالمتغيّر، بس بمجرد ما صار فيه أكتر من
    // دومين مفصولين بفاصلة (مثلاً "https://kajops.com,https://www.kajops.com"
    // لدعم www وبدونها)، socket.io/cors كانت بتاخده كـ"نص حرفي واحد" مش
    // كقائمة، فبيصير هيدر Access-Control-Allow-Origin قيمته النص كامل
    // بالفاصلة - قيمة غير صالحة، فالمتصفح بيرفض الاتصال بغض النظر عن أي
    // دومين المستخدم فاتح منه (يعني الشات اللحظي كان ممكن ينكسر كلياً على
    // الاثنين). getAllowedOrigins() بترجع مصفوفة حقيقية (["https://kajops.com",
    // "https://www.kajops.com"]) يلي socket.io بيتعامل معها صح كقائمة.
    cors: { origin: getAllowedOrigins(), credentials: true },
    // 🩹 [Scalability] حد أقصى لحجم أي رسالة socket.io وحدة (بايت) - بدون
    // هاد، عميل واحد (أو هجوم) قادر يبعت payload ضخم (ميجابايتات) بكل
    // رسالة ويستهلك RAM/Bandwidth عالسيرفر بسرعة تحت حمل عالي
    maxHttpBufferSize: 100 * 1024, // 100KB كافي جداً لرسائل نصية + بيانات join
    // connectionStateRecovery: بيسمح لـsocket.io يسترجع الحالة (missed
    // events) تلقائياً عند reconnect سريع (خصوصاً على الموبايل - تبديل
    // شبكة، قفل شاشة قصير...) بدل ما يعيد "join" كامل من الصفر في كل مرة -
    // بيقلل الضغط على Database (Establishment.findOne + WebChatMessage
    // history query) وقت Reconnect Storm
    connectionStateRecovery: {
      maxDisconnectionDuration: 2 * 60 * 1000,
      skipMiddlewares: true,
    },
  });

  attachRedisAdapter(io);

  io.on("connection", (socket) => {
    socket.on("join", async ({ slug, chatId, viaQr, referralCode, geo, qrScannedMsAgo } = {}) => {
      try {
        const establishment = await Establishment.findOne({ slug, isActive: true });
        if (!establishment) {
          socket.emit("join_error", { message: "المنشأة غير موجودة" });
          return;
        }

        // لو العميل راجع بنفس الجهاز/المتصفح (chatId محفوظ عنده محلياً من
        // زيارة سابقة)، منستخدم نفس الـwaId عشان يكمّل نفس محادثته ونفس
        // رصيد نقاطه - بالظبط متل ما لو رجع يبعت رسالة واتساب من نفس رقمه
        const isReturningChatId = isValidWebChatId(chatId);
        const waId = isReturningChatId ? chatId : `web_${crypto.randomUUID()}${WEBCHAT_JID_SUFFIX}`;

        socket.data.waId = waId;
        socket.data.establishmentId = establishment._id.toString();
        // هل هاد الاتصال جاي فعلياً من مسح QR (رابط فيه ?src=qr، شوف
        // getQrCode بـwebChat.controller.js)، ولا مجرد فتح عادي (تطبيق
        // مثبّت PWA، تاب قديم رجع اتفعّل، رابط محفوظ بالمفضلة...)؟ هاي
        // العلامة بتنمرّر مع كل رسالة جاية من هاد الاتصال (شوف fakeMsg
        // تحت)، وبيعتمد عليها whatsapp.service.js عشان يقرر يحسب "زيارة
        // جديدة" فعلاً ولا لأ - شوف isValidQrVisit هناك
        socket.data.viaQr = Boolean(viaQr);
        // فرق زمني (ملي ثانية) من لحظة تحميل الصفحة بالفرونت إند لحد لحظة
        // "join" هاي (pageLoadAtRef بـWebChat.jsx) - أقرب تقريب متوفر عنّا
        // للحظة "قراءة QR" الفعلية. 🩹 مقصود إنه فرق زمني مش توقيت مطلق -
        // عشان ما نعتمد على ساعة جهاز العميل (ممكن تكون مش مضبوطة صح)،
        // وبيتحسب الوقت المطلق النهائي حصراً من ساعة السيرفر ناقص هاد
        // الفرق - شوف resolveQrScannedAt بـwhatsapp.service.js
        socket.data.qrScannedMsAgo = typeof qrScannedMsAgo === "number" && Number.isFinite(qrScannedMsAgo) ? qrScannedMsAgo : null;
        // موقع جغرافي (اختياري، من navigator.geolocation بالمتصفح لو
        // العميل وافق على الصلاحية) - حماية إضافية ضد نسخ رابط الـQR
        // الثابت واستخدامه من غير مكان الفرع (شوف isValidQrVisit
        // بـwhatsapp.service.js). ممكن يتحدّث لاحقاً لو geo وصل متأخر
        // (شوف client_message تحت)
        socket.data.geo = geo && typeof geo.lat === "number" && typeof geo.lng === "number" ? geo : null;
        // كود إحالة اختياري (؟ref=CODE بالرابط - شوف buildWebChatLink
        // بـreferral.controller.js) - منمرره مع كل رسالة جاية من هاد
        // الاتصال (fakeMsg._referralCode تحت) عشان whatsapp.service.js
        // يقدر يربط العميل الجديد بمين أحاله (شوف referralCodeStr هناك)
        socket.data.referralCode = typeof referralCode === "string" && referralCode.trim() ? referralCode.trim().toUpperCase() : null;

        activeChats.set(waId, { socket, establishmentId: socket.data.establishmentId });
        whatsappService.registerWebChatSocket(waId, buildAdapter(waId, socket.data.establishmentId));

        // تاريخ المحادثة السابق (لو عميل راجع بنفس الـwaId) - عشان الواجهة
        // تعرض نفس الرسائل القديمة فوراً بدل ما تبلش فاضية بعد كل ريفرش
        // 🩹 [إصلاح] hidden: { $ne: true } - بنستبعد رسائل هاندشيك التسجيل
        // الآلية (اسم العميل مكرر + رقمه) يلي بتنحفظ بس لأسباب تقنية (فحص
        // التكرار)، مش المفروض تظهر كفقاعات بالمحادثة إطلاقاً
        const history = await WebChatMessage.find({ waId, hidden: { $ne: true } })
          .sort({ at: 1 })
          .limit(HISTORY_LIMIT)
          .lean();

        // لو هاد الـwaId جاي من جلسة محفوظة سابقاً (مش تسجيل جديد لسا
        // شغّال)، بس حساب العميل نفسه مش موجود ولا بقاعدة البيانات (مثلاً
        // صاحب المنشأة حذفه من صفحة "العملاء" بالداشبورد) - لازم نعلّم
        // الفرونت إند إنه يصفّر حالته المحلية بالكامل ويعامله كزائر جديد
        // كلياً (شوف customerExists بـWebChat.jsx)، بدل ما يضل عالق بحالة
        // "مسجّل" وهمية ما إلها حساب فعلي وراها
        const customerExists = isReturningChatId ? Boolean(await Customer.exists({ waId })) : true;

        // هل زيارة العميل الحالية خلصت فعلياً (وصل لملخص نهاية الزيارة)؟
        // لو آخر BotVisit إله حالته "completed" (أو ما في أي زيارة أصلاً)،
        // معناها ما في داعي يبعت رسائل جديدة للبوت هلق - خلص حكيه معه
        // لهاي الزيارة، ولازم يمسح QR من جديد (بعد ١٢ ساعة) عشان يبلّش
        // زيارة جديدة يقدر يتفاعل فيها من جديد. هاد بس بيقفل "الإرسال" من
        // طرف العميل - رسائل صاحب المنشأة اليدوية (sendAdminMessage) لسا
        // بتوصله عادي بغض النظر عن هاد القفل.
        const latestVisit = await BotVisit.findOne({ waId }).sort({ createdAt: -1 }).select("status createdAt");
        const chatLocked = !latestVisit || latestVisit.status === "completed";

        // 🩹 [إصلاح] وقت آخر زيارة فعلية (من CustomerProfile، نفس الحقل يلي
        // whatsapp.service.js/handleReturnVisit بيعتمد عليه لحساب نافذة الـ١٢
        // ساعة) - هاد هو مرجع الوقت "الحقيقي" (سيرفر)، عكس lastQrScanKey
        // بالفرونت إند يلي بس localStorage محلي وممكن يضيع (كاش انمسح،
        // جهاز/متصفح تاني، اختصار PWA انثبّت من جديد...) رغم إنه الزيارة
        // خلصت فعلياً وعدّت أكتر من ١٢ ساعة. من دون هاد الحقل، الفرونت إند
        // ما كان عنده أي طريقة يتحقق فيها من الوقت الحقيقي لو localStorage
        // ضاع - فزر "امسح QR الآن" كان يضل مخفي للأبد بهاي الحالة، حتى لو
        // السيرفر نفسه (chatLocked=true) عارف إنه الزيارة خلصت من زمان.
        const customer = isReturningChatId ? await Customer.findOne({ waId }) : null;
        const profile = customer ? await CustomerProfile.findOne({ customerId: customer._id, establishmentId: establishment._id }).select("lastVisitAt") : null;

        // 🩹 [إصلاح 2] profile.lastVisitAt بينضبط بس جوا handleReturnVisit
        // (زيارة راجعة ناجحة) - عميل زيارته الوحيدة لسا كانت "التسجيل
        // الأول" (completeFirstVisitRegistration) هاد الحقل عنده بيضل
        // null للأبد، فمهما رجع يفتح الشات كان عم نبعت lastVisitAt: null
        // للفرونت إند، وبالتالي زر "امسح QR الآن" كان يضل مخفي للأبد إله
        // (showQrRescanIcon بـWebChat.jsx ما بتظهر الأيقونة من غير مرجع
        // وقت حقيقي). لما profile.lastVisitAt يكون null، منستخدم
        // latestVisit.createdAt (وقت تسجيل آخر زيارة، موجودة أصلاً بنفس
        // الكويري فوق) كبديل - نفس المعنى تماماً بالنسبة لعميل زيارته
        // الوحيدة كانت الأولى.
        const lastVisitAtMs = profile?.lastVisitAt
          ? profile.lastVisitAt.getTime()
          : latestVisit?.createdAt
          ? latestVisit.createdAt.getTime()
          : null;

        // 🩹 [إصلاح جذري] القرار النهائي محسوب هون بالكامل من طرف السيرفر:
        // الزيارة خلصت (chatLocked) + عندنا مرجع وقت حقيقي (lastVisitAtMs)
        // + فعلاً عدّت ١٢ ساعة عليه. الفرونت إند بس بيعرض هاي القيمة زي ما
        // هي (شوف WebChat.jsx) - ما بيعيد حساب أو يعتمد على أي شي محلي.
        const showQrRescanIcon = Boolean(chatLocked && lastVisitAtMs && Date.now() - lastVisitAtMs >= QR_REMINDER_WINDOW_MS);

        // 🆕 [فتح المحادثة يدوياً] لو صاحب المنشأة فعّل adminChatOverride
        // (زر "افتح المحادثة" بصفحة المحادثات بالداشبورد)، منفتح صندوق
        // الكتابة عند العميل حتى لو أصلاً chatLocked=true (زيارته خلصت) -
        // بدون ما نغيّر chatLocked نفسها (لسا بدنا نعرض بانر "امسح QR"
        // الأصلي زي ما هو، بس نفتح الإدخال جنبه). منخزّنها بـsocket.data
        // عشان client_message يعرف يتجاهل منطق البوت التلقائي وقت الفتح
        // اليدوي (شوف الشرح جنب client_message تحت).
        const adminChatOverride = Boolean(customer?.adminChatOverride);
        socket.data.adminChatOverride = adminChatOverride;
        socket.data.chatLocked = chatLocked;

        socket.emit("joined", {
          chatId: waId,
          establishmentName: establishment.name,
          establishmentLogo: establishment.logoUrl,
          menuPrimaryColor: establishment.menuPrimaryColor,
          // [Change 5] نضيف imageUrl للتاريخ عشان صور الوجبات تظهر بعد الريفرش
          history: history.map((m) => ({ id: m._id.toString(), from: m.from, text: m.text, imageUrl: m.imageUrl || null, at: m.at, needsReminder: Boolean(m.needsReminder) })),
          customerExists,
          chatLocked,
          lastVisitAt: lastVisitAtMs,
          showQrRescanIcon,
          adminChatOverride,
        });
      } catch (err) {
        console.error("webChat.service: خطأ أثناء الانضمام:", err.message);
        socket.emit("join_error", { message: "صار خطأ، جرب تاني" });
      }
    });

    socket.on("client_message", async ({ text, silent, hideBubble, geo, viaQr, clientMsgId, visitCheck } = {}, ack) => {
      const waId = socket.data.waId;
      if (!waId || !text || !text.trim()) {
        if (typeof ack === "function") ack({ ok: false });
        return;
      }

      // 🩹 [Scalability - Chat performance / spam protection] قبل أي شي
      // (وقبل أي query على قاعدة البيانات): تحقق من طول الرسالة وسرعة
      // الإرسال. لو تجاوز الحد، منرفض بهدوء (ack ok:false) بدون ما نكمل -
      // هيك ما بيوصل ضغط لقاعدة البيانات ولا لـhandleIncomingMessage أصلاً
      if (text.length > MAX_MESSAGE_LENGTH) {
        if (typeof ack === "function") ack({ ok: false, reason: "message_too_long" });
        return;
      }
      if (isRateLimited(socket)) {
        if (typeof ack === "function") ack({ ok: false, reason: "rate_limited" });
        return;
      }

      // تفادي التكرار (idempotency): هاي الرسالة جايّة من outbox محلي
      // بالفرونت إند (شوف WebChat.jsx) - ممكن تنبعت أكتر من مرة لو تأكيد
      // الحفظ الأول (ack) ضاع بالطريق (مثلاً انقطع النت لحظة الرد) قبل ما
      // يوصل العميل، فالعميل بيعيد المحاولة تلقائياً وهو مقتنع إنها ما
      // انبعتت أصلاً. لو لقينا نفس clientMsgId محفوظ أصلاً، معناها فعلياً
      // انحفظت وعولجت قبل هيك - فقط منأكد النجاح للعميل من غير ما نعيد
      // معالجتها (وإلا كان البوت رح يرد عليها مرتين ويضاعف نقاط بالغلط)
      if (clientMsgId) {
        try {
          const existing = await WebChatMessage.exists({ waId, clientMsgId });
          if (existing) {
            if (typeof ack === "function") ack({ ok: true, duplicate: true });
            return;
          }
        } catch (err) {
          console.error("webChat.service: فشل فحص تكرار الرسالة:", err.message);
          // ما منأكد النجاح هون - خليه يعيد المحاولة لاحقاً بدل ما نخاطر
          // بمعالجتها مرتين وقاعدة البيانات أصلاً مش قادرة نستجوبها هلق
          return;
        }
      }

      // لو موقع أحدث وصل مع هاي الرسالة تحديداً (مثلاً كان لسا ما استجاب
      // navigator.geolocation وقت "join")، منحدّث المخزّن عند الـsocket
      if (geo && typeof geo.lat === "number" && typeof geo.lng === "number") {
        socket.data.geo = geo;
      }

      // 🆕 مسح QR جديد جوا نفس المحادثة المفتوحة أصلاً (شوف InChatQrScanner
      // بـWebChat.jsx) - بيوصل هون كـ"true" مع رسالة التفعيل الصامتة، عشان
      // isValidQrVisit يقدر يتحقق منها كزيارة جديدة حقيقية بدون ما نحتاج
      // نعيد فتح اتصال socket.io جديد من الصفر (كان هيك سابقاً بس عن طريق
      // ?src=qr بالرابط وقت "join" لأول مرة بس)
      if (typeof viaQr === "boolean") {
        socket.data.viaQr = viaQr;
      }

      const fakeMsg = {
        message: { conversation: text.trim() },
        key: { remoteJid: waId, fromMe: false },
        _sock: buildAdapter(waId, socket.data.establishmentId),
        _isWebChat: true,
        // بيمرّرها الفرونت إند للرسائل الآلية يلي بترسلها التطبيق نيابة عن
        // العميل وراء شاشة تحميل (زي رسائل تسجيل الاسم/الرقم وراء "جاري
        // إنشاء حسابك...") - مش مكتوبة يدوياً وغير ظاهرة بأي محادثة، فما
        // في داعي لمحاكاة "يكتب الآن..." إلها (شوف reply() بـwhatsapp.service.js)
        _silent: Boolean(silent),
        _viaQr: Boolean(socket.data.viaQr),
        // 🩹 [إصلاح] لازم نميّز "مسح QR جوا الشات" (InChatQrScanner، فقط
        // هاد النوع مسموح إله يسجّل زيارة متكررة - شوف requireInChatRescan
        // بـisValidQrVisit بـwhatsapp.service.js) عن "مسح QR خارجي" (بس
        // للتسجيل الأول). الفرونت إند بيبعت viaQr:true مع هاي الرسالة
        // تحديداً فقط من handleQrRescanSuccess (شوف WebChat.jsx) - قبل
        // هاد الإصلاح ما كنا نمرر هاي الإشارة إطلاقاً لـwhatsapp.service.js
        // (بس _viaQr يلي مصدره socket.data.viaQr المحفوظة من "join" الأول)،
        // فكان الشرط !msg._viaQrRescan يرجع true دايماً، ومعناته إنه أي
        // زيارة متكررة عبر الماسح جوا الشات كانت بترفض دايماً وتظهر رسالة
        // "انتهت الزيارة السابقة" حتى لو العميل مسح QR صح تواً.
        _viaQrRescan: viaQr === true,
        // 🩹 [إصلاح] علامة "فحص زيارة تقني" - بتوصل مع رسالة "•" الصامتة يلي
        // الفرونت إند بيبعتها لوحده لما عميل قديم (chatId موجود) يفتح
        // الشات (شوف visitTriggerSentRef بـWebChat.jsx)، مش رسالة كتبها
        // الزبون فعلياً. قبل هالإصلاح كانت هاي الرسالة بتنبلع داخل أي خطوة
        // الزبون واقف فيها هلق (awaiting_meal_name، awaiting_photo...)
        // وتتفسر غلط كـ"رد فعلي" (مثلاً بتفعّل رسالة "ممكن تكتبلنا اسم
        // الأكلة؟" رغم إنه الزبون ما كتب شي - بس فتح/رجّع فتح التاب). هلق
        // بنميّزها بهاي العلامة، ومنتجاهلها بالكامل بـhandleIncomingMessage
        // لو الزبون أصلاً بمنتصف خطوة (session.state !== "idle") - وبس لو
        // كان idle فعلاً منخليها تكمل مسارها الطبيعي (فحص زيارة جديدة/راجعة).
        _visitCheck: Boolean(visitCheck),
        _geo: socket.data.geo || null,
        _referralCode: socket.data.referralCode || null,
        _defaultEstablishmentId: socket.data.establishmentId,
        _qrScannedMsAgo: socket.data.qrScannedMsAgo,
      };

      // 🩹 [إصلاح] hidden: Boolean(hideBubble) - بعد ما كان مربوط بعلامة
      // silent (يلي كل رسائل التسجيل الآلية بتحملها) صار مربوط بعلامة
      // منفصلة hideBubble، لأنه بطلب صريح: الاسم (الجواب الحقيقي، مش رسالة
      // "التفعيل" الأولى المكررة) ورقم الواتساب لازم يظهروا كفقاعات
      // عادية بالمحادثة (مرة وحدة بس لكل وحدة، مش الاسم مكرر مرتين) -
      // الفرونت (WebChat.jsx) بيبعت hideBubble:true بس مع رسالة "التفعيل"
      // الأولى (نفس نص الاسم، بس بس تريغر تقني ما إله داعي يظهر كفقاعة
      // مكررة)، وhideBubble:false (الافتراضي) مع الإرسال الحقيقي للاسم
      // وللرقم - فبتظهر مرة وحدة بس لكل وحدة، ومرتبة صح بالمحادثة.
      await saveMessage({ waId, establishmentId: socket.data.establishmentId, from: "me", text: text.trim(), clientMsgId, hidden: Boolean(hideBubble) });

      // منأكد نجاح "التسليم" للعميل فوراً بعد ما تنحفظ الرسالة - قبل حتى
      // ما نعالج رد البوت. "وصلت الرسالة" لازم يعتمد بس على نجاح الحفظ،
      // مش على نجاح/فشل منطق رحلة البوت (شي تاني كلياً، ممكن يفشل لأسباب
      // مالها علاقة بوصول الرسالة نفسها - شوف الـcatch تحت)
      if (typeof ack === "function") ack({ ok: true });

      // 🆕 [فتح المحادثة يدوياً] لو المحادثة أصلاً "مقفولة" (زيارته خلصت)
      // وصاحب المنشأة فعّل الفتح اليدوي (adminChatOverride) عشان يستقبل
      // رد العميل على سؤاله - ما لازم نمرر هاي الرسالة لمنطق رحلة البوت
      // التلقائي (handleIncomingMessage) إطلاقاً. الرسالة أصلاً محفوظة
      // وبانت للعميل فوق (saveMessage) - تماماً متل رسالة صاحب المنشأة
      // اليدوية (sendAdminMessage) بس بالاتجاه المعاكس. لو خلّيناها تمر،
      // ممكن تتفسر غلط كـ"مسح QR/تواصل جديد" أو تتلخبط مع جلسة قديمة
      // عالقة وتفعّل رحلة تسجيل/نقاط مش مقصودة أصلاً.
      if (socket.data.chatLocked && socket.data.adminChatOverride) {
        return;
      }

      try {
        await whatsappService.handleIncomingMessage(fakeMsg);
      } catch (err) {
        console.error(`webChat.service: خطأ أثناء معالجة رسالة ${waId}:`, err.message);
      }
    });

    socket.on("disconnect", () => {
      const waId = socket.data.waId;
      if (!waId) return;

      // 🩹 باگ Race Condition كان يسبب اختفاء الرسائل (خصوصاً على الجوال):
      // لو العميل بعتلي reconnect سريع (شائع جداً بالجوال - قفل الشاشة،
      // تبديل تطبيقات لاختيار صورة، انقطاع نت لحظي...)، أحياناً حدث
      // "disconnect" تبع الاتصال (Socket) القديم بيوصل متأخر، بعد ما
      // الاتصال الجديد أصلاً اتصل وسجّل نفسه من جديد لنفس الـwaId (نفس
      // العميل). كان الكود هون بيمسح activeChats/webChatSockets بدون ما
      // يتأكد مين آخر واحد سجّل فعلياً - فكان بيمسح تسجيل الاتصال
      // الجديد الحي عن طريق الغلط، فيضل العميل "متصل" من ناحيته
      // بالواجهة بس أي رسالة بعديها (فوراً أو مجدولة) ما كانت توصله
      // إطلاقاً لحد ما يعمل ريفرش (اتصال جديد يسجّل نفسه من الصفر).
      // الإصلاح: قبل ما نمسح، نتأكد إنه هاد الـsocket يلي عم يقفل هو
      // فعلاً آخر واحد مسجّل لهاد الـwaId - وإلا (يعني في اتصال أحدث
      // وأحياً منه)، ما منمسح شي.
      const isStillCurrent = activeChats.get(waId)?.socket === socket;
      if (isStillCurrent) {
        activeChats.delete(waId);
        whatsappService.unregisterWebChatSocket(waId);
      }
    });
  });

  console.log("webChat.service: شغّال (Socket.io جاهز لاستقبال شات الويب).");
}

// بتتنادى من راوت رفع صورة الوجبة (REST عادي، مش socket) بعد ما الملف
// ينحفظ فعلياً - بتمرر نفس الرسالة الوهمية لنفس منطق الرحلة، مع
// _webImageUrl بدل ما تنتظر تحميل Baileys (شوف التعديل بـ handlePhotoResponse)
async function submitMealPhoto({ chatId, establishmentId, imageUrl, tableNumber }) {
  if (!isValidWebChatId(chatId)) throw new Error("chatId غير صالح");

  // [Change 5] نحفظ الصورة كرسالة "me" بالتاريخ عشان تظهر بعد ريفرش الصفحة
  await saveMessage({ waId: chatId, establishmentId, from: "me", imageUrl, text: "" });

  const fakeMsg = {
    message: { conversation: tableNumber || "" },
    key: { remoteJid: chatId, fromMe: false },
    _sock: buildAdapter(chatId),
    _isWebChat: true,
    _webImageUrl: imageUrl,
    _defaultEstablishmentId: establishmentId,
  };

  await whatsappService.handleIncomingMessage(fakeMsg);
}

// 🆕 [فتح المحادثة يدوياً] بتتنادى من صفحة "المحادثات" بالداشبورد لما
// صاحب المنشأة يضغط زر "افتح المحادثة" (open:true) على محادثة مقفولة
// (زيارة العميل خلصت) - عشان يقدر يبعتله سؤال يدوي (sendAdminMessage) ويسمح
// له يرد عليه، بدون ما يحتاج العميل يمسح QR من جديد أو يفعّل أي رحلة بوت.
// بتتخزّن بحساب العميل نفسه (Customer.adminChatOverride) عشان تضل نافذة
// لحد ما صاحب المنشأة يسكرها يدوياً بنفسه (open:false) - حتى لو العميل
// عمل ريفرش أو رجع فتح الشات من جهاز/تاب تاني بنفس حسابه.
async function setManualChatOverride({ waId, open }) {
  if (!isValidWebChatId(waId)) throw new Error("هاد العميل مش عنده حساب شات ويب");

  const customer = await Customer.findOneAndUpdate({ waId }, { $set: { adminChatOverride: Boolean(open) } }, { new: true });
  if (!customer) throw new Error("ما فينا نلاقي حساب لهاد العميل");

  const entry = activeChats.get(waId);
  if (entry) {
    // العميل متصل حالياً - منحدّث حالة الـsocket المخزّنة (يلي client_message
    // بيرجع يتأكد منها) ومنبلّغ الفرونت إند لايف يفتح/يسكر صندوق الكتابة
    // فوراً بدون ما يحتاج ريفرش الصفحة
    entry.socket.data.adminChatOverride = Boolean(open);
    entry.socket.emit("admin_chat_override", { open: Boolean(open) });
  }

  return { waId, adminChatOverride: Boolean(open) };
}

// 🆕 [مسح QR يدوي] بتسمح لصاحب المنشأة (من صفحة "المحادثات" بالداشبورد)
// "يفتحلها المجال" لعميل معيّن يقدر يمسح QR من جديد - بديل لحالة عميل
// ما قدر يمسح بنفسه (مثلاً فقد chatId المحلي بعد تغيير دومين/جهاز وضلّت
// زيارته الجديدة محظورة، أو مجرد ما بعده عدّت ١٢ ساعة كاملة بس صاحب
// المنشأة قرر يسمحله بزيارة جديدة بدري). هاي **ما بتحسب زيارة جديدة
// فوراً ولا بتضيف نقاط** - بس بترجّع "زر امسح QR الآن" يظهر عند العميل
// (showQrRescanIcon)، وبتفكّ قيد نافذة الـ١٢ ساعة عشان لو مسح فعلاً QR
// جوا الشات (InChatQrScanner)، الزيارة تنحسب طبيعي حينها (شوف
// handleReturnVisit بـwhatsapp.service.js) - يعني النقاط والعدّاد بس
// بينضافوا لما هو فعلياً يمسح، مش لحظة ما صاحب المنشأة يضغط الزر هون.
async function forceQrRescanAvailable({ waId, establishmentId }) {
  if (!isValidWebChatId(waId)) throw new Error("هاد العميل مش عنده حساب شات ويب");

  const customer = await Customer.findOne({ waId });
  if (!customer) throw new Error("ما فينا نلاقي حساب لهاد العميل");

  const profile = await CustomerProfile.findOne({ customerId: customer._id, establishmentId });
  if (!profile) throw new Error("هاد العميل مش مسجّل بهاي المنشأة");

  const followUpService = require("./followUp.service");
  const visitWindowMs = followUpService.getVisitWindowMs();

  // منرجّع lastVisitAt للوراء أكتر من نافذة الزيارة (١٢ ساعة افتراضياً) -
  // هيك showQrRescanIcon (تحت) بيطلع true فوراً، وأي مسح QR حقيقي جوا
  // الشات بعد هيك بينعتبر "زيارة جديدة" مقبولة (مش "ضمن نفس الزيارة")
  profile.lastVisitAt = new Date(Date.now() - visitWindowMs - 60 * 1000);
  await profile.save();

  // العميل متصل حالياً (تاب/تطبيق مفتوح) - منبلّغه لايف يعيد مزامنة حالته
  // (showQrRescanIcon...) فوراً بدون ما يحتاج يعمل ريفرش يدوي
  const entry = activeChats.get(waId);
  if (entry) {
    entry.socket.emit("resync_requested");
  }

  return { waId, lastVisitAt: profile.lastVisitAt };
}

// 🩹 [إصلاح] بتخزّن رسالة بوت بتاريخ المحادثة بس، بدون أي محاولة إرسال
// (لا socket ولا Push) - مصمّمة عشان تنستخدم من whatsapp.service.js
// (دالة sendMessage العامة، شوف الشرح جنبها) لضمان إنه أي رسالة بوت
// تلقائية (رد الذكاء الاصطناعي على اسم الأكلة، تذكيرات، طلب التقييم...)
// تنحفظ بالتاريخ *دايماً*، بغض النظر عن كون العميل متصل حالياً (لايف) أو
// لأ (Push فقط). قبل هالإصلاح كانت هاي الرسائل تنحفظ فقط لو العميل متصل
// وقت الإرسال (شوف buildAdapter.sendMessage فوق) - فلو التاب كان مسكّر
// (شائع جداً لأنه غالباً هاي الرسائل بتنبعت بعد تأخير: تذكير بعد دقايق،
// أو تخمين AI بعد ما العميل ما رد على اسم الأكلة)، كانت الرسالة توصل
// كإشعار Push بس تضيع نهائياً من تاريخ المحادثة - فلما العميل يرجع يفتح
// الشات (نفس الجهاز أو جهاز تاني بنفس الحساب)، ما كان يشوفها إطلاقاً.
async function persistBotMessage({ waId, establishmentId, text }) {
  if (!text || !text.trim()) return null;
  return await saveMessage({ waId, establishmentId: establishmentId || null, from: "bot", text: text.trim() });
}

// 🆕 [تذكير شات الويب] بتتنادى من followUp.service.js/processDueFollowUps
// وقت استحقاق تذكير "لسا ما جاوبت" لعميل شات ويب - بدل ما نعيد بعت نص
// الرسالة الأصلية من جديد (إزعاج/تكرار)، منحط علامة "؟!" دائمة (سجل
// تاريخي إنه انذكر - ما بتنمسح حتى لو رد لاحقاً) على الرسالة الأصلية
// نفسها بقاعدة البيانات. شغّالة بغض النظر عن كون العميل متصل حالياً أو
// لأ (خلاف الأدابتر buildAdapter فوق يلي بس بيشتغل مع اتصال حي) - أغلب
// التذكيرات أصلاً بتستحق بعد ما يكون التاب مسكّر، فلازم تنحفظ بقاعدة
// البيانات دايماً وتظهر لاحقاً بعد أي ريفرش، مش بس تنبث لايف. لو صدفة
// كان متصل حالياً وقت الاستحقاق، منبثها كمان لايف عشان تظهر فوراً بدون
// ما يحتاج ريفرش.
async function markMessageNeedsReminder({ waId, messageId }) {
  if (!messageId) return false;
  try {
    const updated = await WebChatMessage.findOneAndUpdate(
      { _id: messageId, waId },
      { $set: { needsReminder: true } },
      { new: true }
    );
    if (!updated) return false;
    const entry = activeChats.get(waId);
    if (entry) {
      entry.socket.emit("message_reminder", { messageId: String(messageId) });
    }
    return true;
  } catch (err) {
    console.error("webChat.service: تعذّر تعليم رسالة بعلامة التذكير:", err.message);
    return false;
  }
}

module.exports = {
  initWebChat,
  submitMealPhoto,
  isValidWebChatId,
  sendAdminMessage,
  persistBotMessage,
  markMessageNeedsReminder,
  setManualChatOverride,
  forceQrRescanAvailable,
};