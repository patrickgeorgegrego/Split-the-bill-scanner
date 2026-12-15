'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  AVATAR_COLORS,
  DEFAULT_STATE,
  STORAGE_KEY,
  SplitSnapState,
  buildUpiLink,
  formatINR,
  getPersonBreakdown,
  getTotals,
  mockParseReceipt,
} from '@/lib/splitsnap';

const STEP_LABELS = ['Scan', 'Review', 'People', 'Assign', 'Settle'];

export default function SplitSnapPage() {
  const [state, setState] = useState<SplitSnapState>(DEFAULT_STATE);
  const [hydrated, setHydrated] = useState(false);
  const [newPersonName, setNewPersonName] = useState('');
  const [copied, setCopied] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        setState({ ...DEFAULT_STATE, ...JSON.parse(raw) });
      }
    } catch {
      // ignore storage errors
    }
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // ignore storage errors
    }
  }, [state, hydrated]);

  const updateState = (patch: Partial<SplitSnapState>) => {
    setState((prev) => ({ ...prev, ...patch }));
  };

  const goToStep = (step: number) => {
    updateState({ step: Math.max(1, Math.min(5, step)) });
  };

  const resetAll = () => {
    const fresh = JSON.parse(JSON.stringify(DEFAULT_STATE)) as SplitSnapState;
    setState(fresh);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const parsed = mockParseReceipt(file.name);
    updateState({ ...parsed, step: 2, settledIds: [] });
    e.target.value = '';
  };

  const totals = getTotals(state);
  const breakdown = getPersonBreakdown(state);
  const payer = state.people.find((p) => p.id === state.payerId) || state.people[0];
  const unassignedCount = state.items.filter((it) => !it.assignedTo || it.assignedTo.length === 0).length;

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

        {/* 5-Step Progress Strip */}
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
                Point your camera at any paper bill. We pull out every item and total so you can assign shares and send UPI links.
              </p>
            </div>

            <article className="w-full p-gutter-lg bg-sunny-yellow text-on-sunny-yellow rounded-lg border-[1.5px] border-light-outline shadow-[4px_4px_0px_#00210D] flex flex-col gap-gutter-md">
              <header className="flex items-center justify-between gap-gutter-sm">
                <span className="font-mono text-[12px] font-bold px-gutter-sm py-gutter-xs bg-mint-tint text-on-mint-tint border-[1.5px] border-light-outline rounded-full">
                  CAMERA READY
                </span>
                <span className="font-mono text-[12px] font-bold text-on-sunny-yellow">INR ₹ • UPI</span>
              </header>

              <div className="relative w-full py-gutter-xl px-gutter-md bg-butter-tint rounded-md border-[1.5px] border-dashed border-light-outline flex flex-col items-center justify-center gap-gutter-sm text-center">
                <div className="w-14 h-14 rounded-md bg-light-primary text-light-on-primary border-[1.5px] border-light-outline flex items-center justify-center">
                  <span className="material-symbols-outlined text-[28px]" aria-hidden="true">
                    document_scanner
                  </span>
                </div>
                <h2 className="font-headline text-[22px] leading-[28px] font-bold text-on-butter-tint">
                  Frame the full receipt
                </h2>
                <p className="font-body text-[14px] leading-[20px] text-on-butter-tint max-w-[26ch]">
                  Keep item names, quantities, and the final total inside the frame.
                </p>
              </div>

              <button
                type="button"
                onClick={() => {
                  if (fileInputRef.current) {
                    fileInputRef.current.setAttribute('capture', 'environment');
                    fileInputRef.current.click();
                  }
                }}
                className="w-full inline-flex items-center justify-center gap-gutter-sm px-gutter-lg py-3.5 bg-light-primary text-light-on-primary font-label text-[15px] font-semibold rounded-md border-[1.5px] border-light-outline shadow-[3px_3px_0px_#00210D] hover:bg-light-on-surface active:translate-x-[2px] active:translate-y-[2px] active:shadow-none transition-transform"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  photo_camera
                </span>
                <span>Snap receipt</span>
              </button>
            </article>

            <section aria-label="Alternative ways to start" className="flex flex-col gap-gutter-sm">
              <div
                role="button"
                tabIndex={0}
                onClick={() => {
                  if (fileInputRef.current) {
                    fileInputRef.current.removeAttribute('capture');
                    fileInputRef.current.click();
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    if (fileInputRef.current) {
                      fileInputRef.current.removeAttribute('capture');
                      fileInputRef.current.click();
                    }
                  }
                }}
                className="w-full p-gutter-md bg-light-surface-container-low text-light-on-surface rounded-md border-[1.5px] border-light-outline hover:bg-butter-tint transition-colors cursor-pointer flex items-center justify-between gap-gutter-md"
              >
                <div className="flex items-center gap-gutter-md">
                  <span className="w-10 h-10 rounded-md bg-mint-tint text-on-mint-tint border-[1.5px] border-light-outline inline-flex items-center justify-center shrink-0">
                    <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                      photo_library
                    </span>
                  </span>
                  <div>
                    <h3 className="font-title text-[16px] font-semibold text-light-on-surface">Upload from gallery</h3>
                    <p className="font-body text-[14px] text-light-on-surface-variant">Pick a photo or screenshot</p>
                  </div>
                </div>
                <span className="material-symbols-outlined text-[18px] text-light-primary" aria-hidden="true">
                  arrow_forward
                </span>
              </div>

              <article className="w-full p-gutter-md bg-light-surface-container-lowest text-light-on-surface rounded-md border-[1.5px] border-light-outline flex items-center justify-between gap-gutter-md">
                <div className="flex items-center gap-gutter-md min-w-0">
                  <span className="w-10 h-10 rounded-md bg-butter-tint text-on-butter-tint border-[1.5px] border-light-outline inline-flex items-center justify-center shrink-0">
                    <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                      restaurant
                    </span>
                  </span>
                  <div className="min-w-0">
                    <h3 className="font-title text-[16px] font-semibold text-light-on-surface">No receipt?</h3>
                    <p className="font-body text-[14px] text-light-on-surface-variant">Test with a sample bill</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const fresh = JSON.parse(JSON.stringify(DEFAULT_STATE)) as SplitSnapState;
                    fresh.step = 2;
                    setState(fresh);
                  }}
                  className="shrink-0 px-gutter-md py-gutter-sm bg-mint-tint text-on-mint-tint font-label text-[13px] font-semibold rounded-md border-[1.5px] border-light-outline hover:bg-sunny-yellow hover:text-on-sunny-yellow transition-colors"
                >
                  Try sample
                </button>
              </article>
            </section>
          </>
        )}

        {state.step === 2 && (
          <>
            <div className="flex flex-col gap-gutter-xs">
              <h1 className="font-display text-[30px] leading-[34px] font-bold text-light-on-surface">
                Review receipt
              </h1>
              <p className="font-body text-[14px] text-light-on-surface-variant">
                Check item names, quantities, and tax before splitting.
              </p>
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
                  onClick={() =>
                    updateState({
                      items: [
                        ...state.items,
                        { id: 'item-' + Date.now(), name: 'New Item', qty: 1, price: 0, assignedTo: [] },
                      ],
                    })
                  }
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
                          i === idx ? { ...it, qty: parseFloat(e.target.value) || 1 } : it
                        );
                        updateState({ items });
                      }}
                      className="w-14 rounded-sm border border-light-outline-variant bg-white px-2 py-1.5 text-center font-mono text-[12px]"
                    />
                    <input
                      type="number"
                      step="0.01"
                      min={0}
                      value={item.price}
                      aria-label="Price"
                      onChange={(e) => {
                        const items = state.items.map((it, i) =>
                          i === idx ? { ...it, price: parseFloat(e.target.value) || 0 } : it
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
                  <span className="font-label text-[11px] font-semibold">GST / Tax (₹)</span>
                  <input
                    type="number"
                    step="0.01"
                    min={0}
                    value={state.tax}
                    onChange={(e) => updateState({ tax: parseFloat(e.target.value) || 0 })}
                    className="rounded-sm border border-light-outline bg-white px-2 py-1.5 font-mono text-[12px]"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-label text-[11px] font-semibold">Tip (₹)</span>
                  <input
                    type="number"
                    step="0.01"
                    min={0}
                    value={state.tip}
                    onChange={(e) => updateState({ tip: parseFloat(e.target.value) || 0 })}
                    className="rounded-sm border border-light-outline bg-white px-2 py-1.5 font-mono text-[12px]"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-label text-[11px] font-semibold">Discount (₹)</span>
                  <input
                    type="number"
                    step="0.01"
                    min={0}
                    value={state.discount}
                    onChange={(e) => updateState({ discount: parseFloat(e.target.value) || 0 })}
                    className="rounded-sm border border-light-outline bg-white px-2 py-1.5 font-mono text-[12px]"
                  />
                </label>
              </div>
              <div className="pt-2 border-t border-light-outline flex items-center justify-between">
                <span className="font-title text-[16px] font-semibold">Grand Total</span>
                <span className="font-mono text-[18px] font-bold text-light-primary">
                  {formatINR(totals.grandTotal)}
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
                Add everyone sharing this bill and pick who paid.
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
                        onClick={() => updateState({ payerId: p.id })}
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
                            const items = state.items.map((it) => ({
                              ...it,
                              assignedTo: it.assignedTo.filter((pid) => pid !== p.id),
                            }));
                            updateState({ people, payerId, items });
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

            <section className="p-gutter-md bg-light-surface-container-low rounded-md border-[1.5px] border-light-outline flex flex-col gap-gutter-xs">
              <label className="flex flex-col gap-1">
                <span className="font-label text-[11px] font-semibold text-light-on-surface-variant">
                  PAYER UPI ID (FOR SETTLE LINKS)
                </span>
                <input
                  type="text"
                  value={state.upiId}
                  onChange={(e) => updateState({ upiId: e.target.value })}
                  placeholder="name@upi"
                  className="rounded-sm border border-light-outline bg-white px-3 py-2 font-mono text-[12px]"
                />
              </label>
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
                Tap people on each item to split its cost.
              </p>
            </div>

            <div className="flex items-center justify-between gap-2">
              <span
                className={`font-label text-[11px] font-semibold px-2.5 py-1 rounded-full border border-light-outline ${
                  unassignedCount > 0 ? 'bg-butter-tint text-on-butter-tint' : 'bg-mint-tint text-on-mint-tint'
                }`}
              >
                {unassignedCount > 0 ? `${unassignedCount} unassigned item(s)` : 'All items assigned ✓'}
              </span>
              <button
                type="button"
                onClick={() => {
                  const allIds = state.people.map((p) => p.id);
                  updateState({ items: state.items.map((it) => ({ ...it, assignedTo: [...allIds] })) });
                }}
                className="font-label text-[11px] font-semibold px-3 py-1 bg-sunny-yellow rounded-full border-[1.5px] border-light-outline"
              >
                Split all evenly
              </button>
            </div>

            <section className="flex flex-col gap-gutter-sm">
              {state.items.map((item, idx) => (
                <article
                  key={item.id}
                  className="p-gutter-md bg-light-surface-container-lowest rounded-md border-[1.5px] border-light-outline flex flex-col gap-gutter-sm"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-title text-[16px] font-semibold">
                      {item.qty}× {item.name}
                    </span>
                    <span className="font-mono text-[14px] font-bold text-light-primary">
                      {formatINR(item.price)}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {state.people.map((p) => {
                      const active = (item.assignedTo || []).includes(p.id);
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => {
                            const items = state.items.map((it, i) => {
                              if (i !== idx) return it;
                              const exists = it.assignedTo.includes(p.id);
                              const assignedTo = exists
                                ? it.assignedTo.filter((id) => id !== p.id)
                                : [...it.assignedTo, p.id];
                              return { ...it, assignedTo };
                            });
                            updateState({ items });
                          }}
                          className={`px-3 py-1 rounded-full border-[1.5px] border-light-outline font-label text-[11px] font-semibold transition-colors ${
                            active
                              ? 'bg-light-primary text-light-on-primary'
                              : 'bg-light-surface-container-low text-light-on-surface'
                          }`}
                        >
                          {p.name}
                        </button>
                      );
                    })}
                  </div>
                </article>
              ))}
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
                {state.merchant} • Paid by <strong>{payer ? payer.name : 'Payer'}</strong>
              </p>
            </div>

            <article className="p-gutter-md bg-sunny-yellow text-on-sunny-yellow rounded-lg border-[1.5px] border-light-outline shadow-[4px_4px_0px_#00210D] flex items-center justify-between">
              <div>
                <span className="font-label text-[11px] font-semibold">TOTAL BILL</span>
                <div className="font-mono text-[28px] leading-[34px] font-bold">
                  {formatINR(totals.grandTotal)}
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  const lines = [
                    `SplitSnap — ${state.merchant} (${formatINR(totals.grandTotal)})`,
                    `Paid by: ${payer ? payer.name : 'Payer'}`,
                    ...Object.values(breakdown).map((b) => `- ${b.person.name}: ${formatINR(b.total)}`),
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
                  payer ? payer.name : 'SplitSnap',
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
                        {formatINR(b.total)}
                      </span>
                    </div>
                    <div className="font-body text-[12px] text-light-on-surface-variant">
                      Items: {formatINR(b.itemsSubtotal)} • Tax/Tip: {formatINR(b.taxShare + b.tipShare)}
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
                          {isSettled ? 'Settled ✓' : 'Mark settled'}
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

      {/* Minimal Footer Note */}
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
    </div>
  );
}
