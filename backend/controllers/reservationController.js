const Reservation = require('../models/Reservation');
const Book = require('../models/Book');
const Loan = require('../models/Loan');
const AppError = require('../utils/AppError');
const { logAudit } = require('../utils/auditLogger');

async function renumberQueue(bookId) {
  const waiting = await Reservation.find({
    bookId,
    status: 'WAITING',
    isDeleted: false
  }).sort({ queuePosition: 1, createdAt: 1 });

  for (let i = 0; i < waiting.length; i++) {
    if (waiting[i].queuePosition !== i + 1) {
      waiting[i].queuePosition = i + 1;
      await waiting[i].save();
    }
  }
}

exports.getReservations = async (req, res, next) => {
  try {
    const filter = { isDeleted: false };
    if (req.query.all !== 'true') {
      filter.status = 'WAITING';
    }
    if (req.query.bookId) {
      filter.bookId = String(req.query.bookId).trim().toUpperCase();
    }
    const reservations = await Reservation.find(filter)
      .sort({ bookId: 1, queuePosition: 1, createdAt: 1 })
      .lean();
    res.status(200).json({ success: true, data: reservations });
  } catch (err) {
    next(err);
  }
};

exports.createReservation = async (req, res, next) => {
  try {
    const { studentId, studentName, bookId } = req.body;
    if (!studentId || !studentName || !bookId) {
      return next(new AppError('studentId, studentName, and bookId are required', 400, 'VALIDATION_ERROR'));
    }

    const cleanStudentId = String(studentId).trim();
    const cleanName = String(studentName).trim();
    const cleanBookId = String(bookId).trim().toUpperCase();

    const book = await Book.findOne({ bookId: cleanBookId, isDeleted: false });
    if (!book) {
      return next(new AppError('Book not found', 404, 'BOOK_NOT_FOUND'));
    }

    if (book.availableCopies > 0) {
      return next(new AppError('Book is available. Issue it instead.', 409, 'BOOK_AVAILABLE'));
    }

    const alreadyIssued = await Loan.findOne({
      studentId: cleanStudentId,
      bookId: cleanBookId,
      status: 'ISSUED',
      isDeleted: false
    });
    if (alreadyIssued) {
      return next(new AppError('Student already has this book issued', 409, 'DUPLICATE_ISSUE'));
    }

    const existingReservation = await Reservation.findOne({
      studentId: cleanStudentId,
      bookId: cleanBookId,
      status: 'WAITING',
      isDeleted: false
    });
    if (existingReservation) {
      return next(new AppError('Already in reservation queue', 409, 'DUPLICATE_RESERVATION'));
    }

    const waitingCount = await Reservation.countDocuments({
      bookId: cleanBookId,
      status: 'WAITING',
      isDeleted: false
    });

    const reservation = await Reservation.create({
      studentId: cleanStudentId,
      studentName: cleanName,
      bookId: cleanBookId,
      queuePosition: waitingCount + 1,
      status: 'WAITING'
    });

    await logAudit({
      collection: 'reservations',
      recordId: reservation._id,
      action: 'CREATE',
      oldValue: null,
      newValue: reservation.toObject()
    });

    res.status(201).json({ success: true, data: reservation });
  } catch (err) {
    next(err);
  }
};

exports.updateReservation = async (req, res, next) => {
  try {
    const reservation = await Reservation.findOne({ _id: req.params.id, isDeleted: false });
    if (!reservation) {
      return next(new AppError('Reservation not found', 404, 'RESERVATION_NOT_FOUND'));
    }

    const oldValue = reservation.toObject();
    const { status, queuePosition } = req.body;

    if (status !== undefined) {
      if (!['WAITING', 'FULFILLED', 'CANCELLED'].includes(status)) {
        return next(new AppError('Invalid reservation status', 400, 'VALIDATION_ERROR'));
      }
      reservation.status = status;
    }

    if (queuePosition !== undefined) {
      const pos = Number(queuePosition);
      if (!Number.isInteger(pos) || pos < 1) {
        return next(new AppError('queuePosition must be an integer >= 1', 400, 'VALIDATION_ERROR'));
      }
      reservation.queuePosition = pos;
    }

    await reservation.save();
    await renumberQueue(reservation.bookId);

    await logAudit({
      collection: 'reservations',
      recordId: reservation._id,
      action: 'UPDATE',
      oldValue,
      newValue: reservation.toObject()
    });

    res.status(200).json({ success: true, data: reservation });
  } catch (err) {
    next(err);
  }
};

exports.deleteReservation = async (req, res, next) => {
  try {
    const reservation = await Reservation.findOne({ _id: req.params.id, isDeleted: false });
    if (!reservation) {
      return next(new AppError('Reservation not found', 404, 'RESERVATION_NOT_FOUND'));
    }

    const oldValue = reservation.toObject();
    reservation.isDeleted = true;
    reservation.status = 'CANCELLED';
    await reservation.save();
    await renumberQueue(reservation.bookId);

    await logAudit({
      collection: 'reservations',
      recordId: reservation._id,
      action: 'DELETE',
      oldValue,
      newValue: reservation.toObject()
    });

    res.status(200).json({ success: true, data: reservation });
  } catch (err) {
    next(err);
  }
};

exports.renumberQueue = renumberQueue;
