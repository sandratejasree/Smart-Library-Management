const mongoose = require('mongoose');

const reservationSchema = new mongoose.Schema(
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
    queuePosition: {
      type: Number,
      required: true,
      min: [1, 'Queue position must be at least 1']
    },
    status: {
      type: String,
      enum: ['WAITING', 'FULFILLED', 'CANCELLED'],
      default: 'WAITING'
    },
    isDeleted: {
      type: Boolean,
      default: false
    }
  },
  { timestamps: true }
);

// Prevent duplicate active reservation for the same student & book
reservationSchema.index(
  { studentId: 1, bookId: 1 },
  {
    unique: true,
    partialFilterExpression: { status: 'WAITING', isDeleted: false }
  }
);

// Query index for FIFO queue lookup
reservationSchema.index({ bookId: 1, status: 1, isDeleted: 1, queuePosition: 1 });

module.exports = mongoose.model('Reservation', reservationSchema);
