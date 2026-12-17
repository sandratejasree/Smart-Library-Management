const API_BASE = window.location.port === '5000' ? '/api/v1' : 'http://localhost:5000/api/v1';

const state = {
  books: [],
  loans: [],
  reservations: [],
  overdue: [],
  reports: null,
  auditLogs: [],
  loading: false
};

const $ = (id) => document.getElementById(id);
const todayISO = () => new Date().toLocaleDateString('en-CA');

function fmtDate(d) {
  return d
    ? new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', {
        day: '2-digit',
        month: 'short',
        year: 'numeric'
      })
    : '—';
}

function fmtRupees(paise) {
  const val = (paise || 0) / 100;
  return Number.isInteger(val) ? `₹${val}` : `₹${val.toFixed(2)}`;
}

function say(text, ok) {
  const el = $('notice');
  el.className = 'alert ' + (ok ? 'alert-success' : 'alert-danger');
  el.textContent = text;
  el.classList.remove('d-none');
}

function clearNotice() {
  $('notice').classList.add('d-none');
}

function rowEmpty(n) {
  return `<tr><td colspan="${n}" class="text-center text-secondary py-4">No records found</td></tr>`;
}

async function apiFetch(path, options = {}) {
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  const res = await fetch(`${API_BASE}${path}`, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) {
    const msg = data?.error?.message || `Request failed (${res.status})`;
    const err = new Error(msg);
    err.code = data?.error?.code;
    err.status = res.status;
    throw err;
  }
  return data.data;
}

