const mongoose = require("mongoose");

// 🩹 [Scalability fix] قبل هيك ما كان في أي ضبط لحجم الـConnection Pool -
// mongoose كان بياخد الافتراضي (maxPoolSize=100) بدون أي حد أدنى، بدون
// server selection timeout، وبدون socket timeout. النتيجة: تحت ضغط (500+
// مستخدم متزامن)، أي طلب بيوصل لحظة ما الـpool مشغول بالكامل كان ينتظر
// بصمت لحد ما mongoose الافتراضي (٣٠ ثانية) ينتهي - وهاد بالظبط سبب
// "Request Timeout" اللي محكي عنه بالطلب. كمان: connection واحد لكل
// instance (Node process) بيتشارك بين كل الطلبات تلقائياً عن طريق mongoose
// - يعني "ممنوع فتح Database connection جديد لكل Request" محقق أصلاً من
// مكتبة mongoose نفسها، بس بدون حدود واضحة/قابلة للضبط.
//
// كل القيم تحت قابلة للتعديل من Environment Variables (بدون تعديل كود) -
// نقطة انطلاق معقولة لسيرفر Render متوسط (512MB-1GB RAM):
//   MONGO_MAX_POOL_SIZE   - افتراضي 50 (لكل instance/process). مع 4
//                            instances أفقياً هاد يعطي حتى 200 اتصال
//                            متزامن لقاعدة البيانات - تأكد إنه MongoDB
//                            Atlas tier المستخدم يتحمل هالرقم (M10 مثلاً
//                            بيدعم لحد 1500، فما في مشكلة).
//   MONGO_MIN_POOL_SIZE   - افتراضي 5 (اتصالات جاهزة دايماً، بدون
//                            التأخير الأول لفتح اتصال جديد وقت أول طلب
//                            بعد فترة هدوء).
//   MONGO_SERVER_SELECTION_TIMEOUT_MS - افتراضي 10s (بدل انتظار طويل
//                            صامت لو قاعدة البيانات مش متجاوبة - بيفشل
//                            الطلب بسرعة بدل ما يعلّق الـEvent Loop).
//   MONGO_SOCKET_TIMEOUT_MS - افتراضي 45s (يقطع أي query عالق بدل ما
//                            يستهلك اتصال من الـpool للأبد).
async function connectDB() {
  const uri = process.env.MONGO_URI;
  if (!uri) {
    throw new Error("MONGO_URI is not defined in the environment variables");
  }

  mongoose.set("strictQuery", true);

  const options = {
    maxPoolSize: Number(process.env.MONGO_MAX_POOL_SIZE) || 50,
    minPoolSize: Number(process.env.MONGO_MIN_POOL_SIZE) || 5,
    serverSelectionTimeoutMS: Number(process.env.MONGO_SERVER_SELECTION_TIMEOUT_MS) || 10000,
    socketTimeoutMS: Number(process.env.MONGO_SOCKET_TIMEOUT_MS) || 45000,
    // بيراقب صحة الاتصال كل 10 ثواني - بيكتشف انقطاع مبكر (Database
    // temporarily disconnects بالطلب) بدل ما ينتظر أول query تفشل
    heartbeatFrequencyMS: 10000,
  };

  try {
    const conn = await mongoose.connect(uri, options);
    console.log(
      `MongoDB connected: ${conn.connection.host}/${conn.connection.name} (pool: ${options.minPoolSize}-${options.maxPoolSize})`
    );
  } catch (err) {
    console.error("MongoDB connection error:", err.message);
    process.exit(1);
  }

  // مراقبة أحداث الاتصال بعد أول نجاح - مفيدة بالـلوقز وقت تشخيص انقطاع
  // مؤقت بقاعدة البيانات تحت ضغط عالي، بدون ما توقف السيرفر (mongoose
  // بيعيد المحاولة تلقائياً بنفسه بعد "disconnected")
  mongoose.connection.on("disconnected", () => {
    console.warn("MongoDB: الاتصال انقطع - جاري محاولة إعادة الاتصال تلقائياً...");
  });
  mongoose.connection.on("reconnected", () => {
    console.log("MongoDB: تم إعادة الاتصال بنجاح.");
  });
}

module.exports = connectDB;