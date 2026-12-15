import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import type { BillView } from '../src/types/bill.js';

interface ApiEnvelope<T> {
  ok: boolean;
  data?: T;
  error?: { code: string; message: string; details?: unknown };
}

async function startTestServer() {
  const config = loadConfig({ databasePath: ':memory:', port: 0, nodeEnv: 'test' });
  const { app, db } = createApp(config);
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  return {
    baseUrl,
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      db.close();
    },
  };
}

async function jsonReq<T>(baseUrl: string, path: string, init?: RequestInit) {
  const res = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const body = (await res.json()) as ApiEnvelope<T>;
  return { status: res.status, body };
}

test('Full 5-step SplitSnap end-to-end API flow', async () => {
  const srv = await startTestServer();
  try {
    // 1. Health check
    const health = await jsonReq<{ status: string; version: string }>(
      srv.baseUrl,
      '/api/health',
    );
    assert.equal(health.status, 200);
    assert.equal(health.body.ok, true);
    assert.equal(health.body.data?.status, 'healthy');

    // 2. Step 1 (Scan via text parse) -> creates bill at Step 2 (review)
    const scanRes = await jsonReq<{ bill: BillView }>(
      srv.baseUrl,
      '/api/receipts/parse-text',
      {
        method: 'POST',
        body: JSON.stringify({
          rawText: [
            'Malabar Kitchen',
            '4x Malabar Porotta 120.00',
            '2x Chicken Roast 480.00',
            '1x Paneer Butter Masala 280.00',
            'GST 53.00',
            'Grand Total 1113.00',
          ].join('\n'),
        }),
      },
    );
    assert.equal(scanRes.status, 201);
    const billId = scanRes.body.data!.bill.id;
    assert.equal(scanRes.body.data!.bill.currentStep, 'review');

    // 3. Step 2 (Review): add missing item "Fresh Lime Soda", test total verification
    const addItemRes = await jsonReq<BillView>(
      srv.baseUrl,
      `/api/bills/${billId}/items`,
      {
        method: 'POST',
        body: JSON.stringify({ name: 'Fresh Lime Soda', quantity: 3, price: 180 }),
      },
    );
    assert.equal(addItemRes.status, 201);
    assert.equal(addItemRes.body.data!.summary.itemCount, 4);
    assert.equal(addItemRes.body.data!.summary.calculatedTotal, 1113);
    assert.equal(addItemRes.body.data!.summary.totalVerification.matchesPrintedTotal, true);

    // 4. Step 3 (People & Payer): add 4 friends, set Arjun as payer, decode UPI QR text
    for (const name of ['Arjun', 'Priya', 'Rohan', 'Meera']) {
      const pRes = await jsonReq<BillView>(srv.baseUrl, `/api/bills/${billId}/people`, {
        method: 'POST',
        body: JSON.stringify({ name }),
      });
      assert.equal(pRes.status, 201);
    }

    const billAfterPeople = (await jsonReq<BillView>(srv.baseUrl, `/api/bills/${billId}`))
      .body.data!;
    const arjun = billAfterPeople.people.find((p) => p.name === 'Arjun')!;
    const priya = billAfterPeople.people.find((p) => p.name === 'Priya')!;
    const rohan = billAfterPeople.people.find((p) => p.name === 'Rohan')!;
    const meera = billAfterPeople.people.find((p) => p.name === 'Meera')!;

    await jsonReq<BillView>(srv.baseUrl, `/api/bills/${billId}/payer`, {
      method: 'PUT',
      body: JSON.stringify({ personId: arjun.id }),
    });

    const qrRes = await jsonReq<{ bill: BillView }>(
      srv.baseUrl,
      `/api/bills/${billId}/payer-upi/qr`,
      {
        method: 'POST',
        body: JSON.stringify({
          qrText: 'upi://pay?pa=arjun.k@okicici&pn=Arjun%20Menon&cu=INR',
        }),
      },
    );
    assert.equal(qrRes.status, 200);
    assert.equal(qrRes.body.data!.bill.payerUpi.upiId, 'arjun.k@okicici');
    assert.equal(qrRes.body.data!.bill.payerUpi.payeeName, 'Arjun Menon');

    // 5. Step 4 (Assign Items): assign all 4 items
    const items = qrRes.body.data!.bill.items;
    await jsonReq<BillView>(
      srv.baseUrl,
      `/api/bills/${billId}/items/${items[0].id}/assignment`,
      {
        method: 'PUT',
        body: JSON.stringify({
          mode: 'equal',
          allocations: [
            { personId: arjun.id },
            { personId: priya.id },
            { personId: rohan.id },
            { personId: meera.id },
          ],
        }),
      },
    );
    await jsonReq<BillView>(
      srv.baseUrl,
      `/api/bills/${billId}/items/${items[1].id}/assignment`,
      {
        method: 'PUT',
        body: JSON.stringify({
          mode: 'shares',
          allocations: [
            { personId: arjun.id, shares: 2 },
            { personId: rohan.id, shares: 1 },
          ],
        }),
      },
    );
    await jsonReq<BillView>(
      srv.baseUrl,
      `/api/bills/${billId}/items/${items[2].id}/assignment`,
      {
        method: 'PUT',
        body: JSON.stringify({
          mode: 'equal',
          allocations: [{ personId: priya.id }, { personId: meera.id }],
        }),
      },
    );
    await jsonReq<BillView>(
      srv.baseUrl,
      `/api/bills/${billId}/items/${items[3].id}/assignment`,
      {
        method: 'PUT',
        body: JSON.stringify({
          mode: 'equal',
          allocations: [
            { personId: priya.id },
            { personId: rohan.id },
            { personId: meera.id },
          ],
        }),
      },
    );

    // 6. Step 5 (Settle Up): mark Priya as paid and verify totals
    const markPaidRes = await jsonReq<BillView>(
      srv.baseUrl,
      `/api/bills/${billId}/settlement/${priya.id}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ paid: true }),
      },
    );
    assert.equal(markPaidRes.status, 200);
    const finalBill = markPaidRes.body.data!;
    assert.equal(finalBill.summary.assignedItemsCount, 4);
    assert.equal(finalBill.summary.paidCount, 1);
    assert.equal(finalBill.summary.totalDebtorsCount, 3);

    const rohanSettlement = finalBill.settlements.find((s) => s.personId === rohan.id)!;
    assert.equal(rohanSettlement.totalShare, 262.5);
    assert.equal(
      rohanSettlement.upiDeepLink,
      'upi://pay?pa=arjun.k@okicici&pn=Arjun%20Menon&am=262.50&cu=INR&tn=Malabar%20Kitchen',
    );
  } finally {
    await srv.close();
  }
});

test('Sample endpoint, stateless /api/calculate, and validation error handling', async () => {
  const srv = await startTestServer();
  try {
    const sampleRes = await jsonReq<BillView>(srv.baseUrl, '/api/bills/sample', {
      method: 'POST',
      body: JSON.stringify({ variant: 'full' }),
    });
    assert.equal(sampleRes.status, 201);
    assert.equal(sampleRes.body.data?.summary.calculatedTotal, 1113);

    const calcRes = await jsonReq<BillView>(srv.baseUrl, '/api/calculate', {
      method: 'POST',
      body: JSON.stringify({
        merchantName: 'Test Diner',
        gst: 10,
        items: [
          {
            id: 'i1',
            name: 'Coffee',
            quantity: 2,
            price: 100,
            assignment: {
              mode: 'equal',
              allocations: [{ personId: 'p1' }, { personId: 'p2' }],
            },
          },
        ],
        people: [
          { id: 'p1', name: 'Asha', isPayer: true },
          { id: 'p2', name: 'Vikram', isPayer: false },
        ],
        payerUpi: { upiId: 'asha@okaxis', payeeName: 'Asha Rao' },
      }),
    });
    assert.equal(calcRes.status, 200);
    assert.equal(calcRes.body.data?.summary.calculatedTotal, 110);
    assert.equal(calcRes.body.data?.settlements[1].totalShare, 55);

    // Invalid UPI ID returns structured 400
    const badUpi = await jsonReq<never>(
      srv.baseUrl,
      `/api/bills/${sampleRes.body.data!.id}/payer-upi`,
      {
        method: 'PUT',
        body: JSON.stringify({ upiId: 'bad-upi', payeeName: 'Test' }),
      },
    );
    assert.equal(badUpi.status, 400);
    assert.equal(badUpi.body.ok, false);
    assert.equal(badUpi.body.error?.code, 'VALIDATION_ERROR');

    // Missing bill returns 404
    const notFound = await jsonReq<never>(srv.baseUrl, '/api/bills/does-not-exist');
    assert.equal(notFound.status, 404);
    assert.equal(notFound.body.error?.code, 'BILL_NOT_FOUND');
  } finally {
    await srv.close();
  }
});
