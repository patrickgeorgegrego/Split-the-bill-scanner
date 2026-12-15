import { NextResponse } from 'next/server';
import fs from 'fs/promises';
import path from 'path';

export async function GET() {
  try {
    const publicDir = path.join(process.cwd(), 'public');
    const files = await fs.readdir(publicDir);
    const images = files.filter((f) => /\.(png|jpe?g|webp)$/i.test(f));
    return NextResponse.json({ receipts: images });
  } catch {
    return NextResponse.json({ receipts: [] });
  }
}