function newIdempotencyKey(prefix = 'ui') {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

async function loadAllData() {
  const refDate = $('today').value || todayISO();
  const searchTerm = $('searchInput').value.trim();
  const auditFilter = $('auditFilterInput').value.trim();

  try {
    const [books, loans, reservations, overdue, reports, auditLogs] = await Promise.all([
      apiFetch('/books'),
      apiFetch(`/issues?date=${encodeURIComponent(refDate)}${searchTerm ? `&search=${encodeURIComponent(searchTerm)}` : ''}`),
      apiFetch('/reservations'),
      apiFetch(`/issues?overdue=true&date=${encodeURIComponent(refDate)}`),
      apiFetch(`/reports?date=${encodeURIComponent(refDate)}`),
      apiFetch(`/auditlogs${auditFilter ? `?recordId=${encodeURIComponent(auditFilter)}` : ''}`)
    ]);

    state.books = books;
    state.loans = loans;
    state.reservations = reservations;
    state.overdue = overdue;
    state.reports = reports;
    state.auditLogs = auditLogs;

    fillSelects();
    render();
  } catch (err) {
    say(`Failed to connect to backend: ${err.message}`, false);
  }
}

function fillSelects() {
  const options =
    state.books.length > 0
      ? state.books.map((b) => `<option value="${b.bookId}">${b.bookId} — ${b.title}</option>`).join('')
      : '<option value="">No books available</option>';

  ['issueBook', 'returnBook', 'reserveBook'].forEach((id) => {
    const select = $(id);
    const prev = select.value;
    select.innerHTML = options;
    if (prev && state.books.some((b) => b.bookId === prev)) {
      select.value = prev;
    }
  });
}

function render() {
  const r = state.reports || {};

  // Dashboard summary cards (from MongoDB aggregation)
  $('totalTitles').textContent = r.bookTitles ?? 0;
  $('availableBooks').textContent = r.availableCopies ?? 0;
  $('issuedBooks').textContent = r.currentlyIssued ?? 0;
  $('overdueCount').textContent = r.overdueCount ?? 0;
  $('dashboardSummaryMeta').textContent = `${r.bookTitles ?? 0} titles · ${r.totalCopies ?? 0} total copies · Fine Collected ${fmtRupees(r.fineCollectedPaise)} · Fine Pending ${fmtRupees(r.finePendingPaise)}`;

  // Reports cards
  $('fineCollected').textContent = fmtRupees(r.fineCollectedPaise);
  $('finePending').textContent = fmtRupees(r.finePendingPaise);
  $('reportTotalCopies').textContent = r.totalCopies ?? 0;

  // Pills
  $('overduePill').textContent = `${state.overdue.length} overdue`;
  $('queueCount').textContent = `${state.reservations.length} waiting`;

  // Dashboard & Books tables
  const dashBookHTML =
    state.books
      .map(
        (b) => `<tr>
          <td><b>${b.bookId}</b></td>
          <td>${b.title}</td>
          <td>${b.totalCopies}</td>
          <td>${b.availableCopies}</td>
          <td><span class="pill ${b.availableCopies > 0 ? '' : 'danger'}">${b.availableCopies > 0 ? 'Available' : 'All Issued'}</span></td>
        </tr>`
      )
      .join('') || rowEmpty(5);
  $('dashboardBooks').innerHTML = dashBookHTML;

  const bookRowsHTML =
    state.books
      .map(
        (b) => `<tr>
          <td><b>${b.bookId}</b></td>
          <td>${b.title}</td>
          <td>${b.totalCopies}</td>
          <td>${b.availableCopies}</td>
          <td><span class="pill ${b.availableCopies > 0 ? '' : 'danger'}">${b.availableCopies > 0 ? 'Available' : 'All Issued'}</span></td>
          <td><button class="btn btn-sm btn-outline-danger" onclick="deleteBook('${b._id}', '${b.bookId}')">Delete</button></td>
        </tr>`
      )
      .join('') || rowEmpty(6);
  $('bookRows').innerHTML = bookRowsHTML;

  // Loans table
  $('loanRows').innerHTML =
    state.loans
      .map((l) => {
        const statusBadge =
          l.status === 'RETURNED'
            ? '<span class="pill">Returned</span>'
            : l.autoIssued
              ? '<span class="pill">Auto-issued</span>'
              : '<span class="pill">Issued</span>';

        const pendingPaise = l.pendingFinePaise || 0;
        let actionCell = '—';
        if (l.status === 'RETURNED' && pendingPaise > 0) {
          actionCell = `<button class="btn btn-sm btn-warning" onclick="payLoanFine('${l._id}')">Pay ${fmtRupees(pendingPaise)}</button>`;
        } else if (l.fineAmount > 0 && l.finePaymentStatus === 'PAID') {
          actionCell = `<span class="text-success fw-semibold">${fmtRupees(l.fineAmount)} Paid</span>`;
        } else if (l.status === 'ISSUED' && l.overdueDays > 0) {
          actionCell = `<span class="text-danger fw-semibold">${fmtRupees(l.currentFinePaise)} (${l.overdueDays}d late)</span>`;
        }

        return `<tr>
          <td>${l.studentName} (${l.studentId})</td>
          <td>${l.bookId}</td>
          <td>${fmtDate(l.issueDate)}</td>
          <td>${fmtDate(l.dueDate)}</td>
          <td>${fmtDate(l.returnDate)}</td>
          <td>${statusBadge}</td>
          <td>${actionCell}</td>
        </tr>`;
      })
      .join('') || rowEmpty(7);

  // Overdue table
  $('overdueRows').innerHTML =
    state.overdue
      .map(
        (l) => `<tr>
          <td>${l.studentName} (${l.studentId})</td>
          <td>${l.bookId}</td>
          <td>${fmtDate(l.dueDate)}</td>
          <td>${l.overdueDays}</td>
          <td>${fmtRupees(l.currentFinePaise)}</td>
        </tr>`
      )
      .join('') || rowEmpty(5);

  // Reservations queue
  $('queueRows').innerHTML =
    state.reservations
      .map(
        (q) => `<tr>
          <td>${q.queuePosition}</td>
          <td>${q.studentId}</td>
          <td>${q.studentName}</td>
          <td>${q.bookId}</td>
          <td><button class="btn btn-sm btn-outline-danger" onclick="cancelReservation('${q._id}')">Cancel</button></td>
        </tr>`
      )
      .join('') || rowEmpty(5);

  // Search table
  $('searchRows').innerHTML =
    state.loans
      .map(
        (l) => `<tr>
          <td>${l.studentName} (${l.studentId})</td>
          <td>${l.bookId}</td>
          <td>${fmtDate(l.issueDate)}</td>
          <td>${fmtDate(l.dueDate)}</td>
          <td>${fmtDate(l.returnDate)}</td>
          <td>${l.status === 'RETURNED' ? 'Returned' : l.autoIssued ? 'Auto-issued' : 'Issued'}</td>
        </tr>`
      )
      .join('') || rowEmpty(6);

  // Audit logs
  $('auditRows').innerHTML =
    state.auditLogs
      .map(
        (a) =>
          `<div><b>[${a.action}]</b> ${a.collection} · <code>${a.recordId}</code> <span class="muted">${new Date(a.time).toLocaleString()}</span></div>`
      )
      .join('') || '<div class="text-secondary py-3">No audit events recorded yet.</div>';
}

// Global action handlers for inline buttons
window.deleteBook = async (id, bookId) => {
  if (!confirm(`Soft-delete book ${bookId}?`)) return;
  try {
    await apiFetch(`/books/${id}`, { method: 'DELETE' });
    await loadAllData();
    say(`Book ${bookId} soft-deleted.`, true);
  } catch (err) {
    say(err.message, false);
  }
};

window.payLoanFine = async (loanId) => {
  try {
    const result = await apiFetch(`/issues/${loanId}/pay-fine`, {
      method: 'POST',
      headers: { 'Idempotency-Key': newIdempotencyKey('pay') },
      body: JSON.stringify({})
    });
    await loadAllData();
    say(`Fine paid successfully (${fmtRupees(result.paidPaise)}).`, true);
  } catch (err) {
    say(err.message, false);
  }
};

window.cancelReservation = async (resId) => {
  try {
    await apiFetch(`/reservations/${resId}`, { method: 'DELETE' });
    await loadAllData();
    say('Reservation cancelled.', true);
  } catch (err) {
    say(err.message, false);
  }
};

// Navigation
$('navigation').addEventListener('click', (e) => {
  const a = e.target.closest('a[data-page]');
  if (!a) return;
  showPage(a.dataset.page);
});

function showPage(id) {
  document.querySelectorAll('.page').forEach((p) => p.classList.toggle('active', p.id === id));
  document
    .querySelectorAll('#navigation a')
    .forEach((a) => a.classList.toggle('active', a.dataset.page === id));
  $('pageTitle').textContent = document
    .querySelector(`#navigation a[data-page="${id}"]`)
    .textContent.trim();
  clearNotice();
  window.scrollTo(0, 0);
}

document.querySelectorAll('[data-goto]').forEach((b) =>
  b.addEventListener('click', () => showPage(b.dataset.goto))
);

// Add Book Form
$('addBookForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const book = await apiFetch('/books', {
      method: 'POST',
      headers: { 'Idempotency-Key': newIdempotencyKey('book') },
      body: JSON.stringify({
        bookId: $('newBookId').value.trim(),
        title: $('newBookTitle').value.trim(),
        totalCopies: Number($('newBookCopies').value)
      })
    });
    e.target.reset();
    $('newBookCopies').value = 1;
    await loadAllData();
    say(`Book ${book.bookId} — ${book.title} added.`, true);
  } catch (err) {
    say(err.message, false);
  }
});

