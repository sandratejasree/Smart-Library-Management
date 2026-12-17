const crypto = require('crypto');
const IdempotencyKey = require('../models/IdempotencyKey');

function hashRequest(req) {
  const payload = JSON.stringify({
    method: req.method,
    path: req.baseUrl + req.path,
    body: req.body || {}
  });
  return crypto.createHash('sha256').update(payload).digest('hex');
}

async function idempotencyMiddleware(req, res, next) {
  if (req.method !== 'POST') return next();

  const key = req.get('Idempotency-Key');
  if (!key || !key.trim()) return next();

  const cleanKey = key.trim();
  const requestHash = hashRequest(req);

  try {
    // Try to claim the idempotency key atomically
    await IdempotencyKey.create({
      key: cleanKey,
      method: req.method,
      path: req.originalUrl,
      requestHash,
      status: 'IN_PROGRESS'
    });
  } catch (err) {
    if (err.code === 11000) {
      // Key already exists — wait briefly if simultaneous request is in progress
      for (let attempt = 0; attempt < 10; attempt++) {
        const existing = await IdempotencyKey.findOne({ key: cleanKey }).lean();
        if (!existing) break;

        if (existing.requestHash !== requestHash) {
          return res.status(409).json({
            success: false,
            error: {
              code: 'IDEMPOTENCY_KEY_REUSED',
              message: 'Idempotency-Key cannot be reused with a different request payload'
            }
          });
        }

        if (existing.status === 'COMPLETED') {
          return res.status(existing.statusCode || 200).json(existing.responseBody);
        }

        await new Promise((r) => setTimeout(r, 80));
      }

      return res.status(409).json({
        success: false,
        error: {
          code: 'IDEMPOTENCY_IN_PROGRESS',
          message: 'A request with this Idempotency-Key is currently being processed'
        }
      });
    }
    return next(err);
  }

  // Wrap res.json to persist the final response
  const originalJson = res.json.bind(res);
  res.json = (body) => {
    const statusCode = res.statusCode || 200;
    if (statusCode >= 500) {
      // Release lock on transient 5xx server error so client can retry
      IdempotencyKey.deleteOne({ key: cleanKey }).catch(() => {});
    } else {
      IdempotencyKey.updateOne(
        { key: cleanKey },
        {
          $set: {
            status: 'COMPLETED',
            statusCode,
            responseBody: body
          }
        }
      ).catch(() => {});
    }
    return originalJson(body);
  };

  return next();
}

module.exports = idempotencyMiddleware;
