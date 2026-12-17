const mongoose = require('mongoose');

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const loanSchema = new mongoose.Schema(
  {
    studentId: {
      type: String,
      required: [true, 'Student ID is required'],
      trim: true
    },
    studentName: {
      type: String,
      required: [true, 'Student name is required'],
      trim: true
    },
    bookId: {
      type: String,
      required: [true, 'Book ID is required'],
      trim: true,
      uppercase: true
    },
    issueDate: {
      type: String,
      required: [true, 'Issue date is required'],
      match: [DATE_REGEX, 'Issue date must be in YYYY-MM-DD format']
    },
    dueDate: {
      type: String,
      required: [true, 'Due date is required'],
      match: [DATE_REGEX, 'Due date must be in YYYY-MM-DD format']
    },
    returnDate: {
      type: String,
      default: null,
      validate: {
        validator: (v) => v === null || DATE_REGEX.test(v),
        message: 'Return date must be in YYYY-MM-DD format'
      }
    },
    // Money stored internally as integer paise (₹1 = 100 paise)
    fineAmount: {
      type: Number,
      default: 0,
      min: [0, 'Fine amount cannot be negative']
    },
    finePaid: {
      type: Number,
      default: 0,
      min: [0, 'Fine paid cannot be negative']
    },
    finePaymentStatus: {
      type: String,
      enum: ['NONE', 'PENDING', 'PARTIAL', 'PAID'],
      default: 'NONE'
    },
    status: {
      type: String,
      enum: ['ISSUED', 'RETURNED'],
      default: 'ISSUED'
    },
    autoIssued: {
      type: Boolean,
      default: false
    },
    isDeleted: {
      type: Boolean,
      default: false
    }
  },
  { timestamps: true }
);

// Prevent duplicate active loan of the same book for the same student (even under concurrency)
loanSchema.index(
  { studentId: 1, bookId: 1 },
  {
    unique: true,
    partialFilterExpression: { status: 'ISSUED', isDeleted: false }
  }
);

// Query performance indexes
loanSchema.index({ studentId: 1, isDeleted: 1 });
loanSchema.index({ bookId: 1, isDeleted: 1 });
loanSchema.index({ status: 1, isDeleted: 1, dueDate: 1 });

module.exports = mongoose.model('Loan', loanSchema);
