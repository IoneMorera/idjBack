const express = require('express');
const router = express.Router();
const inscriptionController = require('../controllers/inscriptionController');
const { authMiddleware, adminMiddleware } = require('../middleware/auth');

router.get('/states', authMiddleware, inscriptionController.getInscriptionStates);
router.get('/event/:eventId/mine', authMiddleware, inscriptionController.getMyInscription);
router.put('/event/:eventId/mine', authMiddleware, inscriptionController.updateMyInscription);
router.post('/event/:eventId', authMiddleware, inscriptionController.createInscription);

// Admin
router.get('/', authMiddleware, adminMiddleware, inscriptionController.getAllInscriptions);
router.patch('/:id/state', authMiddleware, adminMiddleware, inscriptionController.updateInscriptionState);
router.patch('/:id/tariff', authMiddleware, adminMiddleware, inscriptionController.updateInscriptionTariff);
router.patch('/:id/hotel-payment', authMiddleware, adminMiddleware, inscriptionController.updateHotelPayment);
router.patch('/:id/primer-pago', authMiddleware, adminMiddleware, inscriptionController.updateFirstPayment);
router.delete('/:id', authMiddleware, adminMiddleware, inscriptionController.deleteInscription);

module.exports = router;
