// خدمة "رقم التواصل اليدوي" - اتصال واتساب منفصل تماماً عن بوت الولاء
// (whatsapp.service.js). الهدف: صاحب المطعم يقدر يبعت رسالة يدوية لعميل
// (تأكيد استبدال نقاط، إشعار مكافأة...) من رقم مختلف عن رقم البوت،
// بدون ما يشغّل أي منطق أوتوماتيكي على هاد الرقم إطلاقاً. أي رد يوصل
// من العميل عليه بيتحوّل لإشعار بالداشبورد بس (موظف بيقراه ويرد يدوياً
// من موبايله لو حاب - النظام ما بيرد آلياً أبداً).
//
// كل منشأة برقمها الخاص (مافي وضع "مشترك" هون - قرار صريح، كل مطعم له
// رقمه اليدوي).

const path = require("path");
const fs = require("fs");
const QRCode = require("qrcode");
const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
} = require("@whiskeysockets/baileys");
const pino = require("pino");
const { Establishment, Notification, Customer } = require("../models");

const logger = pino({ level: "silent" });

const BASE_AUTH_DIR = path.join(__dirname, "..", "..", ".baileys_auth_manual");

// connections: Map<establishmentId, entry> - entry نفس شكل بوت الولاء
// (sock, status, qr, authDir, reconnecting) بس بريجستري منفصل تماماً
const connections = new Map();

function phoneFromJid(jid) {
  if (!jid) return null;
  const [user, server] = jid.split("@");
  if (server !== "s.whatsapp.net") return null;
  return user.split(":")[0];
}

async function createConnection(establishmentId) {
  const key = String(establishmentId);
  if (connections.has(key)) return; // شغّال أو بيتصل أصلاً

  const authDir = path.join(BASE_AUTH_DIR, `est_${key}`);
  const entry = { sock: null, status: "disconnected", qr: null, authDir, reconnecting: false };
  connections.set(key, entry);

  try {
    fs.mkdirSync(authDir, { recursive: true });
    const { state, saveCreds } = await useMultiFileAuthState(authDir);

    let version;
    try {
      const versionInfo = await fetchLatestBaileysVersion();
      version = versionInfo.version;
    } catch (err) {
      console.error(`رقم التواصل اليدوي [${key}]: تعذّر جلب آخر نسخة واتساب ويب:`, err.message);
    }

    const sock = makeWASocket({
      auth: state,
      logger,
      browser: ["Lotality Manual", "Chrome", "1.0.0"],
      ...(version ? { version } : {}),
    });
    entry.sock = sock;

    sock.ev.on("creds.update", saveCreds);

    sock.ev.on("connection.update", async (update) => {
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        entry.status = "qr";
        entry.qr = await QRCode.toDataURL(qr);
        console.log(`رقم التواصل اليدوي [${key}]: في QR جديد لازم يتمسح.`);
      }

      if (connection === "open") {
        entry.status = "connected";
        entry.qr = null;
        entry.reconnecting = false;
        console.log(`رقم التواصل اليدوي [${key}]: متصل وجاهز ✅`);

        const phone = phoneFromJid(sock.user?.id) || sock.user?.id?.split(":")[0] || null;
        await Establishment.findByIdAndUpdate(establishmentId, {
          "manualWhatsApp.enabled": true,
          "manualWhatsApp.phoneNumber": phone,
        }).catch((err) => console.error("رقم التواصل اليدوي: فشل تحديث رقم المنشأة:", err.message));
      }

      if (connection === "close") {
        entry.status = "disconnected";
        entry.qr = null;

        const statusCode = lastDisconnect?.error?.output?.statusCode;
        const loggedOut = statusCode === DisconnectReason.loggedOut;

        if (loggedOut) {
          console.log(`رقم التواصل اليدوي [${key}]: تسجيل الخروج من الجهاز نفسه - لازم مسح QR جديد.`);
          fs.rmSync(authDir, { recursive: true, force: true });
          connections.delete(key);
          await Establishment.findByIdAndUpdate(establishmentId, {
            "manualWhatsApp.enabled": false,
            "manualWhatsApp.phoneNumber": null,
          }).catch(() => {});
        } else if (!entry.reconnecting) {
          entry.reconnecting = true;
          console.log(
            `رقم التواصل اليدوي [${key}]: انقطع الاتصال، عم نحاول نرجع نتصل... (السبب:`,
            lastDisconnect?.error?.message || statusCode || "غير معروف",
            ")"
          );
          connections.delete(key);
          setTimeout(() => {
            createConnection(establishmentId).catch((err) =>
              console.error(`رقم التواصل اليدوي [${key}]: فشلت إعادة الاتصال:`, err.message)
            );
          }, 5000);
        }
      }
    });

    // ⚠️ الفرق الجوهري عن بوت الولاء: هون ما في handleIncomingMessage ولا
    // أي منطق حالات إطلاقاً. أي رسالة وصلت (من عميل رد على رسالتنا
    // اليدوية، أو حتى بعت هو من عنده) بترفع إشعار بالداشبورد بس، وخلاص.
    sock.ev.on("messages.upsert", async ({ messages, type }) => {
      if (type !== "notify") return;
      for (const msg of messages) {
        if (msg.key.fromMe) continue;
        const jid = msg.key.remoteJid;
        if (!jid || jid.endsWith("@g.us") || jid.endsWith("@newsletter") || jid.endsWith("@broadcast")) continue;

        const phone = phoneFromJid(jid);
        const text =
          msg.message?.conversation ||
          msg.message?.extendedTextMessage?.text ||
          msg.message?.imageMessage?.caption ||
          "(رسالة بدون نص - صورة/ملف مثلاً)";

        try {
          const customer = phone ? await Customer.findOne({ phone }) : null;
          await Notification.create({
            businessId: establishmentId,
            type: "manual_whatsapp_reply",
            title: "رد جديد على رسالة يدوية بواتساب",
            body: `${customer?.name || phone || "رقم غير معروف"}: ${text}`,
            meta: { phone, customerId: customer?._id || null },
          });
        } catch (err) {
          console.error(`رقم التواصل اليدوي [${key}]: فشل إنشاء إشعار للرد الوارد:`, err.message);
        }
      }
    });
  } catch (err) {
    console.error(`رقم التواصل اليدوي [${key}]: فشل التشغيل:`, err);
    entry.status = "disconnected";
  }
}

