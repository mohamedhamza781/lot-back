const express = require("express");
const { createOrderEntry, listOrderEntries, deleteOrderEntry } = require("../controllers/orderEntry.controller");
const { protect } = require("../middleware/auth.middleware");
const { resolveTenant } = require("../middleware/tenant.middleware");

const router = express.Router();

router.use(protect, resolveTenant);

router.post("/", createOrderEntry);
router.get("/", listOrderEntries);
router.delete("/:id", deleteOrderEntry);

module.exports = router;