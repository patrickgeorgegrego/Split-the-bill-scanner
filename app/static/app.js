/**
 * SplitBill frontend state & 5-screen mobile-first controller.
 * Data model & screens match split-bill-mvp.md Sections 5–9.
 */
(function () {
  "use strict";

  const {
    rupeesToPaise,
    paiseToRupeesText,
    formatINR,
    computeItemAllocation,
    computeBillSplit,
  } = window.SplitCalc;

  const { buildUpiLink, decodeUpiQrFromFile } = window.UpiHelper;

  const SCREENS = ["scan", "review", "people", "assign", "settle"];

  let nextItemSeq = 1;
  let nextPersonSeq = 1;

  // Core data model matching split-bill-mvp.md Section 6 (all money in integer paise)
  const bill = {
    items: [],
    tax: 0,
    service: 0,
    discount: 0,
    total: 0,
    people: [],
    payerId: "",
    splits: {},
    upiId: "",
    payeeName: "",
  };

  // Ephemeral UI state (lost on refresh by design)
  const ui = {
    screen: "scan",
    selectedFile: null,
    receiptPreviewUrl: "",
    scanBusy: false,
    scanNotice: null,
    isSampleData: false,
    verified: false,
    verificationNote: "",
    activeAssignItemId: null,
    paid: {},
    note: "Dinner",
    qrDataUrl: "",
    qrMessage: "",
    showQrFor: {},
  };

  // DOM refs
  const els = {
    engineBadge: document.getElementById("engine-badge"),
    stepPills: Array.from(document.querySelectorAll(".step-pill")),
    screens: Object.fromEntries(
      SCREENS.map((name) => [name, document.getElementById(`screen-${name}`)])
    ),
    receiptDropzone: document.getElementById("receipt-dropzone"),
    receiptFile: document.getElementById("receipt-file"),
    receiptUploadEmpty: document.getElementById("receipt-upload-empty"),
    receiptPreviewWrap: document.getElementById("receipt-preview-wrap"),
    receiptPreviewImg: document.getElementById("receipt-preview-img"),
    receiptFileName: document.getElementById("receipt-file-name"),
    btnScanReceipt: document.getElementById("btn-scan-receipt"),
    btnLoadSample: document.getElementById("btn-load-sample"),
    btnManualEntry: document.getElementById("btn-manual-entry"),
    scanStatus: document.getElementById("scan-status"),

    btnAddItem: document.getElementById("btn-add-item"),
    reviewSampleBanner: document.getElementById("review-sample-banner"),
    itemsList: document.getElementById("items-list"),
    inputTax: document.getElementById("input-tax"),
    inputService: document.getElementById("input-service"),
    inputDiscount: document.getElementById("input-discount"),
    inputTotal: document.getElementById("input-total"),
    recItemsSum: document.getElementById("rec-items-sum"),
    recExtraSum: document.getElementById("rec-extra-sum"),
    recCalcTotal: document.getElementById("rec-calc-total"),
    recMismatchBanner: document.getElementById("rec-mismatch-banner"),
    recMismatchText: document.getElementById("rec-mismatch-text"),
    btnSyncTotal: document.getElementById("btn-sync-total"),

    btnAddDemoPeople: document.getElementById("btn-add-demo-people"),
    addPersonForm: document.getElementById("add-person-form"),
    inputPersonName: document.getElementById("input-person-name"),
    peopleList: document.getElementById("people-list"),

    assignProgress: document.getElementById("assign-progress"),
    btnSplitAllEqual: document.getElementById("btn-split-all-equal"),
    assignList: document.getElementById("assign-list"),

    settleValidation: document.getElementById("settle-validation"),
    qrFile: document.getElementById("qr-file"),
    qrStatus: document.getElementById("qr-status"),
    inputUpiId: document.getElementById("input-upi-id"),
    inputPayeeName: document.getElementById("input-payee-name"),
    inputUpiNote: document.getElementById("input-upi-note"),
    settleSummaryMeta: document.getElementById("settle-summary-meta"),
    settleTotalBadge: document.getElementById("settle-total-badge"),
    settleList: document.getElementById("settle-list"),

    btnPrevStep: document.getElementById("btn-prev-step"),
    btnNextStep: document.getElementById("btn-next-step"),
    bottomTotal: document.getElementById("bottom-total"),
  };

  function escapeHtml(text) {
    return String(text ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function makeItemId() {
    const id = `item_${nextItemSeq}`;
    nextItemSeq += 1;
    return id;
  }

  function makePersonId() {
    const id = `p${nextPersonSeq}`;
    nextPersonSeq += 1;
    return id;
  }

  function init() {
    bindEvents();
    checkHealth();
    syncReviewChargeInputs();
    els.inputUpiNote.value = ui.note;
    renderAll();
  }

  async function checkHealth() {
    try {
      const resp = await fetch("/api/health");
      if (!resp.ok) throw new Error("Health check failed");
      const data = await resp.json();
      els.engineBadge.textContent = data.scanner || "OpenCV + RapidOCR";
      els.engineBadge.className = "badge badge-ok";
    } catch {
      els.engineBadge.textContent = "Backend Offline";
      els.engineBadge.className = "badge badge-muted";
    }
  }

  function bindEvents() {
    // Stepper & bottom navigation
    els.stepPills.forEach((pill) => {
      pill.addEventListener("click", () => goToScreen(pill.dataset.screen));
    });
    els.btnPrevStep.addEventListener("click", () => {
      const idx = SCREENS.indexOf(ui.screen);
      if (idx > 0) goToScreen(SCREENS[idx - 1]);
    });
    els.btnNextStep.addEventListener("click", () => {
      const idx = SCREENS.indexOf(ui.screen);
      if (idx < SCREENS.length - 1) goToScreen(SCREENS[idx + 1]);
    });

    // Screen 1: Scan
    els.receiptFile.addEventListener("change", (e) => {
      const file = e.target.files?.[0];
      if (file) setSelectedReceiptFile(file);
    });

    ["dragenter", "dragover"].forEach((evt) => {
      els.receiptDropzone.addEventListener(evt, (e) => {
        e.preventDefault();
        els.receiptDropzone.classList.add("dragover");
      });
    });
    ["dragleave", "drop"].forEach((evt) => {
      els.receiptDropzone.addEventListener(evt, (e) => {
        e.preventDefault();
        els.receiptDropzone.classList.remove("dragover");
      });
    });
    els.receiptDropzone.addEventListener("drop", (e) => {
      const file = e.dataTransfer?.files?.[0];
      if (file) setSelectedReceiptFile(file);
    });

    els.btnScanReceipt.addEventListener("click", handleScanClick);
    els.btnLoadSample.addEventListener("click", handleLoadSample);
    els.btnManualEntry.addEventListener("click", () => {
      if (bill.items.length === 0) {
        bill.items.push({ id: makeItemId(), name: "", qty: 1, amount: 0 });
      }
      ui.isSampleData = false;
      goToScreen("review");
    });

    // Screen 2: Review
    els.btnAddItem.addEventListener("click", () => {
      const newItem = { id: makeItemId(), name: "", qty: 1, amount: 0 };
      bill.items.push(newItem);
      renderReviewItems();
      updateReviewReconciliation();
      updateBottomBar();
      const firstInput = els.itemsList.querySelector(
        `[data-item-id="${newItem.id}"] input[data-field="name"]`
      );
      if (firstInput) firstInput.focus();
    });

    const chargeBindings = [
      [els.inputTax, "tax"],
      [els.inputService, "service"],
      [els.inputDiscount, "discount"],
      [els.inputTotal, "total"],
    ];
    for (const [inputEl, field] of chargeBindings) {
      inputEl.addEventListener("input", () => {
        bill[field] = Math.max(0, rupeesToPaise(inputEl.value));
        updateReviewReconciliation();
        updateBottomBar();
      });
      inputEl.addEventListener("blur", () => {
        inputEl.value = bill[field] ? paiseToRupeesText(bill[field]) : "";
      });
    }

    els.btnSyncTotal.addEventListener("click", () => {
      const summary = computeBillSplit(bill);
      bill.total = Math.max(0, summary.computedTotal);
      els.inputTotal.value = bill.total ? paiseToRupeesText(bill.total) : "";
      updateReviewReconciliation();
      updateBottomBar();
    });

    // Screen 3: People
    els.addPersonForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const name = els.inputPersonName.value.trim();
      if (!name) return;
      addPerson(name);
      els.inputPersonName.value = "";
      els.inputPersonName.focus();
      renderPeople();
      updateBottomBar();
    });

    els.btnAddDemoPeople.addEventListener("click", () => {
      const defaults = ["Asha", "Ravi", "Kiran"];
      const existing = new Set(bill.people.map((p) => p.name.toLowerCase()));
      for (const name of defaults) {
        if (!existing.has(name.toLowerCase())) {
          addPerson(name);
        }
      }
      renderPeople();
      updateBottomBar();
    });

    // Screen 4: Assign
    els.btnSplitAllEqual.addEventListener("click", () => {
      if (bill.people.length === 0) return;
      for (const item of bill.items) {
        const values = {};
        for (const p of bill.people) {
          values[p.id] = 1;
        }
        bill.splits[item.id] = { mode: "equal", values };
      }
      renderAssign();
      updateBottomBar();
    });

    // Screen 5: Settle
    els.qrFile.addEventListener("change", handleQrUpload);
    els.inputUpiId.addEventListener("input", () => {
      bill.upiId = els.inputUpiId.value.trim();
      renderSettleList();
    });
    els.inputPayeeName.addEventListener("input", () => {
      bill.payeeName = els.inputPayeeName.value.trim();
      renderSettleList();
    });
    els.inputUpiNote.addEventListener("input", () => {
      ui.note = els.inputUpiNote.value.trim() || "Dinner";
      renderSettleList();
    });
  }

  function setSelectedReceiptFile(file) {
    ui.selectedFile = file;
    if (ui.receiptPreviewUrl) {
      URL.revokeObjectURL(ui.receiptPreviewUrl);
    }
    ui.receiptPreviewUrl = URL.createObjectURL(file);
    els.receiptPreviewImg.src = ui.receiptPreviewUrl;
    els.receiptFileName.textContent = file.name;
    els.receiptUploadEmpty.classList.add("hidden");
    els.receiptPreviewWrap.classList.remove("hidden");
    setScanStatus(null);
  }

  async function handleScanClick() {
    if (!ui.selectedFile) {
      setScanStatus(
        "warn",
        "Pick or take a receipt photo first — or click 'Load Sample Receipt' below."
      );
      return;
    }

    ui.scanBusy = true;
    els.btnScanReceipt.disabled = true;
    els.btnScanReceipt.textContent = "Scanning receipt…";
    setScanStatus("muted", "Uploading receipt and extracting line items…");

    try {
      const formData = new FormData();
      formData.append("image", ui.selectedFile);
      formData.append("mode", "opencv");

      const resp = await fetch("/api/scan", {
        method: "POST",
        body: formData,
      });
      if (!resp.ok) {
        throw new Error(`Server responded with ${resp.status}`);
      }
      const data = await resp.json();
      applyScannedBill(data);
      goToScreen("review");
    } catch (err) {
      // Fallback to built-in sample bill if backend/network fails completely
      try {
        const sampleResp = await fetch("/api/sample");
        if (sampleResp.ok) {
          const sampleData = await sampleResp.json();
          applyScannedBill({
            ...sampleData,
            is_sample: true,
            notice: `Scan request failed (${err.message}). Loaded sample data so you can continue.`,
          });
          goToScreen("review");
          return;
        }
      } catch {
        // Ignore secondary failure and show clear client-side fallback
      }
      setScanStatus("danger", `Could not scan receipt: ${err.message}`);
    } finally {
      ui.scanBusy = false;
      els.btnScanReceipt.disabled = false;
      els.btnScanReceipt.textContent = "Scan Receipt (OpenCV OCR)";
    }
  }

  async function handleLoadSample() {
    els.btnLoadSample.disabled = true;
    try {
      const resp = await fetch("/api/sample");
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      applyScannedBill(data);
      goToScreen("review");
    } catch (err) {
      // Offline client fallback matching split-bill-mvp.md Porotta example
      applyScannedBill({
        items: [
          { name: "Porotta", qty: 4, amount: 6000 },
          { name: "Paneer Butter Masala", qty: 1, amount: 24000 },
          { name: "Chicken Biryani", qty: 2, amount: 56000 },
          { name: "Masala Chai", qty: 3, amount: 9000 },
        ],
        tax: 4750,
        service: 0,
        discount: 0,
        total: 99750,
        engine: "sample",
        is_sample: true,
        notice: `Loaded offline sample receipt (${err.message}).`,
      });
      goToScreen("review");
    } finally {
      els.btnLoadSample.disabled = false;
    }
  }

  function applyScannedBill(payload) {
    const rawItems = Array.isArray(payload.items) ? payload.items : [];
    bill.items = rawItems.map((it) => ({
      id: makeItemId(),
      name: String(it.name || "Item"),
      qty: Math.max(1, Math.round(Number(it.qty) || 1)),
      amount: Math.max(0, Math.round(Number(it.amount) || 0)),
    }));
    bill.tax = Math.max(0, Math.round(Number(payload.tax) || 0));
    bill.service = Math.max(0, Math.round(Number(payload.service) || 0));
    bill.discount = Math.max(0, Math.round(Number(payload.discount) || 0));
    bill.total = Math.max(0, Math.round(Number(payload.total) || 0));
    bill.splits = {};
    ui.activeAssignItemId = bill.items[0]?.id || null;
    ui.isSampleData = Boolean(payload.is_sample);
    ui.verified = Boolean(payload.verified);
    ui.verificationNote = String(payload.verification_note || "");

    const tone = payload.is_sample ? "warn" : ui.verified ? "ok" : "danger";
    const noticeText = payload.is_sample
      ? payload.notice || "Loaded sample receipt data."
      : ui.verificationNote || payload.notice || "Receipt scanned.";
    setScanStatus(tone, noticeText);
    syncReviewChargeInputs();
  }

  function setScanStatus(tone, text) {
    if (!tone || !text) {
      ui.scanNotice = null;
      els.scanStatus.className = "banner hidden";
      els.scanStatus.textContent = "";
      return;
    }
    ui.scanNotice = { tone, text };
    els.scanStatus.className = `banner banner-${tone}`;
    els.scanStatus.textContent = text;
  }

  function goToScreen(screenName) {
    if (!SCREENS.includes(screenName)) return;
    ui.screen = screenName;
    els.stepPills.forEach((pill) => {
      pill.classList.toggle("active", pill.dataset.screen === screenName);
    });
    for (const name of SCREENS) {
      els.screens[name].classList.toggle("active", name === screenName);
    }
    renderActiveScreen();
    updateBottomBar();
  }

  function renderAll() {
    renderActiveScreen();
    updateBottomBar();
  }

  function renderActiveScreen() {
    if (ui.screen === "review") {
      syncReviewChargeInputs();
      renderReviewItems();
      updateReviewReconciliation();
    } else if (ui.screen === "people") {
      renderPeople();
    } else if (ui.screen === "assign") {
      renderAssign();
    } else if (ui.screen === "settle") {
      renderSettle();
    }
  }

  // ---------------- SCREEN 2: REVIEW ----------------
  function syncReviewChargeInputs() {
    els.inputTax.value = bill.tax ? paiseToRupeesText(bill.tax) : "";
    els.inputService.value = bill.service ? paiseToRupeesText(bill.service) : "";
    els.inputDiscount.value = bill.discount ? paiseToRupeesText(bill.discount) : "";
    els.inputTotal.value = bill.total ? paiseToRupeesText(bill.total) : "";
  }

  function renderReviewItems() {
    if (ui.isSampleData) {
      els.reviewSampleBanner.className = "banner banner-warn";
      els.reviewSampleBanner.textContent =
        ui.scanNotice?.text ||
        "Sample receipt data is loaded. Edit any item or upload another receipt photo.";
    } else if (ui.scanNotice) {
      els.reviewSampleBanner.className = `banner banner-${ui.scanNotice.tone}`;
      els.reviewSampleBanner.textContent = ui.scanNotice.text;
    } else {
      els.reviewSampleBanner.className = "banner banner-warn hidden";
      els.reviewSampleBanner.textContent = "";
    }

    els.itemsList.innerHTML = "";
    if (bill.items.length === 0) {
      els.itemsList.innerHTML =
        '<p class="hint">No items yet. Tap <strong>+ Add Item</strong> or scan a receipt.</p>';
      return;
    }

    for (const item of bill.items) {
      const row = document.createElement("div");
      row.className = "item-edit-row";
      row.dataset.itemId = item.id;
      row.innerHTML = `
        <input type="text" data-field="name" placeholder="Item name" value="${escapeHtml(item.name)}" aria-label="Item name" />
        <input type="number" data-field="qty" min="1" step="1" inputmode="numeric" value="${item.qty}" aria-label="Quantity" />
        <input type="number" data-field="amount" min="0" step="0.01" inputmode="decimal" value="${paiseToRupeesText(item.amount)}" aria-label="Line total in rupees" />
        <button type="button" class="btn-danger-icon" title="Remove item" aria-label="Remove item">×</button>
      `;

      const nameInput = row.querySelector('[data-field="name"]');
      const qtyInput = row.querySelector('[data-field="qty"]');
      const amtInput = row.querySelector('[data-field="amount"]');
      const delBtn = row.querySelector(".btn-danger-icon");

      nameInput.addEventListener("input", () => {
        item.name = nameInput.value;
      });
      qtyInput.addEventListener("input", () => {
        item.qty = Math.max(1, Math.round(Number(qtyInput.value) || 1));
      });
      amtInput.addEventListener("input", () => {
        item.amount = Math.max(0, rupeesToPaise(amtInput.value));
        updateReviewReconciliation();
        updateBottomBar();
      });
      amtInput.addEventListener("blur", () => {
        amtInput.value = paiseToRupeesText(item.amount);
      });
      delBtn.addEventListener("click", () => {
        bill.items = bill.items.filter((x) => x.id !== item.id);
        delete bill.splits[item.id];
        renderReviewItems();
        updateReviewReconciliation();
        updateBottomBar();
      });

      els.itemsList.appendChild(row);
    }
  }

  function updateReviewReconciliation() {
    const summary = computeBillSplit(bill);
    els.recItemsSum.textContent = formatINR(summary.itemsSum);
    els.recExtraSum.textContent = formatINR(summary.extra);
    els.recCalcTotal.textContent = formatINR(summary.computedTotal);

    if (summary.printedTotal > 0 && summary.totalDiff !== 0) {
      els.recMismatchBanner.classList.remove("hidden");
      const dir = summary.totalDiff > 0 ? "above" : "below";
      els.recMismatchText.textContent = `Calculated total is ${formatINR(Math.abs(summary.totalDiff))} ${dir} printed total (${formatINR(summary.printedTotal)}).`;
      if (!ui.isSampleData && ui.scanNotice) {
        els.reviewSampleBanner.className = "banner banner-danger";
        els.reviewSampleBanner.textContent = `Verification mismatch: calculated ${formatINR(summary.computedTotal)} vs printed ${formatINR(summary.printedTotal)}.`;
      }
    } else {
      els.recMismatchBanner.classList.add("hidden");
      if (!ui.isSampleData && ui.scanNotice && summary.printedTotal > 0 && bill.items.length > 0) {
        els.reviewSampleBanner.className = "banner banner-ok";
        els.reviewSampleBanner.textContent =
          ui.verified && ui.verificationNote
            ? ui.verificationNote
            : `Double-verified: calculated total matches printed total (${formatINR(summary.printedTotal)}).`;
      }
    }
  }

  // ---------------- SCREEN 3: PEOPLE ----------------
  function addPerson(name) {
    const person = { id: makePersonId(), name: name.trim() };
    bill.people.push(person);
    if (!bill.payerId) {
      bill.payerId = person.id;
    }
  }

  function removePerson(personId) {
    bill.people = bill.people.filter((p) => p.id !== personId);
    delete ui.paid[personId];
    for (const split of Object.values(bill.splits)) {
      if (split?.values && personId in split.values) {
        delete split.values[personId];
      }
    }
    if (bill.payerId === personId) {
      bill.payerId = bill.people[0]?.id || "";
    }
  }

  function renderPeople() {
    els.peopleList.innerHTML = "";
    if (bill.people.length === 0) {
      els.peopleList.innerHTML =
        '<p class="hint">No people added yet. Add everyone splitting this receipt.</p>';
      return;
    }

    for (const person of bill.people) {
      const isPayer = person.id === bill.payerId;
      const card = document.createElement("div");
      card.className = `person-card${isPayer ? " is-payer" : ""}`;
      card.innerHTML = `
        <div class="person-name-wrap">
          <span>${escapeHtml(person.name)}</span>
          ${isPayer ? '<span class="badge badge-ok">Payer</span>' : ""}
        </div>
        <div class="person-actions">
          <button type="button" class="btn btn-small ${isPayer ? "btn-primary" : "btn-ghost"}" data-action="set-payer">
            ${isPayer ? "Paid Bill ✓" : "Mark as Payer"}
          </button>
          <button type="button" class="btn-danger-icon" title="Remove person" aria-label="Remove ${escapeHtml(person.name)}">×</button>
        </div>
      `;

      card.querySelector('[data-action="set-payer"]').addEventListener("click", () => {
        bill.payerId = person.id;
        renderPeople();
        updateBottomBar();
      });
      card.querySelector(".btn-danger-icon").addEventListener("click", () => {
        removePerson(person.id);
        renderPeople();
        updateBottomBar();
      });

      els.peopleList.appendChild(card);
    }
  }

  // ---------------- SCREEN 4: ASSIGN ----------------
  function ensureItemSplit(itemId) {
    if (!bill.splits[itemId]) {
      bill.splits[itemId] = { mode: "equal", values: {} };
    }
    return bill.splits[itemId];
  }

  function switchItemMode(itemId, newMode) {
    const split = ensureItemSplit(itemId);
    const currentSelected = Object.keys(split.values).filter((pid) =>
      bill.people.some((p) => p.id === pid)
    );
    const targetIds =
      currentSelected.length > 0 ? currentSelected : bill.people.map((p) => p.id);

    const newValues = {};
    if (newMode === "equal" || newMode === "shares") {
      for (const pid of targetIds) {
        const prev = Number(split.values[pid]);
        newValues[pid] =
          newMode === "shares" && split.mode === "shares" && prev > 0 ? prev : 1;
      }
    } else if (newMode === "percent") {
      const n = targetIds.length;
      if (n > 0) {
        const base = Math.floor(10000 / n);
        let rem = 10000 - base * n;
        for (const pid of targetIds) {
          const pts = base + (rem > 0 ? 1 : 0);
          if (rem > 0) rem -= 1;
          newValues[pid] = Number((pts / 100).toFixed(2));
        }
      }
    }

    bill.splits[itemId] = { mode: newMode, values: newValues };
  }

  function renderAssign() {
    els.assignList.innerHTML = "";

    if (bill.items.length === 0) {
      els.assignProgress.textContent = "Add items on the Review screen first.";
      els.assignList.innerHTML =
        '<button type="button" class="btn btn-secondary" id="jump-to-review">← Go to Review</button>';
      els.assignList
        .querySelector("#jump-to-review")
        .addEventListener("click", () => goToScreen("review"));
      return;
    }

    if (bill.people.length === 0) {
      els.assignProgress.textContent = "Add people on the People screen first.";
      els.assignList.innerHTML =
        '<button type="button" class="btn btn-secondary" id="jump-to-people">← Go to People</button>';
      els.assignList
        .querySelector("#jump-to-people")
        .addEventListener("click", () => goToScreen("people"));
      return;
    }

    const summary = computeBillSplit(bill);
    const validCount = bill.items.filter((it) => summary.itemAllocations[it.id]?.valid).length;
    els.assignProgress.textContent = `${validCount} of ${bill.items.length} items ready to split.`;

    if (!ui.activeAssignItemId || !bill.items.some((it) => it.id === ui.activeAssignItemId)) {
      const firstInvalid = bill.items.find((it) => !summary.itemAllocations[it.id]?.valid);
      ui.activeAssignItemId = (firstInvalid || bill.items[0]).id;
    }

    for (const item of bill.items) {
      const alloc = summary.itemAllocations[item.id];
      const split = ensureItemSplit(item.id);
      const isOpen = ui.activeAssignItemId === item.id;

      const card = document.createElement("div");
      card.className = `assign-card${isOpen ? " open" : ""}`;

      const badgeInfo = formatAssignBadge(item, split, alloc);
      card.innerHTML = `
        <button type="button" class="assign-header" aria-expanded="${isOpen}">
          <div>
            <div class="assign-title">${escapeHtml(item.name || "Untitled item")} <span class="assign-meta">× ${item.qty}</span></div>
            <div class="assign-meta" data-assign-sub="${item.id}">${escapeHtml(badgeInfo.detail)}</div>
          </div>
          <div class="assign-right">
            <strong>${formatINR(item.amount)}</strong>
            <span class="badge ${badgeInfo.badgeClass}" data-assign-badge="${item.id}">${escapeHtml(badgeInfo.label)}</span>
          </div>
        </button>
      `;

      card.querySelector(".assign-header").addEventListener("click", () => {
        ui.activeAssignItemId = isOpen ? null : item.id;
        renderAssign();
      });

      if (isOpen) {
        card.appendChild(buildAssignBody(item, split, alloc));
      }

      els.assignList.appendChild(card);
    }
  }

  function formatAssignBadge(item, split, alloc) {
    if (!alloc || alloc.selectedIds.length === 0) {
      return {
        label: "Unassigned",
        badgeClass: "badge-warn",
        detail: "Tap to select people",
      };
    }
    if (!alloc.valid) {
      return {
        label: "Needs fix",
        badgeClass: "badge-warn",
        detail: alloc.error || "Check split values",
      };
    }

    const nameMap = Object.fromEntries(bill.people.map((p) => [p.id, p.name]));
    const names = alloc.selectedIds.map((id) => nameMap[id]).filter(Boolean);
    if (split.mode === "equal") {
      return {
        label: `Equal · ${names.length}`,
        badgeClass: "badge-ok",
        detail: names.join(", "),
      };
    }
    if (split.mode === "percent") {
      return {
        label: "Percent 100%",
        badgeClass: "badge-ok",
        detail: alloc.selectedIds
          .map((id) => `${nameMap[id]} ${split.values[id]}%`)
          .join(", "),
      };
    }
    return {
      label: `Shares ${alloc.selectedIds.map((id) => split.values[id]).join(":")}`,
      badgeClass: "badge-ok",
      detail: alloc.selectedIds
        .map((id) => `${nameMap[id]} (${split.values[id]})`)
        .join(", "),
    };
  }

  function buildAssignBody(item, split, alloc) {
    const body = document.createElement("div");
    body.className = "assign-body";

    const modeRow = document.createElement("div");
    modeRow.className = "assign-mode-row";
    modeRow.innerHTML = `
      <div class="segmented" role="group" aria-label="Split mode">
        <button type="button" class="seg-btn${split.mode === "equal" ? " active" : ""}" data-mode="equal">Equal</button>
        <button type="button" class="seg-btn${split.mode === "shares" ? " active" : ""}" data-mode="shares">Shares (2:1)</button>
        <button type="button" class="seg-btn${split.mode === "percent" ? " active" : ""}" data-mode="percent">Percent %</button>
      </div>
      <button type="button" class="btn btn-small btn-ghost" data-action="toggle-all">
        ${alloc.selectedIds.length === bill.people.length ? "Clear All" : "Select All"}
      </button>
    `;

    modeRow.querySelectorAll("[data-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        switchItemMode(item.id, btn.dataset.mode);
        renderAssign();
        updateBottomBar();
      });
    });

    modeRow.querySelector('[data-action="toggle-all"]').addEventListener("click", () => {
      const allSelected = alloc.selectedIds.length === bill.people.length;
      if (allSelected) {
        split.values = {};
      } else if (split.mode === "percent") {
        split.values = {};
        switchItemMode(item.id, "percent");
      } else {
        const vals = {};
        for (const p of bill.people) vals[p.id] = 1;
        split.values = vals;
      }
      renderAssign();
      updateBottomBar();
    });

    body.appendChild(modeRow);

    // People selector chips
    const chipGrid = document.createElement("div");
    chipGrid.className = "chip-grid";
    for (const person of bill.people) {
      const selected = person.id in split.values;
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = `person-chip${selected ? " selected" : ""}`;
      chip.textContent = person.name;
      chip.addEventListener("click", () => {
        if (selected) {
          delete split.values[person.id];
        } else {
          split.values[person.id] = split.mode === "percent" ? 0 : 1;
        }
        renderAssign();
        updateBottomBar();
      });
      chipGrid.appendChild(chip);
    }
    body.appendChild(chipGrid);

    // Weight rows for selected people
    const selectedPeople = bill.people.filter((p) => p.id in split.values);
    if (selectedPeople.length > 0) {
      const weightsList = document.createElement("div");
      weightsList.className = "weights-list";

      if (split.mode === "equal") {
        for (const person of selectedPeople) {
          const sharePaise = alloc.shares[person.id] || 0;
          const row = document.createElement("div");
          row.className = "weight-row";
          row.innerHTML = `
            <span>${escapeHtml(person.name)}</span>
            <strong>${formatINR(sharePaise)}</strong>
          `;
          weightsList.appendChild(row);
        }
      } else if (split.mode === "shares") {
        for (const person of selectedPeople) {
          const val = Number(split.values[person.id] ?? 1);
          const sharePaise = alloc.valid ? alloc.shares[person.id] || 0 : 0;
          const row = document.createElement("div");
          row.className = "weight-row";
          row.innerHTML = `
            <div>
              <strong>${escapeHtml(person.name)}</strong>
              <div class="assign-meta" data-share-preview="${item.id}:${person.id}">
                ${alloc.valid ? formatINR(sharePaise) : "—"}
              </div>
            </div>
            <div class="weight-controls">
              <button type="button" class="step-mini" data-step="-1" aria-label="Decrease share">−</button>
              <input type="number" min="0" step="1" inputmode="decimal" value="${val}" aria-label="Shares for ${escapeHtml(person.name)}" />
              <button type="button" class="step-mini" data-step="1" aria-label="Increase share">+</button>
            </div>
          `;
          const inp = row.querySelector("input");
          const updateShareVal = (nextVal) => {
            split.values[person.id] = Math.max(0, nextVal);
            refreshAssignLivePreviews(item, body);
            updateBottomBar();
          };
          inp.addEventListener("input", () => updateShareVal(Number(inp.value) || 0));
          row.querySelector('[data-step="-1"]').addEventListener("click", () => {
            const next = Math.max(1, (Number(split.values[person.id]) || 1) - 1);
            inp.value = next;
            updateShareVal(next);
          });
          row.querySelector('[data-step="1"]').addEventListener("click", () => {
            const next = (Number(split.values[person.id]) || 0) + 1;
            inp.value = next;
            updateShareVal(next);
          });
          weightsList.appendChild(row);
        }
      } else if (split.mode === "percent") {
        const pctBar = document.createElement("div");
        pctBar.className = "assign-mode-row";
        pctBar.innerHTML = `
          <span class="assign-meta" data-pct-total="${item.id}"></span>
          <button type="button" class="btn btn-small btn-ghost" data-action="even-pct">Even %</button>
        `;
        pctBar.querySelector('[data-action="even-pct"]').addEventListener("click", () => {
          switchItemMode(item.id, "percent");
          renderAssign();
          updateBottomBar();
        });
        body.appendChild(pctBar);

        for (const person of selectedPeople) {
          const val = Number(split.values[person.id] ?? 0);
          const sharePaise = alloc.valid ? alloc.shares[person.id] || 0 : 0;
          const row = document.createElement("div");
          row.className = "weight-row";
          row.innerHTML = `
            <div>
              <strong>${escapeHtml(person.name)}</strong>
              <div class="assign-meta" data-share-preview="${item.id}:${person.id}">
                ${alloc.valid ? formatINR(sharePaise) : "Must total 100%"}
              </div>
            </div>
            <div class="weight-controls">
              <input type="number" min="0" max="100" step="0.01" inputmode="decimal" value="${val}" aria-label="Percentage for ${escapeHtml(person.name)}" />
              <span>%</span>
            </div>
          `;
          const inp = row.querySelector("input");
          inp.addEventListener("input", () => {
            split.values[person.id] = Math.max(0, Number(inp.value) || 0);
            refreshAssignLivePreviews(item, body);
            updateBottomBar();
          });
          weightsList.appendChild(row);
        }
      }

      body.appendChild(weightsList);
      if (split.mode === "percent") {
        updatePercentTotalText(item, body);
      }
    }

    return body;
  }

  function updatePercentTotalText(item, body) {
    const el = body.querySelector(`[data-pct-total="${item.id}"]`);
    if (!el) return;
    const split = bill.splits[item.id];
    const sum = Object.entries(split?.values || {})
      .filter(([pid]) => bill.people.some((p) => p.id === pid))
      .reduce((acc, [, v]) => acc + (Number(v) || 0), 0);
    el.textContent = `Total: ${Number(sum.toFixed(2))}% (must equal 100%)`;
  }

  function refreshAssignLivePreviews(item, body) {
    const split = ensureItemSplit(item.id);
    const alloc = computeItemAllocation(item, bill.people, split);
    for (const person of bill.people) {
      const previewEl = body.querySelector(`[data-share-preview="${item.id}:${person.id}"]`);
      if (previewEl) {
        previewEl.textContent = alloc.valid
          ? formatINR(alloc.shares[person.id] || 0)
          : split.mode === "percent"
          ? "Must total 100%"
          : "Shares > 0";
      }
    }
    updatePercentTotalText(item, body);

    const badgeInfo = formatAssignBadge(item, split, alloc);
    const badgeEl = els.assignList.querySelector(`[data-assign-badge="${item.id}"]`);
    const subEl = els.assignList.querySelector(`[data-assign-sub="${item.id}"]`);
    if (badgeEl) {
      badgeEl.className = `badge ${badgeInfo.badgeClass}`;
      badgeEl.textContent = badgeInfo.label;
    }
    if (subEl) {
      subEl.textContent = badgeInfo.detail;
    }

    const summary = computeBillSplit(bill);
    const validCount = bill.items.filter((it) => summary.itemAllocations[it.id]?.valid).length;
    els.assignProgress.textContent = `${validCount} of ${bill.items.length} items ready to split.`;
  }

  // ---------------- SCREEN 5: SETTLE ----------------
  async function handleQrUpload(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    els.qrStatus.textContent = "Reading UPI QR code…";
    try {
      const res = await decodeUpiQrFromFile(file);
      if (res.dataUrl) {
        ui.qrDataUrl = res.dataUrl;
      }
      if (res.upiId) {
        bill.upiId = res.upiId;
        if (res.payeeName) bill.payeeName = res.payeeName;
        els.inputUpiId.value = bill.upiId;
        els.inputPayeeName.value = bill.payeeName;
        ui.qrMessage = `Decoded UPI ID: ${bill.upiId}${
          bill.payeeName ? ` (${bill.payeeName})` : ""
        }`;
      } else if (res.nonUpi) {
        ui.qrMessage =
          "QR code decoded, but it is not a UPI payment QR. Enter UPI ID manually below.";
      } else {
        ui.qrMessage =
          "No QR detected in that photo. Try a closer crop or enter the UPI ID manually.";
      }
      els.qrStatus.textContent = ui.qrMessage;
      renderSettleList();
    } catch (err) {
      ui.qrMessage = `Could not decode QR: ${err.message}`;
      els.qrStatus.textContent = ui.qrMessage;
    }
  }

  function renderSettle() {
    els.inputUpiId.value = bill.upiId;
    els.inputPayeeName.value = bill.payeeName;
    els.inputUpiNote.value = ui.note;
    if (ui.qrMessage) els.qrStatus.textContent = ui.qrMessage;
    renderSettleList();
  }

  function renderSettleList() {
    const summary = computeBillSplit(bill);
    els.settleTotalBadge.textContent = formatINR(summary.computedTotal);

    // Validation & reconciliation banners
    const messages = [];
    if (summary.errors.length > 0) {
      messages.push({
        tone: "danger",
        text: summary.errors.join(" "),
        actionScreen: bill.people.length === 0 ? "people" : "assign",
        actionLabel: bill.people.length === 0 ? "Fix People" : "Fix Assignments",
      });
    } else if (summary.warnings.length > 0) {
      messages.push({
        tone: "warn",
        text: summary.warnings.join(" "),
        actionScreen: "review",
        actionLabel: "Check Review",
      });
    }

    if (messages.length > 0) {
      const m = messages[0];
      els.settleValidation.className = `banner banner-${m.tone}`;
      els.settleValidation.innerHTML = `
        <span>${escapeHtml(m.text)}</span>
        <button type="button" class="btn btn-small btn-ghost">${escapeHtml(m.actionLabel)}</button>
      `;
      els.settleValidation
        .querySelector("button")
        .addEventListener("click", () => goToScreen(m.actionScreen));
    } else {
      els.settleValidation.className = "banner hidden";
      els.settleValidation.innerHTML = "";
    }

    const payer = bill.people.find((p) => p.id === bill.payerId);
    const nonPayers = summary.personRows.filter((row) => !row.isPayer);
    const paidCount = nonPayers.filter((row) => ui.paid[row.id]).length;
    const collectTotal = nonPayers.reduce((acc, row) => acc + Math.max(0, row.total), 0);

    els.settleSummaryMeta.textContent = payer
      ? `Paid by ${payer.name} · Collects ${formatINR(collectTotal)} · ${paidCount}/${nonPayers.length} settled`
      : "Choose a payer on the People screen.";

    els.settleList.innerHTML = "";
    if (summary.personRows.length === 0) {
      els.settleList.innerHTML = '<p class="hint">Add people and assign items to see shares.</p>';
      return;
    }

    const effectivePayeeName = bill.payeeName || payer?.name || "Friend";

    for (const row of summary.personRows) {
      const isPaid = Boolean(ui.paid[row.id]);
      const card = document.createElement("div");
      card.className = `settle-card${isPaid ? " is-paid" : ""}`;

      const itemSummaryText =
        row.itemBreakdown.length > 0
          ? row.itemBreakdown
              .map((it) => `${it.itemName || "Item"} ${formatINR(it.amount)}`)
              .join(" · ")
          : "No items assigned";

      const extraLine =
        summary.extra !== 0 ? ` · Extra/Discount: ${formatINR(row.extraShare)}` : "";

      if (row.isPayer) {
        card.innerHTML = `
          <div class="settle-card-top">
            <div>
              <strong>${escapeHtml(row.name)}</strong>
              <span class="badge badge-ok">Payer</span>
              <div class="assign-meta">Own share of bill</div>
            </div>
            <div class="settle-amount">${formatINR(row.total)}</div>
          </div>
          <div class="settle-breakdown">${escapeHtml(itemSummaryText)}${escapeHtml(extraLine)}</div>
        `;
        els.settleList.appendChild(card);
        continue;
      }

      const upiReady = Boolean(bill.upiId) && row.total > 0;
      const upiUrl = upiReady
        ? buildUpiLink({
            upiId: bill.upiId,
            payeeName: effectivePayeeName,
            amountPaise: row.total,
            note: ui.note || "Dinner",
          })
        : "";

      const showQr = Boolean(ui.showQrFor[row.id]);

      card.innerHTML = `
        <div class="settle-card-top">
          <div>
            <strong>${escapeHtml(row.name)}</strong>
            ${isPaid ? '<span class="badge badge-ok">Paid ✓</span>' : ""}
            <div class="assign-meta">Owes ${escapeHtml(payer?.name || "payer")}</div>
          </div>
          <div class="settle-amount">${formatINR(row.total)}</div>
        </div>
        <div class="settle-breakdown">${escapeHtml(itemSummaryText)}${escapeHtml(extraLine)}</div>
        <div class="payee-verify">
          ${
            bill.upiId
              ? `Payee: <strong>${escapeHtml(effectivePayeeName)}</strong> · UPI ID: <code>${escapeHtml(bill.upiId)}</code>`
              : "Enter or scan the payer's UPI ID above to enable direct UPI payment links."
          }
        </div>
        <div class="settle-actions">
          ${
            upiReady
              ? `<a class="btn btn-primary btn-pay" href="${escapeHtml(upiUrl)}">Pay ${formatINR(row.total)} via UPI</a>`
              : `<button type="button" class="btn btn-primary btn-pay" disabled>${row.total <= 0 ? "Nothing owed" : "Add UPI ID to Pay"}</button>`
          }
          <button type="button" class="btn btn-small ${isPaid ? "btn-secondary" : "btn-ghost"}" data-action="toggle-paid">
            ${isPaid ? "Paid ✓ (Undo)" : "Mark as Paid"}
          </button>
          ${
            bill.upiId
              ? `<button type="button" class="btn btn-small btn-ghost" data-action="copy-upi">Copy UPI ID</button>`
              : ""
          }
          <button type="button" class="btn btn-small btn-ghost" data-action="copy-amt">Copy ₹</button>
          ${
            ui.qrDataUrl
              ? `<button type="button" class="btn btn-small btn-ghost" data-action="toggle-qr">${showQr ? "Hide QR" : "Show QR"}</button>`
              : ""
          }
        </div>
        ${
          showQr && ui.qrDataUrl
            ? `<div class="qr-fallback-box">
                 <div>Pay <strong>${formatINR(row.total)}</strong> to <strong>${escapeHtml(effectivePayeeName)}</strong></div>
                 <img src="${ui.qrDataUrl}" alt="Payer UPI QR code fallback" />
                 <div class="small-text">${escapeHtml(bill.upiId || "")}</div>
               </div>`
            : ""
        }
      `;

      card.querySelector('[data-action="toggle-paid"]').addEventListener("click", () => {
        ui.paid[row.id] = !ui.paid[row.id];
        renderSettleList();
      });

      const copyUpiBtn = card.querySelector('[data-action="copy-upi"]');
      if (copyUpiBtn) {
        copyUpiBtn.addEventListener("click", () => copyText(copyUpiBtn, bill.upiId, "Copied ID!"));
      }

      const copyAmtBtn = card.querySelector('[data-action="copy-amt"]');
      copyAmtBtn.addEventListener("click", () =>
        copyText(copyAmtBtn, paiseToRupeesText(row.total), "Copied ₹!")
      );

      const toggleQrBtn = card.querySelector('[data-action="toggle-qr"]');
      if (toggleQrBtn) {
        toggleQrBtn.addEventListener("click", () => {
          ui.showQrFor[row.id] = !ui.showQrFor[row.id];
          renderSettleList();
        });
      }

      els.settleList.appendChild(card);
    }
  }

  async function copyText(buttonEl, text, feedbackLabel) {
    const original = buttonEl.textContent;
    try {
      await navigator.clipboard.writeText(text);
      buttonEl.textContent = feedbackLabel;
    } catch {
      buttonEl.textContent = text;
    }
    setTimeout(() => {
      buttonEl.textContent = original;
    }, 1400);
  }

  function updateBottomBar() {
    const summary = computeBillSplit(bill);
    els.bottomTotal.textContent = formatINR(summary.computedTotal);

    const idx = SCREENS.indexOf(ui.screen);
    els.btnPrevStep.disabled = idx === 0;
    if (idx === SCREENS.length - 1) {
      els.btnNextStep.disabled = true;
      els.btnNextStep.textContent = "Done";
    } else {
      els.btnNextStep.disabled = false;
      const nextLabel = SCREENS[idx + 1];
      els.btnNextStep.textContent = `Next: ${nextLabel[0].toUpperCase()}${nextLabel.slice(1)} →`;
    }
  }

  init();
})();
