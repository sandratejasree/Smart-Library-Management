const AuditLog = require('../models/AuditLog');

exports.getAuditLogs = async (req, res, next) => {
  try {
    const filter = {};
    if (req.query.recordId && req.query.recordId.trim()) {
      filter.recordId = req.query.recordId.trim();
    }
    if (req.query.collection && req.query.collection.trim()) {
      filter.collection = req.query.collection.trim();
    }
    const limit = Math.min(Number(req.query.limit) || 100, 500);
    const logs = await AuditLog.find(filter).sort({ time: -1 }).limit(limit).lean();
    res.status(200).json({ success: true, data: logs });
  } catch (err) {
    next(err);
  }
};
