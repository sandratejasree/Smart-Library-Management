const mongoose = require('mongoose');
const Book = require('../models/Book');
const Loan = require('../models/Loan');
const AppError = require('../utils/AppError');
const { logAudit } = require('../utils/auditLogger');

async function findBookByParam(idParam) {
  const query = mongoose.Types.ObjectId.isValid(idParam)
    ? { $or: [{ _id: idParam }, { bookId: idParam.toUpperCase() }], isDeleted: false }
    : { bookId: idParam.toUpperCase(), isDeleted: false };
  return Book.findOne(query);
}

exports.getBooks = async (req, res, next) => {
  try {
    const filter = { isDeleted: false };
    if (req.query.search && req.query.search.trim()) {
      const term = req.query.search.trim();
      filter.$or = [
        { bookId: { $regex: term, $options: 'i' } },
        { title: { $regex: term, $options: 'i' } }
      ];
    }
    const books = await Book.find(filter).sort({ bookId: 1 }).lean();
    res.status(200).json({ success: true, data: books });
  } catch (err) {
    next(err);
  }
};

exports.getBookById = async (req, res, next) => {
  try {
    const book = await findBookByParam(req.params.id);
    if (!book) {
      return next(new AppError('Book not found', 404, 'BOOK_NOT_FOUND'));
    }
    res.status(200).json({ success: true, data: book });
  } catch (err) {
    next(err);
  }
};

exports.createBook = async (req, res, next) => {
  try {
    const { bookId, title, totalCopies, availableCopies } = req.body;
    if (!bookId || !title || totalCopies === undefined) {
      return next(new AppError('bookId, title, and totalCopies are required', 400, 'VALIDATION_ERROR'));
    }

    const total = Number(totalCopies);
    const avail = availableCopies !== undefined ? Number(availableCopies) : total;
    if (!Number.isInteger(total) || total < 1) {
      return next(new AppError('totalCopies must be an integer >= 1', 400, 'VALIDATION_ERROR'));
    }
    if (!Number.isInteger(avail) || avail < 0 || avail > total) {
      return next(new AppError('availableCopies must be between 0 and totalCopies', 400, 'VALIDATION_ERROR'));
    }

    const book = await Book.create({
      bookId: String(bookId).trim().toUpperCase(),
      title: String(title).trim(),
      totalCopies: total,
      availableCopies: avail
    });

    await logAudit({
      collection: 'books',
      recordId: book._id,
      action: 'CREATE',
      oldValue: null,
      newValue: book.toObject()
    });

    res.status(201).json({ success: true, data: book });
  } catch (err) {
    next(err);
  }
};

exports.updateBook = async (req, res, next) => {
  try {
    const book = await findBookByParam(req.params.id);
    if (!book) {
      return next(new AppError('Book not found', 404, 'BOOK_NOT_FOUND'));
    }

    const oldValue = book.toObject();
    const { title, totalCopies } = req.body;

    if (title !== undefined) {
      if (!String(title).trim()) {
        return next(new AppError('Title cannot be empty', 400, 'VALIDATION_ERROR'));
      }
      book.title = String(title).trim();
    }

    if (totalCopies !== undefined) {
      const newTotal = Number(totalCopies);
      if (!Number.isInteger(newTotal) || newTotal < 1) {
        return next(new AppError('totalCopies must be an integer >= 1', 400, 'VALIDATION_ERROR'));
      }
      const activeIssued = await Loan.countDocuments({
        bookId: book.bookId,
        status: 'ISSUED',
        isDeleted: false
      });
      if (newTotal < activeIssued) {
        return next(
          new AppError(
            `Cannot reduce totalCopies below currently issued count (${activeIssued})`,
            409,
            'CONFLICT'
          )
        );
      }
      book.totalCopies = newTotal;
      book.availableCopies = newTotal - activeIssued;
    }

    await book.save();

    await logAudit({
      collection: 'books',
      recordId: book._id,
      action: 'UPDATE',
      oldValue,
      newValue: book.toObject()
    });

    res.status(200).json({ success: true, data: book });
  } catch (err) {
    next(err);
  }
};

exports.deleteBook = async (req, res, next) => {
  try {
    const book = await findBookByParam(req.params.id);
    if (!book) {
      return next(new AppError('Book not found', 404, 'BOOK_NOT_FOUND'));
    }

    const activeIssued = await Loan.countDocuments({
      bookId: book.bookId,
      status: 'ISSUED',
      isDeleted: false
    });
    if (activeIssued > 0) {
      return next(
        new AppError('Cannot delete a book that has active issued copies', 409, 'BOOK_IN_USE')
      );
    }

    const oldValue = book.toObject();
    book.isDeleted = true;
    await book.save();

    await logAudit({
      collection: 'books',
      recordId: book._id,
      action: 'DELETE',
      oldValue,
      newValue: book.toObject()
    });

    res.status(200).json({ success: true, data: book });
  } catch (err) {
    next(err);
  }
};
