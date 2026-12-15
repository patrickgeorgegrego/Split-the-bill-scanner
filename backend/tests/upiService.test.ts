import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildUpiDeepLink,
  decodeUpiQrImage,
  isValidUpiId,
  parseUpiQrText,
  UpiParseError,
} from '../src/services/upiService.js';

test('parseUpiQrText parses standard NPCI UPI QR URI', () => {
  const decoded = parseUpiQrText('upi://pay?pa=arjun.k@okicici&pn=Arjun%20Menon&cu=INR');
  assert.equal(decoded.upiId, 'arjun.k@okicici');
  assert.equal(decoded.payeeName, 'Arjun Menon');
  assert.equal(decoded.currency, 'INR');
  assert.equal(decoded.verified, true);
});

test('parseUpiQrText supports bare VPA and rejects invalid payloads', () => {
  const bare = parseUpiQrText('priya.s@ybl');
  assert.equal(bare.upiId, 'priya.s@ybl');
  assert.equal(bare.payeeName, null);

  assert.throws(() => parseUpiQrText('https://example.com/not-upi'), UpiParseError);
  assert.equal(isValidUpiId('arjun.k@okicici'), true);
  assert.equal(isValidUpiId('invalid-vpa'), false);
});

test('buildUpiDeepLink matches Settle Up format exactly', () => {
  const link = buildUpiDeepLink({
    upiId: 'arjun.k@okicici',
    payeeName: 'Arjun Menon',
    amountFormatted: '262.50',
    merchantName: 'Malabar Kitchen',
  });
  assert.equal(
    link,
    'upi://pay?pa=arjun.k@okicici&pn=Arjun%20Menon&am=262.50&cu=INR&tn=Malabar%20Kitchen',
  );
});

test('decodeUpiQrImage throws UpiParseError on invalid image bytes', async () => {
  await assert.rejects(() => decodeUpiQrImage(Buffer.from('not-an-image')), UpiParseError);
});
