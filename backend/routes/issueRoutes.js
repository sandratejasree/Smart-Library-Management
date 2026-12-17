const express = require('express');
const router = express.Router();
const issueController = require('../controllers/issueController');

router.get('/', issueController.getIssues);
router.get('/:id', issueController.getIssueById);
router.post('/', issueController.createIssue);
router.patch('/:id', issueController.updateIssue);
router.delete('/:id', issueController.deleteIssue);
router.patch('/:id/return', issueController.returnIssue);
router.post('/:id/pay-fine', issueController.payFine);

module.exports = router;
