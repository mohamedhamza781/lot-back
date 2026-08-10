// خدمة إشعارات Push لعملاء شات الويب - بتشتغل بس لما يكون عندنا مفاتيح
// VAPID بملف .env (اختيارية تماماً - لو مش موجودة، الإشعارات ببساطة ما
// بتنبعت، وباقي النظام يشتغل عادي زي ما هو).
const webpush = require("web-push");
const { PushSubscription } = require("../models");

let configured = false;

function ensureConfigured() {
  if (configured) return true;
  const { VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT } = process.env;
  if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) return false;

  webpush.setVapidDetails(VAPID_SUBJECT || "mailto:admin@example.com", VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
  configured = true;
  return true;
}

function getPublicKey() {
  return process.env.VAPID_PUBLIC_KEY || null;
}

// بتتنادى من الفرونت إند بعد ما العميل يوافق على الإشعارات ويشترك - بنخزن
// اشتراكه (كل جهاز/متصفح إله اشتراك منفصل، endpoint فريد لكل وحدة)
async function saveSubscription({ waId, establishmentId, subscription, url }) {
  await PushSubscription.findOneAndUpdate(
    { endpoint: subscription.endpoint },
    {
      waId,
      establishmentId,
      endpoint: subscription.endpoint,
      keys: subscription.keys,
      url: url || "/",
    },
    { upsert: true, new: true }
  );
}

async function removeSubscription(endpoint) {
  await PushSubscription.deleteOne({ endpoint });
}

// بترسل إشعار Push لكل الأجهزة المشتركة لهاد العميل تحديداً - بتستخدم من
// whatsapp.service.js كبديل لما العميل مش متصل حالياً بالـsocket (تاب
// شات الويب مسكّر)، عشان يوصله تذكير حتى لو الموقع مغلق تماماً
async function sendPush(waId, { title, body }) {
  if (!ensureConfigured()) return false;

  const subscriptions = await PushSubscription.find({ waId });
  if (subscriptions.length === 0) return false;

  await Promise.all(
    subscriptions.map(async (sub) => {
      try {
        const payload = JSON.stringify({ title, body, url: sub.url || "/" });
        await webpush.sendNotification({ endpoint: sub.endpoint, keys: sub.keys }, payload);
      } catch (err) {
        // 410/404 يعني الاشتراك ماعاد صالح (العميل ألغى الإذن أو مسح
        // بيانات المتصفح) - منمسحه من قاعدة البيانات عشان ما نضل نحاول عبثاً
        if (err.statusCode === 410 || err.statusCode === 404) {
          await PushSubscription.deleteOne({ _id: sub._id }).catch(() => {});
        } else {
          console.error(`push.service: فشل إرسال إشعار لـ ${waId}:`, err.message);
        }
      }
    })
  );

  return true;
}

// بترسل إشعار Push لكل عملاء منشأة معيّنة يلي مشتركين بالإشعارات (أو
// مجموعة محددة منهم لو حددت waIds) - مستخدمة لما صاحب المنشأة يضيف
// هدية/كوبون أو إعلان/عرض جديد من الداشبورد، عشان العملاء يعرفوا فوراً
// حتى لو التاب مسكّر عندهم. بترجع عدد الإشعارات يلي فعلاً انبعتت بنجاح.
async function sendPushToEstablishment(establishmentId, { title, body }, waIds = null) {
  if (!ensureConfigured()) return 0;

  const query = { establishmentId };
  if (Array.isArray(waIds) && waIds.length > 0) {
    query.waId = { $in: waIds };
  }

  const subscriptions = await PushSubscription.find(query);
  if (subscriptions.length === 0) return 0;

  let sent = 0;

  await Promise.all(
    subscriptions.map(async (sub) => {
      try {
        const payload = JSON.stringify({ title, body, url: sub.url || "/" });
        await webpush.sendNotification({ endpoint: sub.endpoint, keys: sub.keys }, payload);
        sent += 1;
      } catch (err) {
        // 410/404 يعني الاشتراك ماعاد صالح - منمسحه (نفس منطق sendPush فوق)
        if (err.statusCode === 410 || err.statusCode === 404) {
          await PushSubscription.deleteOne({ _id: sub._id }).catch(() => {});
        } else {
          console.error(`push.service: فشل إرسال إشعار جماعي (establishment ${establishmentId}):`, err.message);
        }
      }
    })
  );

  return sent;
}

module.exports = { getPublicKey, saveSubscription, removeSubscription, sendPush, sendPushToEstablishment, ensureConfigured };