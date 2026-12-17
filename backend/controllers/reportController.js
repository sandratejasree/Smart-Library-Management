const Book = require('../models/Book');
const Loan = require('../models/Loan');
const Reservation = require('../models/Reservation');
const {
  FINE_PAISE_PER_DAY,
  isValidDate,
  todayISO,
  daysLate,
  paiseToRupees
} = require('../utils/libraryRules');

exports.getReports = async (req, res, next) => {
  try {
    const refDate = isValidDate(req.query.date)
      ? req.query.date
      : process.env.DEMO_DATE || todayISO();

    // Aggregation 1: Book titles, total copies, available copies
    const [bookAgg] = await Book.aggregate([
      { $match: { isDeleted: false } },
      {
        $group: {
          _id: null,
          bookTitles: { $sum: 1 },
          totalCopies: { $sum: '$totalCopies' },
          availableCopies: { $sum: '$availableCopies' }
        }
      }
    ]);

    // Aggregation 2: Loan counts, collected fines, unpaid returned fines, average fine
    const [loanAgg] = await Loan.aggregate([
      { $match: { isDeleted: false } },
      {
        $group: {
          _id: null,
          totalLoans: { $sum: 1 },
          currentlyIssued: {
            $sum: { $cond: [{ $eq: ['$status', 'ISSUED'] }, 1, 0] }
          },
          returnedLoans: {
            $sum: { $cond: [{ $eq: ['$status', 'RETURNED'] }, 1, 0] }
          },
          fineCollectedPaise: { $sum: { $ifNull: ['$finePaid', 0] } },
          returnedPendingFinePaise: {
            $sum: {
              $max: [0, { $subtract: [{ $ifNull: ['$fineAmount', 0] }, { $ifNull: ['$finePaid', 0] }] }]
            }
          },
          avgReturnedFinePaise: {
            $avg: {
              $cond: [{ $eq: ['$status', 'RETURNED'] }, { $ifNull: ['$fineAmount', 0] }, null]
            }
          }
        }
      }
    ]);

    // Aggregation 3: Overdue active loans using refDate
    const activeLoans = await Loan.find({ status: 'ISSUED', isDeleted: false }).lean();
    let overdueCount = 0;
    let activeOverdueFinePaise = 0;

    for (const loan of activeLoans) {
      const lateDays = daysLate(loan.dueDate, refDate);
      if (lateDays > 0) {
        overdueCount += 1;
        activeOverdueFinePaise += lateDays * FINE_PAISE_PER_DAY;
      }
    }

    // Aggregation 4: Waiting reservations count
    const [reservationAgg] = await Reservation.aggregate([
      { $match: { isDeleted: false, status: 'WAITING' } },
      { $group: { _id: null, waitingCount: { $sum: 1 } } }
    ]);

    const fineCollectedPaise = loanAgg ? loanAgg.fineCollectedPaise : 0;
    const returnedPendingFinePaise = loanAgg ? loanAgg.returnedPendingFinePaise : 0;
    const finePendingPaise = returnedPendingFinePaise + activeOverdueFinePaise;

    res.status(200).json({
      success: true,
      data: {
        referenceDate: refDate,
        bookTitles: bookAgg ? bookAgg.bookTitles : 0,
        totalCopies: bookAgg ? bookAgg.totalCopies : 0,
        availableCopies: bookAgg ? bookAgg.availableCopies : 0,
        currentlyIssued: loanAgg ? loanAgg.currentlyIssued : 0,
        totalLoans: loanAgg ? loanAgg.totalLoans : 0,
        returnedLoans: loanAgg ? loanAgg.returnedLoans : 0,
        overdueCount,
        waitingReservations: reservationAgg ? reservationAgg.waitingCount : 0,
        fineCollectedPaise,
        finePendingPaise,
        fineCollectedRupees: paiseToRupees(fineCollectedPaise),
        finePendingRupees: paiseToRupees(finePendingPaise),
        averageReturnedFineRupees: loanAgg && loanAgg.avgReturnedFinePaise
          ? paiseToRupees(Math.round(loanAgg.avgReturnedFinePaise))
          : 0
      }
    });
  } catch (err) {
    next(err);
  }
};
