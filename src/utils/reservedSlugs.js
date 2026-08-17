// قائمة الكلمات المحجوزة يلي ما يجوز تصير slug لمنشأة - لأنه رح تصطدم مع
// مسارات ثابتة موجودة أصلاً بالفرونت اند (App.jsx) بما إنه صرنا نستخدم
// kajo.app/:slug مباشرة (بدون بادئة /m/) بدل ما كانت عليه قبل.
// أي إضافة مسار جديد ثابت بـApp.jsx (مثل /pricing أو /about لاحقاً)
// لازم تنعكس هون كمان وإلا صفحة المنشأة بتتعارض معه.
const RESERVED_SLUGS = [
  "login",
  "logout",
  "signup",
  "register",
  "admin",
  "users",
  "whatsapp-bot",
  "chat",
  "m",
  "menu",
  "api",
  "403",
  "404",
  "health",
  "uploads",
  "static",
  "assets",
  "about",
  "pricing",
  "contact",
  "terms",
  "privacy",
  "support",
  "help",
  "kajo",
  "www",
  "app",
  "dashboard",
  "super-admin",
];

function isReservedSlug(slug) {
  return RESERVED_SLUGS.includes(String(slug || "").toLowerCase());
}

module.exports = { RESERVED_SLUGS, isReservedSlug };