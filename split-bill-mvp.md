# Split-the-Bill Scanner: MVP Architecture (3-hour hackathon)

## 1. Goal
Snap a receipt, assign items to people, and show each person what they owe the payer, with a UPI payment link.

## 2. Scope

| In | Out |
|---|---|
| Receipt scan and manual editing | Login and accounts |
| Tap-to-assign items | Database and bill history |
| Equal, percentage and share splits | Live shared rooms |
| UPI QR reading and payment links | Automatic payment confirmation |
| Manual "Mark as paid" | Drag and drop (stretch goal) |

## 3. Architecture

```
Phone browser (HTML + JS)
 ├─ Upload receipt ──► POST /api/scan ──► FastAPI ──► Vision LLM
 │                  ◄── items JSON ─────┘
 ├─ Edit items, add people, assign
 ├─ Split calculator (runs in browser)
 ├─ Payer's QR ──► jsQR ──► UPI ID
 └─ Summary ──► UPI link per person
```

The backend exists to scan receipts and keep the API key off the phone. All other state stays in the browser and is lost on refresh.

## 4. Tech stack
- **Frontend:** HTML, CSS, plain JavaScript
- **Backend:** Python, FastAPI, Uvicorn, python-multipart, python-dotenv
- **Scanning:** any vision-capable LLM API (check the hackathon rules)
- **QR decoding:** jsQR

## 5. Screens
1. **Scan:** take or upload a photo.
2. **Review:** fix names, quantities, prices and extra charges.
3. **People:** add names and choose the payer.
4. **Assign:** tap an item, pick people, choose the split mode.
5. **Settle:** total, breakdown, pay button and "Mark as paid" per person.

## 6. Data model
All money is stored as integer paise.

```js
bill = {
  items:   [{ id, name, qty, amount }],   // amount = line total
  tax: 0, service: 0, discount: 0, total: 0,
  people:  [{ id, name }],
  payerId: "p1",
  splits:  { itemId: { mode: "equal|percent|shares",
                       values: { p1: 1, p2: 2 } } },
  upiId: "", payeeName: ""
}
```

## 7. API

`POST /api/scan` (multipart field: `image`)

```json
{
  "items": [{ "name": "Porotta", "qty": 4, "amount": 6000 }],
  "tax": 300, "service": 0, "discount": 0, "total": 6300
}
```

**Model prompt:** "Read this receipt. Return only JSON in this shape: {items:[{name,qty,amount}], tax, service, discount, total}. Amounts are line totals in paise. If tax is already included in item prices, set tax to 0."

On failure, load a sample bill and tell the user it is sample data.

## 8. Split logic
1. For each item, divide the amount by the selected people's weights (equal = 1 each).
2. Add up each person's subtotal.
3. `extra = tax + service - discount`, shared in proportion to subtotals.
4. Round down, then give leftover paise out one at a time so shares add up exactly.

**Validation before settling**
- Every item is assigned to at least one person.
- Percentages total 100.
- Items plus extra match the printed total (otherwise warn).

## 9. UPI payments
A static QR image cannot redirect anyone. Decode the payer's QR, read the `pa` (UPI ID) and `pn` (name) values, and build a link for each person:

```
upi://pay?pa=name@bank&pn=Name&am=240.00&cu=INR&tn=Dinner
```

URL-encode the values and format `am` in rupees with two decimals.

**Risk:** UPI apps may decline link payments to personal (non-merchant) IDs. Test with ₹1 in the first 20 minutes. Fallback: show the payer's original QR, the amount and a "Copy UPI ID" button.

Show the payee name and UPI ID so people can check them before paying.

## 10. File structure

```
app/
 ├─ main.py          # /api/scan and static files
 ├─ .env             # API key, never committed
 ├─ requirements.txt
 └─ static/
     ├─ index.html
     ├─ app.js       # state and UI
     ├─ split.js     # calculation
     └─ upi.js       # QR decode and link builder
```

## 11. Timeline

| Time | Task | Done when |
|---|---|---|
| 0:00–0:20 | UPI test, project setup | Link behaviour is known |
| 0:20–1:00 | Scan endpoint and review screen | A photo becomes an editable list |
| 1:00–2:00 | People, assignment, split logic | Totals match the bill |
| 2:00–2:30 | QR reading and payment links | Pay button or fallback works |
| 2:30–3:00 | Polish and rehearse | Demo runs twice without errors |

**Team of three:** scan backend, screens, split and UPI. Agree on the data model first and use fake scan data until the backend works.

## 12. Demo script
1. Photograph a real receipt.
2. Fix one item to show that editing works.
3. Add three friends and share one dish 2:1.
4. Open the settle screen and tap pay on a second phone.

Keep a tested receipt photo ready in case of poor lighting or network.
