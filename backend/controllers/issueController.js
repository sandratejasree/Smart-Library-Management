const Book = require('../models/Book');
const Loan = require('../models/Loan');
const Reservation = require('../models/Reservation');
const AppError = require('../utils/AppError');
const { logAudit } = require('../utils/auditLogger');
const { renumberQueue } = require('./reservationController');
const {
  LOAN_DAYS,
  FINE_PAISE_PER_DAY,
  MAX_ACTIVE_LOANS,
  isValidDate,
  todayISO,
  addDays,
  daysLate,
  formatRupees,
  getStudentPendingFinePaise
} = require('../utils/libraryRules');

exports.getIssues = async (req, res, next) => {
  try {
    const filter = { isDeleted: false };

    if (req.query.studentId && req.query.studentId.trim()) {
      filter.studentId = req.query.studentId.trim();
    }
    if (req.query.bookId && req.query.bookId.trim()) {
      filter.bookId = req.query.bookId.trim().toUpperCase();
    }
    if (req.query.status && req.query.status.trim()) {
      filter.status = req.query.status.trim().toUpperCase();
    }
    if (req.query.search && req.query.search.trim()) {
      const term = req.query.search.trim();
      filter.$or = [
        { studentId: { $regex: term, $options: 'i' } },
        { studentName: { $regex: term, $options: 'i' } },
        { bookId: { $regex: term, $options: 'i' } }
      ];
    }

    const refDate = isValidDate(req.query.date)
      ? req.query.date
      : process.env.DEMO_DATE || todayISO();

    let loans = await Loan.find(filter).sort({ createdAt: -1 }).lean();

    // Enrich with live overdue / fine calculation for active loans
    loans = loans.map((loan) => {
      const isReturned = loan.status === 'RETURNED';
      const overdueDays = isReturned ? 0 : daysLate(loan.dueDate, refDate);
      const currentFinePaise = isReturned ? loan.fineAmount : overdueDays * FINE_PAISE_PER_DAY;
      const pendingFinePaise = isReturned
        ? Math.max(0, (loan.fineAmount || 0) - (loan.finePaid || 0))
        : currentFinePaise;

      return {
        ...loan,
        overdueDays,
        currentFinePaise,
        pendingFinePaise
      };
    });

    if (req.query.overdue === 'true') {
      loans = loans.filter((l) => l.status === 'ISSUED' && l.overdueDays > 0);
    }

    res.status(200).json({ success: true, data: loans });
  } catch (err) {
    next(err);
  }
};

exports.getIssueById = async (req, res, next) => {
  try {
    const loan = await Loan.findOne({ _id: req.params.id, isDeleted: false }).lean();
    if (!loan) {
      return next(new AppError('Loan record not found', 404, 'LOAN_NOT_FOUND'));
    }
    res.status(200).json({ success: true, data: loan });
  } catch (err) {
    next(err);
  }
};

exports.createIssue = async (req, res, next) => {
  let decrementedBookId = null;

  try {
    const { studentId, studentName, bookId, issueDate } = req.body;
    if (!studentId || !studentName || !bookId) {
      return next(
        new AppError('studentId, studentName, and bookId are required', 400, 'VALIDATION_ERROR')
      );
    }

    const cleanStudentId = String(studentId).trim();
    const cleanStudentName = String(studentName).trim();
    const cleanBookId = String(bookId).trim().toUpperCase();
    const cleanIssueDate = issueDate ? String(issueDate).trim() : todayISO();

    if (!isValidDate(cleanIssueDate)) {
      return next(new AppError('issueDate must be in YYYY-MM-DD format', 400, 'VALIDATION_ERROR'));
    }

    const book = await Book.findOne({ bookId: cleanBookId, isDeleted: false });
    if (!book) {
      return next(new AppError('Book not found', 404, 'BOOK_NOT_FOUND'));
    }

    // Rule: Reject if student has any unpaid fine
    const pendingFinePaise = await getStudentPendingFinePaise(cleanStudentId);
    if (pendingFinePaise > 0) {
      return next(
        new AppError(`Pay ${formatRupees(pendingFinePaise)} first`, 409, 'FINE_PENDING')
      );
    }

    // Rule: Cannot issue same book twice while already holding it
    const existingSameBook = await Loan.findOne({
      studentId: cleanStudentId,
      bookId: cleanBookId,
      status: 'ISSUED',
      isDeleted: false
    });
    if (existingSameBook) {
      return next(
        new AppError('That book is already issued to this student', 409, 'DUPLICATE_ISSUE')
      );
    }

    // Rule: Maximum 2 active books per student
    const activeCount = await Loan.countDocuments({
      studentId: cleanStudentId,
      status: 'ISSUED',
      isDeleted: false
    });
    if (activeCount >= MAX_ACTIVE_LOANS) {
      return next(
        new AppError(
          `Student already holds maximum ${MAX_ACTIVE_LOANS} active books`,
          409,
          'MAX_LIMIT_REACHED'
        )
      );
    }

    // Rule 1 (No Double Booking): Atomic conditional decrement on availableCopies
    const updatedBook = await Book.findOneAndUpdate(
      { bookId: cleanBookId, isDeleted: false, availableCopies: { $gt: 0 } },
      { $inc: { availableCopies: -1 } },
      { new: true }
    );

    if (!updatedBook) {
      return next(new AppError('No copies available for this book', 409, 'NO_COPY'));
    }
    decrementedBookId = cleanBookId;

    const dueDate = addDays(cleanIssueDate, LOAN_DAYS);
    const loan = await Loan.create({
      studentId: cleanStudentId,
      studentName: cleanStudentName,
      bookId: cleanBookId,
      issueDate: cleanIssueDate,
      dueDate,
      returnDate: null,
      fineAmount: 0,
      finePaid: 0,
      finePaymentStatus: 'NONE',
      status: 'ISSUED'
    });

    // Clear any waiting reservation for this student & book
    const matchedRes = await Reservation.findOneAndUpdate(
      {
        studentId: cleanStudentId,
        bookId: cleanBookId,
        status: 'WAITING',
        isDeleted: false
      },
      { $set: { status: 'FULFILLED' } },
      { new: true }
    );
    if (matchedRes) {
      await renumberQueue(cleanBookId);
    }

    await logAudit({
      collection: 'loans',
      recordId: loan._id,
      action: 'CREATE',
      oldValue: null,
      newValue: loan.toObject()
    });

    res.status(201).json({ success: true, data: loan });
  } catch (err) {
    // Compensate inventory if decrement happened before a duplicate/validation error
    if (decrementedBookId) {
      await Book.updateOne(
        { bookId: decrementedBookId, isDeleted: false },
        { $inc: { availableCopies: 1 } }
      ).catch(() => {});
    }
    next(err);
  }
};

