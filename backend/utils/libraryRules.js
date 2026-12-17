const Loan = require('../models/Loan');

const LOAN_DAYS = 7;
const FINE_PAISE_PER_DAY = 200; // ₹2 per day = 200 paise
const MAX_ACTIVE_LOANS = 2;
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function isValidDate(dateStr) {
  if (typeof dateStr !== 'string' || !DATE_REGEX.test(dateStr)) return false;
  const d = new Date(dateStr + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === dateStr;
}

function todayISO() {
  return new Date().toISOString().slice(0, 10);
}

function addDays(dateStr, days) {
  const d = new Date(dateStr + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function daysLate(dueDateStr, endDateStr) {
  const end = new Date(endDateStr + 'T00:00:00Z');
  const due = new Date(dueDateStr + 'T00:00:00Z');
  return Math.max(0, Math.floor((end - due) / 86400000));
}

function paiseToRupees(paise) {
  return Number((paise / 100).toFixed(2));
}

function formatRupees(paise) {
  const val = paise / 100;
  return Number.isInteger(val) ? `₹${val}` : `₹${val.toFixed(2)}`;
}

async function getStudentPendingFinePaise(studentId) {
  const loans = await Loan.find({
    studentId,
    isDeleted: false,
    fineAmount: { $gt: 0 }
  }).lean();

  return loans.reduce((sum, loan) => {
    const unpaid = Math.max(0, (loan.fineAmount || 0) - (loan.finePaid || 0));
    return sum + unpaid;
  }, 0);
}

module.exports = {
  LOAN_DAYS,
  FINE_PAISE_PER_DAY,
  MAX_ACTIVE_LOANS,
  isValidDate,
  todayISO,
  addDays,
  daysLate,
  paiseToRupees,
  formatRupees,
  getStudentPendingFinePaise
};
