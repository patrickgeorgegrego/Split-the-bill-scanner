'use client';

import React, { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import {
  AVATAR_COLORS,
  DEFAULT_STATE,
  STORAGE_KEY,
  SplitMode,
  SplitSnapState,
  buildUpiLink,
  formatPaise,
  getPersonBreakdown,
  getTotals,
  validateBeforeSettle,
} from '@/lib/splitsnap';

const STEP_LABELS = ['Scan', 'Review', 'People', 'Assign', 'Settle'];

export default function SplitSnapPage() {
  const [state, setState] = useState<SplitSnapState>(DEFAULT_STATE);
  const [hydrated, setHydrated] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [sampleReceipts, setSampleReceipts] = useState<string[]>([]);
  const [newPersonName, setNewPersonName] = useState('');
  const [qrStatus, setQrStatus] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const qrInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) setState({ ...DEFAULT_STATE, ...JSON.parse(raw) });
    } catch {
      // ignore
    }
    setHydrated(true);

    fetch('/api/sample-receipts')
      .then((r) => r.json())
      .then((d) => {
        if (Array.isArray(d.receipts)) setSampleReceipts(d.receipts);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // ignore
    }
  }, [state, hydrated]);

  const updateState = (patch: Partial<SplitSnapState>) => {
    setState((prev) => ({ ...prev, ...patch }));
  };

  const goToStep = (step: number) => {
    updateState({ step: Math.max(1, Math.min(5, step)) });
  };

  const resetAll = () => {
    setState(JSON.parse(JSON.stringify(DEFAULT_STATE)) as SplitSnapState);
    setScanError(null);
    setQrStatus(null);
  };

  const applyScanResponse = (data: {
    items: { name: string; qty: number; amount: number }[];
    tax: number;
    service: number;
    discount: number;
    total: number;
    opencvApplied?: boolean;
    isSample?: boolean;
  }, merchantLabel: string) => {
    const items = data.items.map((it, idx) => ({
      id: `item-${Date.now()}-${idx}`,
      name: it.name,
      qty: it.qty || 1,
      amount: Math.round(it.amount) || 0,
    }));
    const splits: SplitSnapState['splits'] = {};
    items.forEach((it) => {
      splits[it.id] = { mode: 'equal', values: {} };
    });

    updateState({
      merchant: merchantLabel,
      items,
      tax: Math.round(data.tax) || 0,
      service: Math.round(data.service) || 0,
      discount: Math.round(data.discount) || 0,
      printedTotal: Math.round(data.total) || 0,
      splits,
      settledIds: [],
      isSampleData: Boolean(data.isSample),
      opencvApplied: Boolean(data.opencvApplied),
      step: 2,
    });
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    setScanning(true);
    setScanError(null);
    try {
      const formData = new FormData();
      formData.append('image', file);
      const res = await fetch('/api/scan', { method: 'POST', body: formData });
      const data = await res.json();
      const label = file.name.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ').slice(0, 28) || 'Scanned Receipt';
      applyScanResponse(data, label);
    } catch {
      setScanError('Could not scan image. Loaded sample bill instead.');
    } finally {
      setScanning(false);
    }
  };

  const handleTestPublicReceipt = async (filename: string) => {
    setScanning(true);
    setScanError(null);
    try {
      const res = await fetch('/api/scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sample: filename }),
      });
      const data = await res.json();
      const label = filename.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ').slice(0, 28);
      applyScanResponse(data, label);
    } catch {
      setScanError(`Failed to scan ${filename}`);
    } finally {
      setScanning(false);
    }
  };

  const handleQrUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(img, 0, 0);
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const code = jsQR(imageData.data, imageData.width, imageData.height);
      if (code && code.data) {
        try {
          const url = new URL(code.data);
          const pa = url.searchParams.get('pa') || '';
          const pn = url.searchParams.get('pn') || '';
          if (pa) {
            updateState({ upiId: pa, payeeName: pn || state.payeeName });
            setQrStatus(`Decoded UPI: ${pa}${pn ? ` (${pn})` : ''}`);
          } else {
            setQrStatus('QR found, but no UPI ID (pa) parameter.');
          }
        } catch {
          setQrStatus(`QR decoded: ${code.data}`);
        }
      } else {
        setQrStatus('No QR code detected in image.');
      }
    };
    img.src = URL.createObjectURL(file);
  };

  const totals = getTotals(state);
  const breakdown = getPersonBreakdown(state);
  const payer = state.people.find((p) => p.id === state.payerId) || state.people[0];
  const warnings = validateBeforeSettle(state);

  return (
    <div className="min-h-screen w-full max-w-[440px] mx-auto px-page-margin py-gutter-lg flex flex-col gap-gutter-lg">
      {/* Top Brand Bar & Compact 5-Step Progress Strip */}
      <header className="flex flex-col gap-gutter-md">
        <div className="flex items-center justify-between gap-gutter-sm">
          <button
            type="button"
            onClick={() => goToStep(1)}
            className="flex items-center gap-gutter-sm text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary rounded-md"
          >
            <div className="w-9 h-9 rounded-md bg-light-primary text-light-on-primary border-[1.5px] border-light-outline flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                receipt_long
              </span>
            </div>
            <span className="font-headline text-[22px] leading-[28px] font-bold text-light-on-surface">
              SplitSnap
            </span>
          </button>

          <span
            role="status"
            className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs bg-sunny-yellow text-on-sunny-yellow font-label text-[11px] font-semibold rounded-full border-[1.5px] border-light-outline"
          >
            Step {state.step} of 5
          </span>
        </div>

        <nav aria-label="Bill splitting steps" className="grid grid-cols-5 gap-gutter-xs">
          {STEP_LABELS.map((label, idx) => {
            const num = idx + 1;
            const isCurrent = num === state.step;
            const isDone = num < state.step;
            return (
              <button
                key={label}
                type="button"
                onClick={() => goToStep(num)}
                className="flex flex-col gap-gutter-xs cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary rounded-sm"
              >
                <div
                  className={
                    isCurrent || isDone
                      ? 'h-2 rounded-full bg-light-primary border border-light-outline'
                      : 'h-2 rounded-full bg-light-surface-container-high border border-light-outline-variant'
                  }
                />
                <span
                  className={
                    isCurrent
                      ? 'font-label text-[11px] font-semibold text-light-primary text-center'
                      : 'font-label text-[11px] font-semibold text-light-on-surface-variant text-center'
                  }
                >
                  {label}
                </span>
              </button>
            );
          })}
        </nav>
      </header>

      {/* Main Content */}
      <main className="flex flex-col gap-gutter-md flex-1">
        {state.step === 1 && (
          <>
            <div className="flex flex-col gap-gutter-xs">
              <h1 className="font-display text-[30px] leading-[34px] font-bold tracking-tight text-light-on-surface">
                Snap the receipt, split the tab
              </h1>
              <p className="font-body text-[14px] leading-[20px] text-light-on-surface-variant">
                OpenCV preprocesses your receipt and extracts every item so you can assign shares and send UPI links.
              </p>
            </div>

            {scanError && (
              <div className="p-3 bg-light-error-container text-light-on-error-container rounded-md border border-light-outline text-[13px]">
                {scanError}
              </div>
            )}

            <article className="w-full p-gutter-lg bg-sunny-yellow text-on-sunny-yellow rounded-lg border-[1.5px] border-light-outline shadow-[4px_4px_0px_#00210D] flex flex-col gap-gutter-md">
              <header className="flex items-center justify-between gap-gutter-sm">
                <span className="font-mono text-[12px] font-bold px-gutter-sm py-gutter-xs bg-mint-tint text-on-mint-tint border-[1.5px] border-light-outline rounded-full">
                  {scanning ? 'PROCESSING OPENCV...' : 'OPENCV + OCR READY'}
                </span>
                <span className="font-mono text-[12px] font-bold text-on-sunny-yellow">INR ₹ • UPI</span>
              </header>

              <div className="relative w-full py-gutter-xl px-gutter-md bg-butter-tint rounded-md border-[1.5px] border-dashed border-light-outline flex flex-col items-center justify-center gap-gutter-sm text-center">
                <div className="w-14 h-14 rounded-md bg-light-primary text-light-on-primary border-[1.5px] border-light-outline flex items-center justify-center">
                  <span className="material-symbols-outlined text-[28px]" aria-hidden="true">
                    {scanning ? 'hourglass_top' : 'document_scanner'}
                  </span>
                </div>
                <h2 className="font-headline text-[22px] leading-[28px] font-bold text-on-butter-tint">
                  {scanning ? 'Scanning receipt...' : 'Frame the full receipt'}
                </h2>
                <p className="font-body text-[14px] leading-[20px] text-on-butter-tint max-w-[26ch]">
                  Keep item names, quantities, and the final total inside the frame.
                </p>
              </div>

              <button
                type="button"
                disabled={scanning}
                onClick={() => {
                  if (fileInputRef.current) {
                    fileInputRef.current.setAttribute('capture', 'environment');
                    fileInputRef.current.click();
                  }
                }}
                className="w-full inline-flex items-center justify-center gap-gutter-sm px-gutter-lg py-3.5 bg-light-primary text-light-on-primary font-label text-[15px] font-semibold rounded-md border-[1.5px] border-light-outline shadow-[3px_3px_0px_#00210D] hover:bg-light-on-surface disabled:opacity-60"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  photo_camera
                </span>
                <span>{scanning ? 'Scanning...' : 'Snap or Upload Receipt'}</span>
              </button>
            </article>

            {sampleReceipts.length > 0 && (
              <section className="flex flex-col gap-gutter-sm">
                <h3 className="font-title text-[14px] font-semibold text-light-on-surface-variant">
                  Test with receipts in public/ (OpenCV + OCR)
                </h3>
                <div className="grid grid-cols-1 gap-2">
                  {sampleReceipts.map((file) => (
                    <button
                      key={file}
                      type="button"
                      disabled={scanning}
                      onClick={() => handleTestPublicReceipt(file)}
                      className="w-full p-3 bg-light-surface-container-low hover:bg-butter-tint rounded-md border-[1.5px] border-light-outline flex items-center justify-between gap-2 text-left disabled:opacity-60"
                    >
                      <span className="font-mono text-[12px] truncate">{file}</span>
                      <span className="px-2.5 py-1 bg-mint-tint text-on-mint-tint rounded-full border border-light-outline font-label text-[11px] font-semibold shrink-0">
                        Scan
                      </span>
                    </button>
                  ))}
                </div>
              </section>
            )}
          </>
        )}

        {state.step === 2 && (
          <>
            <div className="flex flex-col gap-gutter-xs">
              <h1 className="font-display text-[30px] leading-[34px] font-bold text-light-on-surface">
                Review receipt
              </h1>
              <div className="flex flex-wrap gap-1.5">
                {state.opencvApplied && (
                  <span className="px-2 py-0.5 bg-mint-tint text-on-mint-tint rounded-full border border-light-outline font-mono text-[11px]">
                    OpenCV Processed ✓
                  </span>
                )}
                {state.isSampleData && (
                  <span className="px-2 py-0.5 bg-butter-tint text-on-butter-tint rounded-full border border-light-outline font-mono text-[11px]">
                    Sample / Fallback Data
                  </span>
                )}
              </div>
            </div>

            <section className="p-gutter-md bg-light-surface-container-lowest rounded-md border-[1.5px] border-light-outline flex flex-col gap-gutter-sm">
              <label className="flex flex-col gap-gutter-xs">
                <span className="font-label text-[11px] font-semibold text-light-on-surface-variant">
                  MERCHANT / PLACE
                </span>
                <input
                  type="text"
                  value={state.merchant}
                  onChange={(e) => updateState({ merchant: e.target.value })}
                  className="w-full rounded-sm border-[1.5px] border-light-outline bg-light-surface px-3 py-2 font-title text-[16px] font-semibold"
                />
              </label>
            </section>

            <section className="flex flex-col gap-gutter-sm">
              <div className="flex items-center justify-between">
                <h2 className="font-title text-[18px] font-bold">Line items ({state.items.length})</h2>
                <button
                  type="button"
                  onClick={() => {
                    const id = 'item-' + Date.now();
                    updateState({
                      items: [...state.items, { id, name: 'New Item', qty: 1, amount: 0 }],
                      splits: { ...state.splits, [id]: { mode: 'equal', values: {} } },
                    });
                  }}
                  className="inline-flex items-center gap-1 px-3 py-1.5 bg-mint-tint text-on-mint-tint font-label text-[11px] font-semibold rounded-full border-[1.5px] border-light-outline hover:bg-sunny-yellow"
                >
                  <span className="material-symbols-outlined text-[15px]">add</span> Add item
                </button>
              </div>
              <div className="flex flex-col gap-gutter-sm">
                {state.items.map((item, idx) => (
                  <div
                    key={item.id}
                    className="p-3 bg-light-surface-container-low rounded-md border-[1.5px] border-light-outline flex items-center gap-2"
                  >
                    <input
                      type="text"
                      value={item.name}
                      aria-label="Item name"
                      onChange={(e) => {
                        const items = state.items.map((it, i) =>
                          i === idx ? { ...it, name: e.target.value } : it
                        );
                        updateState({ items });
                      }}
                      className="flex-1 min-w-0 rounded-sm border border-light-outline-variant bg-white px-2.5 py-1.5 text-[14px]"
                    />
                    <input
                      type="number"
                      min={1}
                      value={item.qty}
                      aria-label="Quantity"
                      onChange={(e) => {
                        const items = state.items.map((it, i) =>
                          i === idx ? { ...it, qty: parseInt(e.target.value, 10) || 1 } : it
                        );
                        updateState({ items });
                      }}
                      className="w-14 rounded-sm border border-light-outline-variant bg-white px-2 py-1.5 text-center font-mono text-[12px]"
                    />
                    <input
                      type="number"
                      step="0.01"
                      min={0}
                      value={(item.amount / 100).toFixed(2)}
                      aria-label="Amount in rupees"
                      onChange={(e) => {
                        const paise = Math.round((parseFloat(e.target.value) || 0) * 100);
                        const items = state.items.map((it, i) =>
                          i === idx ? { ...it, amount: paise } : it
                        );
                        updateState({ items });
                      }}
                      className="w-24 rounded-sm border border-light-outline-variant bg-white px-2 py-1.5 text-right font-mono text-[12px]"
                    />
                    <button
                      type="button"
                      aria-label="Remove item"
                      onClick={() => updateState({ items: state.items.filter((_, i) => i !== idx) })}
                      className="p-1.5 text-light-error hover:bg-light-error-container rounded-sm"
                    >
                      <span className="material-symbols-outlined text-[16px]">delete</span>
                    </button>
                  </div>
                ))}
              </div>
            </section>

            <section className="p-gutter-md bg-butter-tint rounded-md border-[1.5px] border-light-outline flex flex-col gap-gutter-sm">
              <div className="grid grid-cols-3 gap-gutter-sm">
                <label className="flex flex-col gap-1">
                  <span className="font-label text-[11px] font-semibold">Tax (₹)</span>
                  <input
                    type="number"
                    step="0.01"
                    min={0}
                    value={(state.tax / 100).toFixed(2)}
                    onChange={(e) => updateState({ tax: Math.round((parseFloat(e.target.value) || 0) * 100) })}
                    className="rounded-sm border border-light-outline bg-white px-2 py-1.5 font-mono text-[12px]"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-label text-[11px] font-semibold">Service (₹)</span>
                  <input
                    type="number"
                    step="0.01"
                    min={0}
                    value={(state.service / 100).toFixed(2)}
                    onChange={(e) => updateState({ service: Math.round((parseFloat(e.target.value) || 0) * 100) })}
                    className="rounded-sm border border-light-outline bg-white px-2 py-1.5 font-mono text-[12px]"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-label text-[11px] font-semibold">Discount (₹)</span>
                  <input
                    type="number"
                    step="0.01"
                    min={0}
                    value={(state.discount / 100).toFixed(2)}
                    onChange={(e) => updateState({ discount: Math.round((parseFloat(e.target.value) || 0) * 100) })}
                    className="rounded-sm border border-light-outline bg-white px-2 py-1.5 font-mono text-[12px]"
                  />
                </label>
              </div>
              <div className="pt-2 border-t border-light-outline flex items-center justify-between">
                <span className="font-title text-[16px] font-semibold">Computed Total</span>
                <span className="font-mono text-[18px] font-bold text-light-primary">
                  {formatPaise(totals.computedTotal)}
                </span>
              </div>
            </section>

            <div className="flex gap-gutter-sm pt-2">
              <button
                type="button"
                onClick={() => goToStep(1)}
                className="px-gutter-md py-3 bg-light-surface-container-low rounded-md border-[1.5px] border-light-outline font-label text-[15px] font-semibold"
              >
                Back
              </button>
              <button
                type="button"
                onClick={() => goToStep(3)}
                className="flex-1 py-3 bg-light-primary text-light-on-primary rounded-md border-[1.5px] border-light-outline shadow-[3px_3px_0px_#00210D] font-label text-[15px] font-semibold"
              >
                Next: People &amp; Payer
              </button>
            </div>
          </>
        )}

        {state.step === 3 && (
          <>
            <div className="flex flex-col gap-gutter-xs">
              <h1 className="font-display text-[30px] leading-[34px] font-bold text-light-on-surface">
                People &amp; Payer
              </h1>
              <p className="font-body text-[14px] text-light-on-surface-variant">
                Add everyone sharing this bill, pick who paid, and optionally scan their UPI QR.
              </p>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                const name = newPersonName.trim();
                if (!name) return;
                updateState({
                  people: [...state.people, { id: 'p-' + Date.now(), name, colorIdx: state.people.length }],
                });
                setNewPersonName('');
              }}
              className="flex gap-gutter-sm"
            >
              <input
                type="text"
                value={newPersonName}
                onChange={(e) => setNewPersonName(e.target.value)}
                placeholder="Add friend's name..."
                required
                className="flex-1 rounded-md border-[1.5px] border-light-outline bg-white px-3 py-2.5 text-[14px]"
              />
              <button
                type="submit"
                className="px-gutter-md py-2.5 bg-sunny-yellow text-on-sunny-yellow rounded-md border-[1.5px] border-light-outline font-label text-[13px] font-semibold shadow-[2px_2px_0px_#00210D]"
              >
                Add
              </button>
            </form>

            <section className="flex flex-col gap-gutter-sm">
              {state.people.map((p) => {
                const color = AVATAR_COLORS[p.colorIdx % AVATAR_COLORS.length];
                const isPayer = p.id === state.payerId;
                return (
                  <div
                    key={p.id}
                    className="p-gutter-md bg-light-surface-container-lowest rounded-md border-[1.5px] border-light-outline flex items-center justify-between gap-gutter-sm"
                  >
                    <div className="flex items-center gap-gutter-sm">
                      <span
                        className={`w-10 h-10 rounded-full ${color.bg} ${color.text} border-[1.5px] border-light-outline flex items-center justify-center font-headline text-[16px] font-bold`}
                      >
                        {p.name.slice(0, 2).toUpperCase()}
                      </span>
                      <span className="font-title text-[16px] font-semibold">{p.name}</span>
                    </div>
                    <div className="flex items-center gap-gutter-xs">
                      <button
                        type="button"
                        onClick={() => updateState({ payerId: p.id, payeeName: p.name })}
                        className={`px-3 py-1 rounded-full border-[1.5px] border-light-outline font-label text-[11px] font-semibold ${
                          isPayer
                            ? 'bg-light-primary text-light-on-primary'
                            : 'bg-light-surface-container-low text-light-on-surface'
                        }`}
                      >
                        {isPayer ? 'Paid Bill ✓' : 'Set as Payer'}
                      </button>
                      {state.people.length > 1 && (
                        <button
                          type="button"
                          aria-label={`Remove ${p.name}`}
                          onClick={() => {
                            const people = state.people.filter((x) => x.id !== p.id);
                            const payerId = state.payerId === p.id && people[0] ? people[0].id : state.payerId;
                            updateState({ people, payerId });
                          }}
                          className="p-1.5 text-light-error hover:bg-light-error-container rounded-sm"
                        >
                          <span className="material-symbols-outlined text-[16px]">close</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </section>

            <section className="p-gutter-md bg-light-surface-container-low rounded-md border-[1.5px] border-light-outline flex flex-col gap-gutter-sm">
              <div className="flex items-center justify-between">
                <span className="font-label text-[11px] font-semibold text-light-on-surface-variant">
                  PAYER UPI ID
                </span>
                <button
                  type="button"
                  onClick={() => qrInputRef.current?.click()}
                  className="px-2.5 py-1 bg-mint-tint text-on-mint-tint rounded-full border border-light-outline font-label text-[11px] font-semibold inline-flex items-center gap-1"
                >
                  <span className="material-symbols-outlined text-[14px]">qr_code_scanner</span>
                  Scan UPI QR
                </button>
              </div>
              <input
                type="text"
                value={state.upiId}
                onChange={(e) => updateState({ upiId: e.target.value })}
                placeholder="name@upi"
                className="rounded-sm border border-light-outline bg-white px-3 py-2 font-mono text-[12px]"
              />
              {qrStatus && <p className="font-mono text-[11px] text-light-primary">{qrStatus}</p>}
            </section>

            <div className="flex gap-gutter-sm pt-2">
              <button
                type="button"
                onClick={() => goToStep(2)}
                className="px-gutter-md py-3 bg-light-surface-container-low rounded-md border-[1.5px] border-light-outline font-label text-[15px] font-semibold"
              >
                Back
              </button>
              <button
                type="button"
                onClick={() => goToStep(4)}
                className="flex-1 py-3 bg-light-primary text-light-on-primary rounded-md border-[1.5px] border-light-outline shadow-[3px_3px_0px_#00210D] font-label text-[15px] font-semibold"
              >
                Next: Assign Items
              </button>
            </div>
          </>
        )}

        {state.step === 4 && (
          <>
            <div className="flex flex-col gap-gutter-xs">
              <h1 className="font-display text-[30px] leading-[34px] font-bold text-light-on-surface">
                Assign items
              </h1>
              <p className="font-body text-[14px] text-light-on-surface-variant">
                Choose Equal, Percent (%), or Shares (e.g. 2:1) for each item.
              </p>
            </div>

            <div className="flex items-center justify-end">
              <button
                type="button"
                onClick={() => {
                  const splits = { ...state.splits };
                  state.items.forEach((it) => {
                    const values: Record<string, number> = {};
                    state.people.forEach((p) => (values[p.id] = 1));
                    splits[it.id] = { mode: 'equal', values };
                  });
                  updateState({ splits });
                }}
                className="font-label text-[11px] font-semibold px-3 py-1 bg-sunny-yellow rounded-full border-[1.5px] border-light-outline"
              >
                Split all evenly
              </button>
            </div>

            <section className="flex flex-col gap-gutter-sm">
              {state.items.map((item) => {
                const split = state.splits[item.id] || { mode: 'equal' as SplitMode, values: {} };
                return (
                  <article
                    key={item.id}
                    className="p-gutter-md bg-light-surface-container-lowest rounded-md border-[1.5px] border-light-outline flex flex-col gap-gutter-sm"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-title text-[16px] font-semibold">
                        {item.qty}× {item.name}
                      </span>
                      <span className="font-mono text-[14px] font-bold text-light-primary">
                        {formatPaise(item.amount)}
                      </span>
                    </div>

                    <div className="flex gap-1">
                      {(['equal', 'percent', 'shares'] as SplitMode[]).map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => {
                            const nextValues: Record<string, number> = {};
                            const activePeople = state.people.filter((p) => (split.values[p.id] || 0) > 0);
                            if (mode === 'percent' && activePeople.length > 0) {
                              const even = Math.floor(100 / activePeople.length);
                              activePeople.forEach((p, i) => {
                                nextValues[p.id] = i === 0 ? 100 - even * (activePeople.length - 1) : even;
                              });
                            } else {
                              activePeople.forEach((p) => (nextValues[p.id] = 1));
                            }
                            updateState({
                              splits: { ...state.splits, [item.id]: { mode, values: nextValues } },
                            });
                          }}
                          className={`px-2 py-0.5 rounded-sm border text-[11px] font-label capitalize ${
                            split.mode === mode
                              ? 'bg-butter-tint border-light-outline font-semibold'
                              : 'bg-light-surface-container-low border-light-outline-variant'
                          }`}
                        >
                          {mode}
                        </button>
                      ))}
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {state.people.map((p) => {
                        const val = split.values[p.id] || 0;
                        const active = val > 0;
                        if (split.mode === 'equal') {
                          return (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() => {
                                const nextValues = { ...split.values, [p.id]: active ? 0 : 1 };
                                updateState({
                                  splits: { ...state.splits, [item.id]: { ...split, values: nextValues } },
                                });
                              }}
                              className={`px-3 py-1 rounded-full border-[1.5px] border-light-outline font-label text-[11px] font-semibold ${
                                active
                                  ? 'bg-light-primary text-light-on-primary'
                                  : 'bg-light-surface-container-low text-light-on-surface'
                              }`}
                            >
                              {p.name}
                            </button>
                          );
                        }
                        return (
                          <label
                            key={p.id}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-light-outline bg-light-surface-container-low text-[11px] font-label"
                          >
                            <span>{p.name}</span>
                            <input
                              type="number"
                              min={0}
                              value={val}
                              onChange={(e) => {
                                const nextValues = {
                                  ...split.values,
                                  [p.id]: Math.max(0, parseFloat(e.target.value) || 0),
                                };
                                updateState({
                                  splits: { ...state.splits, [item.id]: { ...split, values: nextValues } },
                                });
                              }}
                              className="w-12 rounded-sm border border-light-outline-variant bg-white px-1 py-0.5 text-right font-mono text-[11px]"
                            />
                            <span>{split.mode === 'percent' ? '%' : '×'}</span>
                          </label>
                        );
                      })}
                    </div>
                  </article>
                );
              })}
            </section>

            <div className="flex gap-gutter-sm pt-2">
              <button
                type="button"
                onClick={() => goToStep(3)}
                className="px-gutter-md py-3 bg-light-surface-container-low rounded-md border-[1.5px] border-light-outline font-label text-[15px] font-semibold"
              >
                Back
              </button>
              <button
                type="button"
                onClick={() => goToStep(5)}
                className="flex-1 py-3 bg-light-primary text-light-on-primary rounded-md border-[1.5px] border-light-outline shadow-[3px_3px_0px_#00210D] font-label text-[15px] font-semibold"
              >
                Next: Settle Up
              </button>
            </div>
          </>
        )}

        {state.step === 5 && (
          <>
            <div className="flex flex-col gap-gutter-xs">
              <h1 className="font-display text-[30px] leading-[34px] font-bold text-light-on-surface">
                Settle up
              </h1>
              <p className="font-body text-[14px] text-light-on-surface-variant">
                {state.merchant} • Paid by <strong>{payer ? payer.name : 'Payer'}</strong> ({state.upiId})
              </p>
            </div>

            {warnings.length > 0 && (
              <div className="p-3 bg-butter-tint text-on-butter-tint rounded-md border-[1.5px] border-light-outline flex flex-col gap-1 text-[12px]">
                <strong className="font-label">Check before settling:</strong>
                {warnings.map((w, i) => (
                  <span key={i}>• {w}</span>
                ))}
              </div>
            )}

            <article className="p-gutter-md bg-sunny-yellow text-on-sunny-yellow rounded-lg border-[1.5px] border-light-outline shadow-[4px_4px_0px_#00210D] flex items-center justify-between">
              <div>
                <span className="font-label text-[11px] font-semibold">TOTAL BILL</span>
                <div className="font-mono text-[28px] leading-[34px] font-bold">
                  {formatPaise(totals.computedTotal)}
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  const lines = [
                    `SplitSnap — ${state.merchant} (${formatPaise(totals.computedTotal)})`,
                    `Paid by: ${payer ? payer.name : 'Payer'} (${state.upiId})`,
                    ...Object.values(breakdown).map((b) => `- ${b.person.name}: ${formatPaise(b.total)}`),
                  ];
                  navigator.clipboard?.writeText(lines.join('\n')).then(() => {
                    setCopied(true);
                    setTimeout(() => setCopied(false), 2000);
                  });
                }}
                className="px-3 py-2 bg-light-primary text-light-on-primary rounded-md border-[1.5px] border-light-outline font-label text-[11px] font-semibold inline-flex items-center gap-1"
              >
                <span className="material-symbols-outlined text-[15px]">content_copy</span>
                {copied ? 'Copied ✓' : 'Copy summary'}
              </button>
            </article>

            <section className="flex flex-col gap-gutter-sm">
              {Object.values(breakdown).map((b) => {
                const isPayer = b.person.id === state.payerId;
                const isSettled = isPayer || state.settledIds.includes(b.person.id);
                const upiUrl = buildUpiLink(
                  state.upiId,
                  state.payeeName || (payer ? payer.name : 'SplitSnap'),
                  b.total,
                  state.merchant
                );
                return (
                  <article
                    key={b.person.id}
                    className="p-gutter-md bg-light-surface-container-lowest rounded-md border-[1.5px] border-light-outline flex flex-col gap-gutter-sm"
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="font-title text-[16px] font-semibold">{b.person.name}</span>
                        {isPayer && (
                          <span className="px-2 py-0.5 bg-mint-tint text-on-mint-tint rounded-full border border-light-outline font-label text-[11px] font-semibold">
                            Payer
                          </span>
                        )}
                      </div>
                      <span className="font-mono text-[18px] font-bold text-light-primary">
                        {formatPaise(b.total)}
                      </span>
                    </div>
                    <div className="font-body text-[12px] text-light-on-surface-variant">
                      Items: {formatPaise(b.itemsSubtotal)} • Extra (Tax/Svc/Disc): {formatPaise(b.extraShare)}
                    </div>
                    {!isPayer && (
                      <div className="flex items-center gap-2 pt-1">
                        <a
                          href={upiUrl}
                          className="flex-1 text-center py-2 bg-mint-tint text-on-mint-tint rounded-md border-[1.5px] border-light-outline font-label text-[11px] font-semibold hover:bg-sunny-yellow"
                        >
                          Pay via UPI
                        </a>
                        <button
                          type="button"
                          onClick={() => {
                            const settledIds = state.settledIds.includes(b.person.id)
                              ? state.settledIds.filter((x) => x !== b.person.id)
                              : [...state.settledIds, b.person.id];
                            updateState({ settledIds });
                          }}
                          className={`px-3 py-2 rounded-md border-[1.5px] border-light-outline font-label text-[11px] font-semibold ${
                            isSettled
                              ? 'bg-light-primary text-light-on-primary'
                              : 'bg-light-surface-container-low'
                          }`}
                        >
                          {isSettled ? 'Mark as paid ✓' : 'Mark as paid'}
                        </button>
                      </div>
                    )}
                  </article>
                );
              })}
            </section>

            <div className="flex gap-gutter-sm pt-2">
              <button
                type="button"
                onClick={() => goToStep(4)}
                className="px-gutter-md py-3 bg-light-surface-container-low rounded-md border-[1.5px] border-light-outline font-label text-[15px] font-semibold"
              >
                Back
              </button>
              <button
                type="button"
                onClick={resetAll}
                className="flex-1 py-3 bg-light-primary text-light-on-primary rounded-md border-[1.5px] border-light-outline shadow-[3px_3px_0px_#00210D] font-label text-[15px] font-semibold"
              >
                Start New Split
              </button>
            </div>
          </>
        )}
      </main>

      <footer className="pt-gutter-sm border-t border-light-outline-variant flex items-center justify-between gap-gutter-sm">
        <span className="font-label text-[11px] font-semibold text-light-on-surface-variant">
          No account needed • Stays in browser
        </span>
        <button
          type="button"
          onClick={resetAll}
          className="font-mono text-[12px] font-bold text-light-primary hover:underline"
        >
          Reset
        </button>
      </footer>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        onChange={handleFileChange}
        className="hidden"
        aria-hidden="true"
      />
      <input
        ref={qrInputRef}
        type="file"
        accept="image/*"
        onChange={handleQrUpload}
        className="hidden"
        aria-hidden="true"
      />
    </div>
  );
}
