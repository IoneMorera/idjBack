const express = require('express');
const router = express.Router();
const controller = require('../controllers/authLogController');
const { authMiddleware, developerMiddleware } = require('../middleware/auth');

router.use(authMiddleware, developerMiddleware);
router.get('/', controller.listLogs);

module.exports = router;
