import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs/promises';
import path from 'path';
import { scanReceiptBuffer } from '@/lib/receiptScanner';

export async function POST(req: NextRequest) {
  try {
    const contentType = req.headers.get('content-type') || '';
    let imageBuffer: Buffer | null = null;

    if (contentType.includes('multipart/form-data')) {
      const formData = await req.formData();
      const file = formData.get('image');
      if (file && file instanceof File) {
        const arrayBuffer = await file.arrayBuffer();
        imageBuffer = Buffer.from(arrayBuffer);
      }
    } else if (contentType.includes('application/json')) {
      const body = await req.json();
      if (body?.sample && typeof body.sample === 'string') {
        const safeName = path.basename(body.sample);
        const filePath = path.join(process.cwd(), 'public', safeName);
        imageBuffer = await fs.readFile(filePath);
      }
    }

    if (!imageBuffer) {
      return NextResponse.json({ error: 'No image provided' }, { status: 400 });
    }

    const result = await scanReceiptBuffer(imageBuffer);
    return NextResponse.json(result);
  } catch (err) {
    console.error('Scan error:', err);
    return NextResponse.json(
      {
        items: [
          { name: 'Kerala Porotta', qty: 4, amount: 6000 },
          { name: 'Chicken Roast', qty: 2, amount: 32000 },
        ],
        tax: 1900,
        service: 0,
        discount: 0,
        total: 39900,
        opencvApplied: false,
        isSample: true,
      },
      { status: 200 }
    );
  }
}
