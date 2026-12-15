/**
 * Split calculator in integer paise (browser + Node compatible).
 * Implements Section 6 and Section 8 of split-bill-mvp.md.
 */
(function (root) {
  "use strict";

  const WEIGHT_SCALE = 1000;

  /**
   * Parse a rupee string or number into integer paise without float drift.
   */
  function rupeesToPaise(raw) {
    if (typeof raw === "number") {
      if (!Number.isFinite(raw)) return 0;
      return Math.round(raw * 100);
    }
    const text = String(raw ?? "").trim().replace(/[₹,\s]/g, "");
    if (!text) return 0;
    const match = text.match(/^([+-])?(\d*)(?:\.(\d*))?$/);
    if (!match) return 0;
    const sign = match[1] === "-" ? -1 : 1;
    const wholeStr = match[2] || "0";
    const fracStr = (match[3] || "").padEnd(3, "0");
    const whole = Number.parseInt(wholeStr, 10) || 0;
    const twoDigits = Number.parseInt(fracStr.slice(0, 2), 10) || 0;
    const roundDigit = Number.parseInt(fracStr[2] || "0", 10) || 0;
    const paise = whole * 100 + twoDigits + (roundDigit >= 5 ? 1 : 0);
    return sign * paise;
  }

  /**
   * Format integer paise to plain 2-decimal rupee string (e.g. "240.00").
   */
  function paiseToRupeesText(paise) {
    const value = Math.round(Number(paise) || 0);
    const sign = value < 0 ? "-" : "";
    const abs = Math.abs(value);
    const whole = Math.floor(abs / 100);
    const frac = String(abs % 100).padStart(2, "0");
    return `${sign}${whole}.${frac}`;
  }

  /**
   * Format integer paise as Indian Rupee display text (e.g. "₹240.00").
   */
  function formatINR(paise) {
    const value = Math.round(Number(paise) || 0);
    const sign = value < 0 ? "-" : "";
    const abs = Math.abs(value);
    const whole = Math.floor(abs / 100);
    const frac = String(abs % 100).padStart(2, "0");
    return `${sign}₹${whole.toLocaleString("en-IN")}.${frac}`;
  }

  /**
   * Allocate an integer paise total across weighted entries.
   * Rounds down toward zero and distributes leftover paise one at a time
   * to entries with the largest remainder so shares sum strictly to totalPaise.
   *
   * @param {number} totalPaise
   * @param {Array<{id: string, weight: number}>} entries
   * @returns {Record<string, number>}
   */
  function allocateProportional(totalPaise, entries) {
    const result = {};
    for (const entry of entries) {
      result[entry.id] = 0;
    }

    const total = Math.trunc(Number(totalPaise) || 0);
    if (total === 0 || entries.length === 0) {
      return result;
    }

    const scaled = entries.map((entry, idx) => ({
      id: entry.id,
      idx,
      weight: BigInt(Math.max(0, Math.round((Number(entry.weight) || 0) * WEIGHT_SCALE))),
    }));

    const sumWeight = scaled.reduce((acc, e) => acc + e.weight, 0n);
    if (sumWeight <= 0n) {
      return result;
    }

    const sign = total < 0 ? -1 : 1;
    const absTotal = BigInt(Math.abs(total));

    let baseSum = 0n;
    const rows = scaled.map((entry) => {
      const numerator = absTotal * entry.weight;
      const base = numerator / sumWeight;
      const remainder = numerator % sumWeight;
      baseSum += base;
      return {
        id: entry.id,
        idx: entry.idx,
        base: Number(base),
        remainder,
      };
    });

    const leftover = Number(absTotal - baseSum);
    rows.sort((a, b) => {
      if (a.remainder === b.remainder) {
        return a.idx - b.idx;
      }
      return a.remainder > b.remainder ? -1 : 1;
    });

    for (let i = 0; i < leftover; i += 1) {
      rows[i].base += 1;
    }

    for (const row of rows) {
      result[row.id] = row.base === 0 ? 0 : sign * row.base;
    }
    return result;
  }

  /**
   * Compute per-person shares for a single receipt item.
   */
  function computeItemAllocation(item, people, splitConfig) {
    const peopleById = new Map(people.map((p) => [p.id, p]));
    const mode = splitConfig?.mode || "equal";
    const values = splitConfig?.values || {};

    const selectedIds = Object.keys(values).filter((pid) => peopleById.has(pid));
    if (selectedIds.length === 0) {
      return {
        mode,
        selectedIds: [],
        shares: {},
        valid: false,
        error: `"${item.name || "Untitled item"}" has nobody assigned.`,
      };
    }

    if (mode === "equal") {
      const entries = selectedIds.map((id) => ({ id, weight: 1 }));
      return {
        mode,
        selectedIds,
        shares: allocateProportional(item.amount, entries),
        valid: true,
        error: null,
      };
    }

    if (mode === "percent") {
      let pctSum = 0;
      const entries = [];
      for (const id of selectedIds) {
        const pct = Number(values[id] ?? 0);
        if (!Number.isFinite(pct) || pct < 0) {
          return {
            mode,
            selectedIds,
            shares: {},
            valid: false,
            error: `"${item.name}" has an invalid negative percentage.`,
          };
        }
        pctSum += pct;
        entries.push({ id, weight: pct });
      }

      if (Math.abs(pctSum - 100) > 0.05) {
        return {
          mode,
          selectedIds,
          shares: {},
          valid: false,
          error: `"${item.name}" percentages total ${Number(pctSum.toFixed(2))}%, must equal 100%.`,
        };
      }

      return {
        mode,
        selectedIds,
        shares: allocateProportional(item.amount, entries),
        valid: true,
        error: null,
      };
    }

    // "shares" mode
    let shareSum = 0;
    const entries = [];
    for (const id of selectedIds) {
      const w = Number(values[id] ?? 0);
      if (!Number.isFinite(w) || w < 0) {
        return {
          mode,
          selectedIds,
          shares: {},
          valid: false,
          error: `"${item.name}" has an invalid share value.`,
        };
      }
      shareSum += w;
      entries.push({ id, weight: w });
    }

    if (shareSum <= 0) {
      return {
        mode,
        selectedIds,
        shares: {},
        valid: false,
        error: `"${item.name}" shares must total more than 0.`,
      };
    }

    return {
      mode,
      selectedIds,
      shares: allocateProportional(item.amount, entries),
      valid: true,
      error: null,
    };
  }

  /**
   * Compute full bill breakdown, validation errors, and reconciliation warnings.
   */
  function computeBillSplit(bill) {
    const items = Array.isArray(bill?.items) ? bill.items : [];
    const people = Array.isArray(bill?.people) ? bill.people : [];
    const splits = bill?.splits || {};

    const tax = Math.trunc(Number(bill?.tax) || 0);
    const service = Math.trunc(Number(bill?.service) || 0);
    const discount = Math.trunc(Number(bill?.discount) || 0);
    const printedTotal = Math.trunc(Number(bill?.total) || 0);

    const itemsSum = items.reduce((acc, item) => acc + Math.trunc(Number(item.amount) || 0), 0);
    const extra = tax + service - discount;
    const computedTotal = itemsSum + extra;
    const totalDiff = computedTotal - printedTotal;

    const errors = [];
    const warnings = [];

    if (items.length === 0) {
      errors.push("Add at least one item on the Review screen.");
    }
    if (people.length === 0) {
      errors.push("Add at least one person on the People screen.");
    }
    if (people.length > 0 && !people.some((p) => p.id === bill?.payerId)) {
      errors.push("Select who paid the bill on the People screen.");
    }

    if (printedTotal > 0 && totalDiff !== 0) {
      const relation = totalDiff > 0 ? "higher than" : "lower than";
      warnings.push(
        `Items + extra (${formatINR(computedTotal)}) is ${formatINR(Math.abs(totalDiff))} ${relation} printed total (${formatINR(printedTotal)}).`
      );
    }
    if (computedTotal < 0) {
      warnings.push("Discount exceeds items + tax + service charge.");
    }

    const subtotalByPerson = {};
    const breakdownByPerson = {};
    for (const person of people) {
      subtotalByPerson[person.id] = 0;
      breakdownByPerson[person.id] = [];
    }

    const itemAllocations = {};
    for (const item of items) {
      const alloc = computeItemAllocation(item, people, splits[item.id]);
      itemAllocations[item.id] = alloc;
      if (!alloc.valid && alloc.error) {
        errors.push(alloc.error);
        continue;
      }
      for (const pid of alloc.selectedIds) {
        const share = alloc.shares[pid] || 0;
        subtotalByPerson[pid] = (subtotalByPerson[pid] || 0) + share;
        if (share !== 0 || alloc.selectedIds.includes(pid)) {
          breakdownByPerson[pid].push({
            itemId: item.id,
            itemName: item.name,
            amount: share,
          });
        }
      }
    }

    const totalSubtotals = Object.values(subtotalByPerson).reduce((a, b) => a + b, 0);
    let extraShares = {};
    if (people.length > 0) {
      if (totalSubtotals > 0) {
        extraShares = allocateProportional(
          extra,
          people.map((p) => ({ id: p.id, weight: subtotalByPerson[p.id] || 0 }))
        );
      } else {
        extraShares = allocateProportional(
          extra,
          people.map((p) => ({ id: p.id, weight: 1 }))
        );
      }
    }

    const personRows = people.map((person) => {
      const subtotal = subtotalByPerson[person.id] || 0;
      const extraShare = extraShares[person.id] || 0;
      const total = subtotal + extraShare;
      return {
        id: person.id,
        name: person.name,
        isPayer: person.id === bill?.payerId,
        subtotal,
        extraShare,
        total,
        itemBreakdown: breakdownByPerson[person.id] || [],
      };
    });

    return {
      itemsSum,
      tax,
      service,
      discount,
      extra,
      computedTotal,
      printedTotal,
      totalDiff,
      itemAllocations,
      personRows,
      errors,
      warnings,
      isReady: errors.length === 0,
    };
  }

  const api = {
    rupeesToPaise,
    paiseToRupeesText,
    formatINR,
    allocateProportional,
    computeItemAllocation,
    computeBillSplit,
  };

  if (typeof window !== "undefined") {
    window.SplitCalc = api;
  }
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
