require('dotenv').config();
const mongoose = require('mongoose');
const connectDB = require('../config/db');
const Book = require('../models/Book');
const Loan = require('../models/Loan');
const Reservation = require('../models/Reservation');
const AuditLog = require('../models/AuditLog');
const IdempotencyKey = require('../models/IdempotencyKey');

async function seed() {
  await connectDB();

  // Clear existing collections for a clean, repeatable demo reset
  await Promise.all([
    Book.deleteMany({}),
    Loan.deleteMany({}),
    Reservation.deleteMany({}),
    AuditLog.deleteMany({}),
    IdempotencyKey.deleteMany({})
  ]);

  // Ensure indexes are synced
  await Promise.all([
    Book.syncIndexes(),
    Loan.syncIndexes(),
    Reservation.syncIndexes(),
    AuditLog.syncIndexes(),
    IdempotencyKey.syncIndexes()
  ]);

  // 1. Official 3 Books
  const books = await Book.insertMany([
    { bookId: 'B101', title: 'Java Programming', totalCopies: 2, availableCopies: 0 },
    { bookId: 'B102', title: 'Data Structures', totalCopies: 1, availableCopies: 1 },
    { bookId: 'B103', title: 'Web Development', totalCopies: 2, availableCopies: 1 }
  ]);

  // 2. Historical & Active Loans matching Sir's Official Scenario (Demo Date: 2026-12-15)
  const loans = await Loan.insertMany([
    // Returned on time (triggered auto-issue to Sneha on 2026-12-08)
    {
      studentId: '102',
      studentName: 'Priya',
      bookId: 'B101',
      issueDate: '2026-12-01',
      dueDate: '2026-12-08',
      returnDate: '2026-12-08',
      fineAmount: 0,
      finePaid: 0,
      finePaymentStatus: 'NONE',
      status: 'RETURNED',
      autoIssued: false
    },
    // Rahul's previous returned loan with ₹8 fine that was paid on 2026-12-14 (Fine Collected = ₹8)
    {
      studentId: '103',
      studentName: 'Rahul',
      bookId: 'B102',
      issueDate: '2026-12-02',
      dueDate: '2026-12-09',
      returnDate: '2026-12-13',
      fineAmount: 800,
      finePaid: 800,
      finePaymentStatus: 'PAID',
      status: 'RETURNED',
      autoIssued: false
    },
    // Arjun's active overdue loan on B101 (4 days late on 2026-12-15 => ₹8 Fine Pending)
    {
      studentId: '101',
      studentName: 'Arjun',
      bookId: 'B101',
      issueDate: '2026-12-04',
      dueDate: '2026-12-11',
      returnDate: null,
      fineAmount: 0,
      finePaid: 0,
      finePaymentStatus: 'NONE',
      status: 'ISSUED',
      autoIssued: false
    },
    // Sneha's auto-issued loan on B101 (Due 15-Dec-2026, Fine ₹0)
    {
      studentId: '104',
      studentName: 'Sneha',
      bookId: 'B101',
      issueDate: '2026-12-08',
      dueDate: '2026-12-15',
      returnDate: null,
      fineAmount: 0,
      finePaid: 0,
      finePaymentStatus: 'NONE',
      status: 'ISSUED',
      autoIssued: true
    },
    // Rahul's active loan on B103 after paying ₹8 fine on 2026-12-14 (Due 21-Dec-2026)
    {
      studentId: '103',
      studentName: 'Rahul',
      bookId: 'B103',
      issueDate: '2026-12-14',
      dueDate: '2026-12-21',
      returnDate: null,
      fineAmount: 0,
      finePaid: 0,
      finePaymentStatus: 'NONE',
      status: 'ISSUED',
      autoIssued: false
    }
  ]);

  // 3. Reservations (Sneha fulfilled via auto-issue, Kiran waiting in queue for B101)
  const reservations = await Reservation.insertMany([
    {
      studentId: '104',
      studentName: 'Sneha',
      bookId: 'B101',
      queuePosition: 1,
      status: 'FULFILLED'
    },
    {
      studentId: '105',
      studentName: 'Kiran',
      bookId: 'B101',
      queuePosition: 1,
      status: 'WAITING'
    }
  ]);

  // 4. Audit Logs for seeded events
  await AuditLog.insertMany([
    {
      collection: 'books',
      recordId: String(books[0]._id),
      action: 'CREATE',
      oldValue: null,
      newValue: { bookId: 'B101', title: 'Java Programming', totalCopies: 2 },
      time: new Date('2026-12-01T09:00:00Z')
    },
    {
      collection: 'loans',
      recordId: String(loans[1]._id),
      action: 'PAY_FINE',
      oldValue: { fineAmount: 800, finePaid: 0, finePaymentStatus: 'PENDING' },
      newValue: { fineAmount: 800, finePaid: 800, finePaymentStatus: 'PAID' },
      time: new Date('2026-12-14T10:00:00Z')
    },
    {
      collection: 'loans',
      recordId: String(loans[3]._id),
      action: 'AUTO_ISSUE',
      oldValue: { reservationId: String(reservations[0]._id), status: 'WAITING' },
      newValue: { studentId: '104', studentName: 'Sneha', bookId: 'B101', dueDate: '2026-12-15' },
      time: new Date('2026-12-08T11:30:00Z')
    },
    {
      collection: 'loans',
      recordId: String(loans[4]._id),
      action: 'CREATE',
      oldValue: null,
      newValue: { studentId: '103', studentName: 'Rahul', bookId: 'B103', dueDate: '2026-12-21' },
      time: new Date('2026-12-14T10:05:00Z')
    }
  ]);

  console.log('Seed completed successfully (Official Demo Date: 2026-12-15):');
  console.log(`- Books: ${books.length}`);
  console.log(`- Loans: ${loans.length} (3 active, 2 returned)`);
  console.log(`- Reservations: ${reservations.length} (1 waiting, 1 fulfilled)`);

  await mongoose.disconnect();
}

seed().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
