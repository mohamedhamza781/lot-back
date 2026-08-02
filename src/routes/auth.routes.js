const express = require("express");
const { login, me } = require("../controllers/auth.controller");
const { protect } = require("../middleware/auth.middleware");
const { loginLimiter, refreshLimiter } = require("../middleware/rateLimit.middleware");
const validate = require("../middleware/validate.middleware");
const { loginSchema } = require("../schemas/auth.schema");

const router = express.Router();

router.post("/login", loginLimiter, validate(loginSchema), login);
router.get("/me", refreshLimiter, protect, me);

module.exports = router;