exports.updateIssue = async (req, res, next) => {
  try {
    const loan = await Loan.findOne({ _id: req.params.id, isDeleted: false });
    if (!loan) {
      return next(new AppError('Loan record not found', 404, 'LOAN_NOT_FOUND'));
    }

    const oldValue = loan.toObject();
    const { studentName, dueDate } = req.body;

    if (studentName !== undefined) {
      if (!String(studentName).trim()) {
        return next(new AppError('studentName cannot be empty', 400, 'VALIDATION_ERROR'));
      }
      loan.studentName = String(studentName).trim();
    }

    if (dueDate !== undefined) {
      if (!isValidDate(dueDate)) {
        return next(new AppError('dueDate must be in YYYY-MM-DD format', 400, 'VALIDATION_ERROR'));
      }
      if (dueDate < loan.issueDate) {
        return next(new AppError('dueDate cannot be before issueDate', 400, 'VALIDATION_ERROR'));
      }
      loan.dueDate = dueDate;
    }

    await loan.save();

    await logAudit({
      collection: 'loans',
      recordId: loan._id,
      action: 'UPDATE',
      oldValue,
      newValue: loan.toObject()
    });

    res.status(200).json({ success: true, data: loan });
  } catch (err) {
    next(err);
  }
};

exports.deleteIssue = async (req, res, next) => {
  try {
    const loan = await Loan.findOne({ _id: req.params.id, isDeleted: false });
    if (!loan) {
      return next(new AppError('Loan record not found', 404, 'LOAN_NOT_FOUND'));
    }

    const oldValue = loan.toObject();
    loan.isDeleted = true;
    await loan.save();

    if (loan.status === 'ISSUED') {
      await Book.updateOne(
        { bookId: loan.bookId, isDeleted: false },
        { $inc: { availableCopies: 1 } }
      );
    }

    await logAudit({
      collection: 'loans',
      recordId: loan._id,
      action: 'DELETE',
      oldValue,
      newValue: loan.toObject()
    });

    res.status(200).json({ success: true, data: loan });
  } catch (err) {
    next(err);
  }
};

