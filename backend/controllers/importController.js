const Book = require('../models/Book');
const Loan = require('../models/Loan');
const Reservation = require('../models/Reservation');
const AppError = require('../utils/AppError');
const { logAudit } = require('../utils/auditLogger');
const { LOAN_DAYS, addDays, isValidDate, todayISO } = require('../utils/libraryRules');

exports.importLocalStorageData = async (req, res, next) => {
  try {
    const { books = [], loans = [], reservations = [], queue = [] } = req.body || {};

    if (!Array.isArray(books) || !Array.isArray(loans)) {
      return next(new AppError('Invalid import payload format', 400, 'VALIDATION_ERROR'));
    }

    const summary = {
      books: { imported: 0, skipped: 0 },
      loans: { imported: 0, skipped: 0 },
      reservations: { imported: 0, skipped: 0 }
    };

    // 1. Import books by natural key (bookId)
    for (const item of books) {
      const bookId = String(item.bookId || item.id || '').trim().toUpperCase();
      const title = String(item.title || '').trim();
      const totalCopies = Number(item.totalCopies ?? item.copies ?? 1);

      if (!bookId || !title || !Number.isInteger(totalCopies) || totalCopies < 1) {
        summary.books.skipped += 1;
        continue;
      }

      const existing = await Book.findOne({ bookId, isDeleted: false });
      if (existing) {
        summary.books.skipped += 1;
        continue;
      }

      await Book.create({
        bookId,
        title,
        totalCopies,
        availableCopies: totalCopies
      });
      summary.books.imported += 1;
    }

    // 2. Import loans matching natural key (studentId + bookId + issueDate + status)
    for (const item of loans) {
      const studentId = String(item.studentId || '').trim();
      const studentName = String(item.studentName || item.name || '').trim();
      const bookId = String(item.bookId || '').trim().toUpperCase();
      const issueDate = isValidDate(item.issueDate) ? item.issueDate : todayISO();
      const dueDate = isValidDate(item.dueDate) ? item.dueDate : addDays(issueDate, LOAN_DAYS);
      const returnDate = item.returnDate && isValidDate(item.returnDate) ? item.returnDate : null;
      const status = returnDate ? 'RETURNED' : 'ISSUED';

      if (!studentId || !studentName || !bookId) {
        summary.loans.skipped += 1;
        continue;
      }

      const duplicate = await Loan.findOne({
        studentId,
        bookId,
        issueDate,
        isDeleted: false
      });
      if (duplicate) {
        summary.loans.skipped += 1;
        continue;
      }

      // If active loan, ensure book exists and has available copy
      if (status === 'ISSUED') {
        const updatedBook = await Book.findOneAndUpdate(
          { bookId, isDeleted: false, availableCopies: { $gt: 0 } },
          { $inc: { availableCopies: -1 } }
        );
        if (!updatedBook) {
          summary.loans.skipped += 1;
          continue;
        }
      }

      const finePaise = Math.round(Number(item.fineAmount ?? (item.fine ? item.fine * 100 : 0)));
      const finePaidPaise = Math.round(Number(item.finePaid ?? 0));

      await Loan.create({
        studentId,
        studentName,
        bookId,
        issueDate,
        dueDate,
        returnDate,
        fineAmount: Math.max(0, finePaise),
        finePaid: Math.max(0, finePaidPaise),
        finePaymentStatus:
          finePaise <= 0 ? 'NONE' : finePaidPaise >= finePaise ? 'PAID' : finePaidPaise > 0 ? 'PARTIAL' : 'PENDING',
        status
      });
      summary.loans.imported += 1;
    }

    // 3. Import reservations (accept both 'reservations' and Phase 1 'queue' key)
    const rawReservations = reservations.length > 0 ? reservations : queue;
    for (const item of rawReservations) {
      const studentId = String(item.studentId || '').trim();
      const studentName = String(item.studentName || item.name || '').trim();
      const bookId = String(item.bookId || '').trim().toUpperCase();

      if (!studentId || !studentName || !bookId) {
        summary.reservations.skipped += 1;
        continue;
      }

      const existing = await Reservation.findOne({
        studentId,
        bookId,
        status: 'WAITING',
        isDeleted: false
      });
      if (existing) {
        summary.reservations.skipped += 1;
        continue;
      }

      const waitingCount = await Reservation.countDocuments({
        bookId,
        status: 'WAITING',
        isDeleted: false
      });

      await Reservation.create({
        studentId,
        studentName,
        bookId,
        queuePosition: waitingCount + 1,
        status: 'WAITING'
      });
      summary.reservations.imported += 1;
    }

    await logAudit({
      collection: 'import',
      recordId: 'localStorage',
      action: 'IMPORT',
      oldValue: null,
      newValue: summary
    });

    res.status(200).json({ success: true, data: summary });
  } catch (err) {
    next(err);
  }
};