// Issue Book Form
$('issueForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const studentId = $('studentId').value.trim();
  const studentName = $('studentName').value.trim();
  const bookId = $('issueBook').value;
  const issueDate = $('issueDate').value;

  if (!/^\d+$/.test(studentId) || !/^[A-Za-z .]+$/.test(studentName)) {
    say('Enter a numeric student ID and a valid name.', false);
    return;
  }

  try {
    const loan = await apiFetch('/issues', {
      method: 'POST',
      headers: { 'Idempotency-Key': newIdempotencyKey('issue') },
      body: JSON.stringify({ studentId, studentName, bookId, issueDate })
    });
    e.target.reset();
    $('issueDate').value = $('today').value;
    await loadAllData();
    say(`Book ${loan.bookId} issued to ${loan.studentName}. Due date: ${fmtDate(loan.dueDate)}`, true);
  } catch (err) {
    say(err.message, false);
  }
});

// Return Book Form
$('returnForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const studentId = $('returnId').value.trim();
  const bookId = $('returnBook').value;
  const returnDate = $('returnDate').value;

  const activeLoan = state.loans.find(
    (l) => l.studentId === studentId && l.bookId === bookId && l.status === 'ISSUED'
  );
  if (!activeLoan) {
    say('No active loan found for this student and book.', false);
    return;
  }

  try {
    const res = await apiFetch(`/issues/${activeLoan._id}/return`, {
      method: 'PATCH',
      body: JSON.stringify({ returnDate })
    });
    e.target.reset();
    $('returnDate').value = $('today').value;
    await loadAllData();
    let msg = `Returned successfully. Fine: ${res.fineRupees}`;
    if (res.autoIssuedTo) {
      msg += ` Auto-issued to Student ${res.autoIssuedTo} (Due ${fmtDate(res.dueDate)}).`;
    }
    say(msg, true);
  } catch (err) {
    say(err.message, false);
  }
});

