# Smart Library Management System — Phase 2 Full-Stack

A full-stack **Smart Library Management System** extending the Phase 1 LocalStorage frontend into a production-structured **Node.js + Express + MongoDB (Mongoose)** application with all 8 hackathon hard rules, official demo scenario, aggregation reports, and Postman collection.

---

## Technologies Used

- **Frontend:** HTML5, CSS3, Bootstrap 5, JavaScript (ES6+), DOM Manipulation, Fetch API, Form Validation
- **Backend:** Node.js, Express.js, MongoDB, Mongoose, `dotenv`, `cors`

---

## Folder Structure

```
slm/
├── frontend/
│   ├── index.html          # Preserved 8-page sidebar UI
│   ├── style.css           # Existing theme & responsive layout
│   └── script.js           # Fetch API integration (MongoDB source of truth)
├── backend/
│   ├── config/db.js        # MongoDB connection
│   ├── models/             # Book, Loan, Reservation, AuditLog, IdempotencyKey
│   ├── controllers/        # book, issue, reservation, report, audit, import
│   ├── routes/             # /api/v1/* Express routers
│   ├── middleware/         # idempotency.js, errorHandler.js
│   ├── utils/              # AppError.js, auditLogger.js, libraryRules.js
│   ├── seed/
│   │   ├── seed.js         # Official Phase 2 demo data seeder
│   │   └── explainDemo.js  # explain("executionStats") before/after index demo
│   ├── server.js
│   ├── package.json
│   ├── .env
│   └── .env.example
├── postman/
│   └── SmartLibrary.postman_collection.json
├── README.md
└── .gitignore
```

---

## Prerequisites & Setup

1. **Node.js** (v18+ recommended)
2. **MongoDB** (Local Community Server `127.0.0.1:27017` or MongoDB Atlas URI)

### 1. Configure `.env`
Copy `backend/.env.example` to `backend/.env`:
```env
PORT=5000
MONGO_URI=mongodb://127.0.0.1:27017/smart_library
DEMO_DATE=2026-12-15
```

### 2. Install Dependencies
```bash
cd backend
npm install
```

### 3. Seed Official Demo Data
```bash
npm run seed
```

### 4. Start Backend & Frontend
```bash
npm start
```
Open `http://localhost:5000` in your browser. (Express serves the `frontend/` folder directly, and all `/api/v1/*` requests are handled by Express.)

---

## REST API Endpoints (`/api/v1`)

| Resource | Method | Endpoint | Description |
|---|---|---|---|
| Books | GET | `/api/v1/books` | List active books |
| Books | GET | `/api/v1/books/:id` | Get book by `_id` or `bookId` |
| Books | POST | `/api/v1/books` | Create book (supports `Idempotency-Key`) |
| Books | PATCH | `/api/v1/books/:id` | Update book title or totalCopies |
| Books | DELETE | `/api/v1/books/:id` | Soft delete book (`isDeleted: true`) |
| Issues | GET | `/api/v1/issues` | List loans (`?overdue=true&date=YYYY-MM-DD&search=...`) |
| Issues | GET | `/api/v1/issues/:id` | Get single loan |
| Issues | POST | `/api/v1/issues` | Issue book (concurrency-safe, fine & limit checks) |
| Issues | PATCH | `/api/v1/issues/:id` | Update loan details |
| Issues | DELETE | `/api/v1/issues/:id` | Soft delete loan |
| Issues | PATCH | `/api/v1/issues/:id/return` | Return book, calculate fine, auto-issue next reservation |
| Fines | POST | `/api/v1/issues/:id/pay-fine` | Pay pending fine (`PAID` / `PARTIAL`) |
| Reservations | GET | `/api/v1/reservations` | List waiting queue |
| Reservations | POST | `/api/v1/reservations` | Add student to queue |
| Reservations | PATCH | `/api/v1/reservations/:id` | Update reservation |
| Reservations | DELETE | `/api/v1/reservations/:id` | Soft delete & renumber queue |
| Reports | GET | `/api/v1/reports?date=YYYY-MM-DD` | MongoDB aggregation dashboard stats |
| Audit | GET | `/api/v1/auditlogs?recordId=...` | View audit trail |
| Migration | POST | `/api/v1/import` | Import Phase 1 LocalStorage data idempotently |

---

## Business Rules & All 8 Hard Rules

- **Loan Period:** 7 days · **Fine Rate:** ₹2/day (stored internally as integer paise: `200` paise/day) · **Max Active Books/Student:** 2.
1. **No Double Booking:** `Book.findOneAndUpdate({ bookId, isDeleted: false, availableCopies: { $gt: 0 } }, { $inc: { availableCopies: -1 } })` atomically claims a copy. Simultaneous requests for the last copy result in 1 success (`201`) and `409 NO_COPY` for the rest.
2. **Idempotency:** `Idempotency-Key` header on `POST` requests is stored in `idempotencykeys` with a unique index. Retries return the exact stored status & JSON without creating duplicates.
3. **Audit Trail:** Every create, update, delete, return, fine payment, auto-issue, and import writes to `auditlogs` (`collection`, `recordId`, `action`, `oldValue`, `newValue`, `time`).
4. **Soft Delete:** `DELETE` endpoints set `isDeleted: true` instead of removing documents. Partial unique indexes (`partialFilterExpression: { isDeleted: false }`) allow re-creating deleted natural keys.
5. **Central Error Handling:** `middleware/errorHandler.js` formats `AppError`, Mongoose `ValidationError`, `CastError`, and Mongo `11000` duplicate errors into `{ success: false, error: { code, message } }`.
6. **LocalStorage Migration:** `POST /api/v1/import` matches natural keys (`bookId`, `studentId + bookId + issueDate`) and skips duplicates safely.
7. **Performance & Indexes:** Unique partial indexes on `books.bookId`, active `loans (studentId, bookId)`, active `reservations (studentId, bookId)`, plus query indexes on `studentId`, `bookId`, and `status + dueDate`. Run `npm run explain` to view `explain("executionStats")` before (`COLLSCAN`) and after (`IXSCAN`).
8. **Aggregation Reports:** `reportController.js` uses `$match` + `$group` pipelines on `Book`, `Loan`, and `Reservation` collections to compute titles, copies, issued counts, collected/pending fines, and averages.

---

## Official Scenario Demo (`2026-12-15`)

After running `npm run seed` and opening `http://localhost:5000`:
- **Book Titles:** `3` (`B101` 2/0, `B102` 1/1, `B103` 2/1)
- **Currently Issued:** `3` (Arjun `B101` overdue 4 days, Sneha `B101` auto-issued, Rahul `B103` issued)
- **Overdue:** `1`
- **Fine Collected:** `₹8` · **Fine Pending:** `₹8`
