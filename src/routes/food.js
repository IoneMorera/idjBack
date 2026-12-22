const express = require('express');
const router = express.Router({ mergeParams: true });
const foodController = require('../controllers/foodController');
const { authMiddleware, adminMiddleware } = require('../middleware/auth');

router.post('/catalog/sync', authMiddleware, adminMiddleware, foodController.syncCatalog);
router.post('/resolve-ids', authMiddleware, adminMiddleware, foodController.resolveProductIds);
router.get('/dishes', authMiddleware, foodController.getDishes);
router.get('/orders/export', authMiddleware, adminMiddleware, foodController.exportOrdersCsv);
router.get('/orders', authMiddleware, adminMiddleware, foodController.getAllOrders);
router.put('/payments', authMiddleware, adminMiddleware, foodController.setFoodPayment);
router.get('/purchased', authMiddleware, adminMiddleware, foodController.getPurchasedDishes);
router.post('/purchased', authMiddleware, adminMiddleware, foodController.markPurchasedDishes);
router.post('/purchased/remove', authMiddleware, adminMiddleware, foodController.unmarkPurchasedDishes);
router.get('/orders/mine', authMiddleware, foodController.getMyOrders);
router.post('/orders', authMiddleware, foodController.upsertOrder);
router.delete('/orders/:itemId', authMiddleware, foodController.deleteOrderItem);

module.exports = router;
