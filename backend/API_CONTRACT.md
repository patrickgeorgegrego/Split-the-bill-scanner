# SplitSnap Backend API Contract (v1.0 MVP)

Base URL (default local dev): `http://localhost:3001/api`

All responses use a uniform JSON envelope:
- Success: `{ "ok": true, "data": ... }`
- Error: `{ "ok": false, "error": { "code": string, "message": string, "details"?: any } }`

TypeScript contracts for all DTOs live in `src/types/bill.ts` (`BillView`, `BillSummary`, `PersonSettlement`, `ParsedReceiptData`, `DecodedUpiPayload`).

---

## Frontend Integration Tips (Zero-Friction Merge)

1. **Vite / React / Next.js Dev Proxy**:
   Forward `/api` to `http://localhost:3001`:
   ```ts
   // vite.config.ts
   server: {
     proxy: {
       '/api': 'http://localhost:3001',
     },
   }
   ```
2. **Browser Persistence ("No account needed • Stays in browser")**:
   Store only `billId` in `localStorage` (`localStorage.setItem('splitsnap_bill_id', bill.id)`), and fetch `GET /api/bills/:billId` on page reload.
3. **Single Source of Truth**:
   Every mutation endpoint under `/api/bills/:billId/...` returns the updated authoritative `BillView` (items, people, summary, total verification, per-person shares, paid counts, and NPCI `upi://pay?...` deep links).

---

## Endpoints by 5-Step Flow

### Health
- `GET /api/health` — Returns `{ status, service, version, currency, ocrEngine, timestamp }`

### Step 1: Scan Receipt
- `POST /api/receipts/scan`
  - Accepts `multipart/form-data` with field `image` (or JSON `{ imageBase64, mimeType?, createBill? }`).
  - Runs Gemini Vision OCR if `GEMINI_API_KEY` is configured, otherwise local Tesseract.js OCR.
  - Returns `{ parsed: ParsedReceiptData, bill?: BillView }` (`createBill` defaults to `true`, placing the new bill at `currentStep: "review"`).
- `POST /api/receipts/parse-text`
  - Body: `{ rawText: string, createBill?: boolean }`
  - Parses raw receipt text and returns `{ parsed, bill? }`.
- `POST /api/bills/sample`
  - Body: `{ variant?: "full" | "quick" }`
  - `"full"` loads the Malabar Kitchen sample (`₹1,113.00`, 4 items, 4 friends, 2:1 Chicken Roast split, Priya marked paid).
  - `"quick"` loads `4x Porotta + GST (₹63.00)`.

### Step 2: Review Receipt
- `GET /api/bills/:billId` — Fetch full `BillView`
- `PATCH /api/bills/:billId` — Update `{ merchantName?, currentStep?, gst?, service?, discount?, printedTotal? }`
- `POST /api/bills/:billId/items` — Add missing item `{ name, quantity, price }`
- `PUT /api/bills/:billId/items` — Replace full items list `{ items: [...] }`
- `PATCH /api/bills/:billId/items/:itemId` — Update `{ name?, quantity?, price?, scalePriceWithQuantity? }`
- `DELETE /api/bills/:billId/items/:itemId` — Remove item

### Step 3: People & Payer
- `POST /api/bills/:billId/people` — Add person `{ name, isPayer? }`
- `PATCH /api/bills/:billId/people/:personId` — Rename person `{ name }`
- `DELETE /api/bills/:billId/people/:personId` — Remove person (cleans up allocations & promotes new payer if needed)
- `PUT /api/bills/:billId/payer` — Set payer `{ personId }`
- `PUT /api/bills/:billId/payer-upi` — Set/update UPI details `{ upiId, payeeName, verified?, source? }`
- `POST /api/bills/:billId/payer-upi/qr` — Upload UPI QR image (`qr` or `image` file, `imageBase64`, or `qrText`) to decode & save onto the bill
- `POST /api/upi/decode-qr` — Standalone UPI QR decoder (image or `qrText`)
- `POST /api/upi/build-link` — Standalone UPI deep-link builder `{ upiId, payeeName, amount, note? }`

### Step 4: Assign Items
- `PUT /api/bills/:billId/items/:itemId/assignment`
  - Body:
    - Equal mode: `{ "mode": "equal", "allocations": [{ "personId": "..." }] }`
    - Percentage mode: `{ "mode": "percentage", "allocations": [{ "personId": "...", "percentage": 60 }, { "personId": "...", "percentage": 40 }] }` (must sum to 100)
    - Shares mode: `{ "mode": "shares", "allocations": [{ "personId": "...", "shares": 2 }, { "personId": "...", "shares": 1 }] }`

### Step 5: Settle Up
- `GET /api/bills/:billId/settlement` — Returns `{ billId, merchantName, currency, payerUpi, summary, settlements }`
- `PATCH /api/bills/:billId/settlement/:personId` — Body: `{ "paid": true | false }`
- `POST /api/bills` — Create a fresh bill ("Split another bill")
- `DELETE /api/bills/:billId` — Delete a bill session

### Stateless Utility
- `POST /api/calculate` — Computes a full `BillView` without persisting to SQLite.