exports.returnIssue = async (req, res, next) => {
  try {
    const loan = await Loan.findOne({ _id: req.params.id, isDeleted: false });
    if (!loan) {
      return next(new AppError('Loan record not found', 404, 'LOAN_NOT_FOUND'));
    }
    if (loan.status === 'RETURNED') {
      return next(new AppError('Book is already returned', 409, 'ALREADY_RETURNED'));
    }

    const returnDate = req.body.returnDate ? String(req.body.returnDate).trim() : todayISO();
    if (!isValidDate(returnDate)) {
      return next(new AppError('returnDate must be in YYYY-MM-DD format', 400, 'VALIDATION_ERROR'));
    }
    if (returnDate < loan.issueDate) {
      return next(
        new AppError('Return date cannot be before issue date', 400, 'INVALID_RETURN_DATE')
      );
    }

    const oldValue = loan.toObject();
    const lateDays = daysLate(loan.dueDate, returnDate);
    const fineAmount = lateDays * FINE_PAISE_PER_DAY;

    loan.returnDate = returnDate;
    loan.status = 'RETURNED';
    loan.fineAmount = fineAmount;
    loan.finePaid = 0;
    loan.finePaymentStatus = fineAmount > 0 ? 'PENDING' : 'NONE';
    await loan.save();

    // Restore available copy
    await Book.findOneAndUpdate(
      { bookId: loan.bookId, isDeleted: false },
      { $inc: { availableCopies: 1 } }
    );

    await logAudit({
      collection: 'loans',
      recordId: loan._id,
      action: 'RETURN',
      oldValue,
      newValue: loan.toObject()
    });

    // Auto-issue to first eligible student in reservation queue
    let autoIssuedTo = null;
    let autoDueDate = null;
    let autoIssuedLoan = null;

    const waitingQueue = await Reservation.find({
      bookId: loan.bookId,
      status: 'WAITING',
      isDeleted: false
    }).sort({ queuePosition: 1, createdAt: 1 });

    for (const reservation of waitingQueue) {
      const pendingFine = await getStudentPendingFinePaise(reservation.studentId);
      if (pendingFine > 0) continue;

      const activeCount = await Loan.countDocuments({
        studentId: reservation.studentId,
        status: 'ISSUED',
        isDeleted: false
      });
      if (activeCount >= MAX_ACTIVE_LOANS) continue;

      const alreadyHasBook = await Loan.findOne({
        studentId: reservation.studentId,
        bookId: loan.bookId,
        status: 'ISSUED',
        isDeleted: false
      });
      if (alreadyHasBook) continue;

      // Concurrency-safe copy reservation for auto-issue
      const claimedBook = await Book.findOneAndUpdate(
        { bookId: loan.bookId, isDeleted: false, availableCopies: { $gt: 0 } },
        { $inc: { availableCopies: -1 } },
        { new: true }
      );
      if (!claimedBook) break;

      try {
        const nextDueDate = addDays(returnDate, LOAN_DAYS);
        autoIssuedLoan = await Loan.create({
          studentId: reservation.studentId,
          studentName: reservation.studentName,
          bookId: loan.bookId,
          issueDate: returnDate,
          dueDate: nextDueDate,
          returnDate: null,
          fineAmount: 0,
          finePaid: 0,
          finePaymentStatus: 'NONE',
          status: 'ISSUED',
          autoIssued: true
        });

        const oldRes = reservation.toObject();
        reservation.status = 'FULFILLED';
        await reservation.save();
        await renumberQueue(loan.bookId);

        await logAudit({
          collection: 'loans',
          recordId: autoIssuedLoan._id,
          action: 'AUTO_ISSUE',
          oldValue: oldRes,
          newValue: autoIssuedLoan.toObject()
        });

        autoIssuedTo = reservation.studentId;
        autoDueDate = nextDueDate;
        break;
      } catch (autoErr) {
        await Book.updateOne(
          { bookId: loan.bookId, isDeleted: false },
          { $inc: { availableCopies: 1 } }
        ).catch(() => {});
      }
    }

    const responseData = {
      loan,
      finePaise: fineAmount,
      fineRupees: formatRupees(fineAmount)
    };
    if (autoIssuedTo) {
      responseData.autoIssuedTo = autoIssuedTo;
      responseData.dueDate = autoDueDate;
      responseData.autoIssuedLoan = autoIssuedLoan;
    }

    res.status(200).json({ success: true, data: responseData });
  } catch (err) {
    next(err);
  }
};

exports.payFine = async (req, res, next) => {
  try {
    const loan = await Loan.findOne({ _id: req.params.id, isDeleted: false });
    if (!loan) {
      return next(new AppError('Loan record not found', 404, 'LOAN_NOT_FOUND'));
    }

    const pendingPaise = Math.max(0, (loan.fineAmount || 0) - (loan.finePaid || 0));
    if (pendingPaise <= 0) {
      return next(new AppError('No pending fine for this loan', 409, 'NO_PENDING_FINE'));
    }

    let payPaise = pendingPaise;
    if (req.body.amount !== undefined) {
      const rupees = Number(req.body.amount);
      if (Number.isNaN(rupees) || rupees <= 0) {
        return next(new AppError('Payment amount must be greater than 0', 400, 'VALIDATION_ERROR'));
      }
      payPaise = Math.round(rupees * 100);
      if (payPaise > pendingPaise) {
        return next(
          new AppError(
            `Payment exceeds pending fine (${formatRupees(pendingPaise)})`,
            400,
            'VALIDATION_ERROR'
          )
        );
      }
    }

    const oldValue = loan.toObject();
    loan.finePaid = (loan.finePaid || 0) + payPaise;
    loan.finePaymentStatus = loan.finePaid >= loan.fineAmount ? 'PAID' : 'PARTIAL';
    await loan.save();

    await logAudit({
      collection: 'loans',
      recordId: loan._id,
      action: 'PAY_FINE',
      oldValue,
      newValue: loan.toObject()
    });

    res.status(200).json({
      success: true,
      data: {
        loan,
        paidPaise: payPaise,
        pendingPaise: Math.max(0, loan.fineAmount - loan.finePaid)
      }
    });
  } catch (err) {
    next(err);
  }
};