// Reserve Book Form
$('reserveForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const resv = await apiFetch('/reservations', {
      method: 'POST',
      headers: { 'Idempotency-Key': newIdempotencyKey('reserve') },
      body: JSON.stringify({
        studentId: $('reserveId').value.trim(),
        studentName: $('reserveName').value.trim(),
        bookId: $('reserveBook').value
      })
    });
    e.target.reset();
    await loadAllData();
    say(`Reservation added at queue position #${resv.queuePosition}.`, true);
  } catch (err) {
    say(err.message, false);
  }
});

// Date / Search / Audit Filter listeners
$('today').addEventListener('change', loadAllData);

let searchTimer;
$('searchInput').addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(loadAllData, 200);
});

let auditTimer;
$('auditFilterInput').addEventListener('input', () => {
  clearTimeout(auditTimer);
  auditTimer = setTimeout(loadAllData, 200);
});

// LocalStorage Migration Button
$('migrateBtn').addEventListener('click', async () => {
  const loans = JSON.parse(localStorage.getItem('loans') || '[]');
  const queue = JSON.parse(localStorage.getItem('queue') || '[]');
  if (loans.length === 0 && queue.length === 0) {
    say('No Phase 1 LocalStorage records found in this browser.', false);
    return;
  }

  try {
    const result = await apiFetch('/import', {
      method: 'POST',
      headers: { 'Idempotency-Key': newIdempotencyKey('import') },
      body: JSON.stringify({ books: [], loans, queue })
    });
    await loadAllData();
    say(
      `Migration complete: ${result.loans.imported} loans imported (${result.loans.skipped} skipped), ${result.reservations.imported} reservations imported (${result.reservations.skipped} skipped).`,
      true
    );
  } catch (err) {
    say(err.message, false);
  }
});

$('refreshBtn').addEventListener('click', loadAllData);

// Initialize on load
(async function init() {
  let defaultDate = todayISO();
  try {
    const health = await apiFetch('/health');
    if (health && health.demoDate) defaultDate = health.demoDate;
  } catch {
    defaultDate = todayISO();
  }
  $('today').value = defaultDate;
  $('issueDate').value = defaultDate;
  $('returnDate').value = defaultDate;
  await loadAllData();
})();
