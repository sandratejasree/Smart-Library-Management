const AuditLog = require('../models/AuditLog');

async function logAudit({ collection, recordId, action, oldValue = null, newValue = null }) {
  return AuditLog.create({
    collection,
    recordId: String(recordId),
    action,
    oldValue,
    newValue,
    time: new Date()
  });
}

module.exports = { logAudit };