async function connectEstablishment(establishmentId) {
  await createConnection(establishmentId);
}

async function disconnectEstablishment(establishmentId) {
  const key = String(establishmentId);
  const entry = connections.get(key);
  if (entry?.sock) {
    try {
      await entry.sock.logout();
    } catch (err) {
      console.error(`رقم التواصل اليدوي [${key}]: خطأ أثناء تسجيل الخروج:`, err.message);
    }
  }
  connections.delete(key);
  await Establishment.findByIdAndUpdate(establishmentId, {
    "manualWhatsApp.enabled": false,
    "manualWhatsApp.phoneNumber": null,
  }).catch(() => {});
}

function getStatus(establishmentId) {
  const key = String(establishmentId);
  const entry = connections.get(key);
  return {
    status: entry?.status || "disconnected",
    qr: entry?.qr || null,
  };
}

// بترسل رسالة يدوية لرقم حقيقي (مش waId تبع البوت - رقم هاتف فعلي) - هاي
// الدالة يلي customer.controller.js بده يستخدمها بدل sendMessage تبع
// whatsapp.service.js
async function sendManualMessage(establishmentId, phone, text) {
  const key = String(establishmentId);
  const entry = connections.get(key);
  if (!entry || entry.status !== "connected") {
    throw new Error("رقم التواصل اليدوي مش متصل حالياً - اربطه أول من الداشبورد");
  }
  const digits = String(phone).replace(/[^\d]/g, "");
  const jid = `${digits}@s.whatsapp.net`;
  await entry.sock.sendMessage(jid, { text });
}

module.exports = {
  connectEstablishment,
  disconnectEstablishment,
  getStatus,
  sendManualMessage,
};