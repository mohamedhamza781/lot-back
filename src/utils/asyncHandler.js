// يلف أي async controller function عشان لو صار خطأ يروح مباشرة لـ error middleware
// بدون ما نحتاج نكتب try/catch بكل controller
function asyncHandler(fn) {
  return function (req, res, next) {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

module.exports = asyncHandler;
