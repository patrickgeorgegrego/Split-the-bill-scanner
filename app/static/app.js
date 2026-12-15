/**
 * SplitSnap frontend controller (Neo-Brutalist UI from main + OpenCV/paise/UPI backend).
 * Keeps all state in browser memory (lost on refresh) and delegates math/UPI to split.js & upi.js.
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

  const ui = {
    screen: "scan",
    merchant: "Restaurant Bill",
    selectedFile: null,
    receiptPreviewUrl: "",
    scanBusy: false,
    scanNotice: null,
    isSampleData: false,
    verified: false,
    verificationNote: "",
    paid: {},
    qrDataUrl: "",
    qrMessage: "",
    showQrFor: {},
  };

  const els = {
    btnBrandHome: document.getElementById("btn-brand-home"),
    engineBadge: document.getElementById("engine-badge"),
    stepBadge: document.getElementById("step-badge"),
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
    btnSnapReceipt: document.getElementById("btn-snap-receipt"),
    btnSnapLabel: document.getElementById("btn-snap-label"),
    btnUploadGallery: document.getElementById("btn-upload-gallery"),
    btnLoadSample: document.getElementById("btn-load-sample"),
    btnManualEntry: document.getElementById("btn-manual-entry"),
    scanStatus: document.getElementById("scan-status"),

    reviewSampleBanner: document.getElementById("review-sample-banner"),
    inputMerchant: document.getElementById("input-merchant"),
    itemsCountHeading: document.getElementById("items-count-heading"),
    btnAddItem: document.getElementById("btn-add-item"),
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
    btnReviewBack: document.getElementById("btn-review-back"),
    btnReviewNext: document.getElementById("btn-review-next"),

    addPersonForm: document.getElementById("add-person-form"),
    inputPersonName: document.getElementById("input-person-name"),
    btnAddDemoPeople: document.getElementById("btn-add-demo-people"),
    peopleList: document.getElementById("people-list"),
    btnPeopleBack: document.getElementById("btn-people-back"),
    btnPeopleNext: document.getElementById("btn-people-next"),

    assignProgressPill: document.getElementById("assign-progress-pill"),
    btnSplitAllEqual: document.getElementById("btn-split-all-equal"),
    assignList: document.getElementById("assign-list"),
    btnAssignBack: document.getElementById("btn-assign-back"),
    btnAssignNext: document.getElementById("btn-assign-next"),

    settleSummaryMeta: document.getElementById("settle-summary-meta"),
    settleValidation: document.getElementById("settle-validation"),
    settleTotalBadge: document.getElementById("settle-total-badge"),
    btnCopySummary: document.getElementById("btn-copy-summary"),
    copySummaryLabel: document.getElementById("copy-summary-label"),
    qrFile: document.getElementById("qr-file"),
    qrStatus: document.getElementById("qr-status"),
    inputUpiId: document.getElementById("input-upi-id"),
    inputPayeeName: document.getElementById("input-payee-name"),
    settleList: document.getElementById("settle-list"),
    btnSettleBack: document.getElementById("btn-settle-back"),
    btnStartNew: document.getElementById("btn-start-new"),
    btnResetAll: document.getElementById("btn-reset-all"),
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
    renderAll();
  }

  async function checkHealth() {
    try {
      const resp = await fetch("/api/health");
      if (!resp.ok) throw new Error("Health check failed");
      const data = await resp.json();
      els.engineBadge.textContent = data.scanner || "OpenCV OCR";
      els.engineBadge.className = "pill pill-mint";
    } catch {
      els.engineBadge.textContent = "Offline";
      els.engineBadge.className = "pill pill-butter";
    }
  }

  function bindEvents() {
    els.btnBrandHome.addEventListener("click", () => goToScreen("scan"));
    els.stepPills.forEach((pill) => {
      pill.addEventListener("click", () => goToScreen(pill.dataset.screen));
    });

    // Step 1: Scan
    els.btnSnapReceipt.addEventListener("click", () => {
      if (ui.scanBusy) return;
      openCameraModal();
    });
    els.btnUploadGallery.addEventListener("click", () => {
      if (ui.scanBusy) return;
      els.receiptFile.removeAttribute("capture");
      els.receiptFile.click();
    });
    els.receiptFile.addEventListener("change", (e) => {
      const file = e.target.files?.[0];
      if (file) {
        setSelectedReceiptFile(file);
        handleScanUpload(file);
      }
      e.target.value = "";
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
      if (file) {
        setSelectedReceiptFile(file);
        handleScanUpload(file);
      }
    });

    els.btnLoadSample.addEventListener("click", handleLoadSample);
    els.btnManualEntry.addEventListener("click", () => {
      if (bill.items.length === 0) {
        bill.items.push({ id: makeItemId(), name: "", qty: 1, amount: 0 });
      }
      ui.isSampleData = false;
      setScanStatus(null);
      goToScreen("review");
    });

    // Step 2: Review
    els.inputMerchant.addEventListener("input", () => {
      ui.merchant = els.inputMerchant.value;
    });
    els.btnAddItem.addEventListener("click", () => {
      const newItem = { id: makeItemId(), name: "", qty: 1, amount: 0 };
      bill.items.push(newItem);
      renderReviewItems();
      updateReviewReconciliation();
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
    });

    els.btnReviewBack.addEventListener("click", () => goToScreen("scan"));
    els.btnReviewNext.addEventListener("click", () => goToScreen("people"));

    // Step 3: People
    els.addPersonForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const name = els.inputPersonName.value.trim();
      if (!name) return;
      addPerson(name);
      els.inputPersonName.value = "";
      els.inputPersonName.focus();
      renderPeople();
    });
    els.btnAddDemoPeople.addEventListener("click", () => {
      const defaults = ["Arjun", "Meera", "Rohan"];
      const existing = new Set(bill.people.map((p) => p.name.toLowerCase()));
      for (const name of defaults) {
        if (!existing.has(name.toLowerCase())) {
          addPerson(name);
        }
      }
      renderPeople();
    });
    els.btnPeopleBack.addEventListener("click", () => goToScreen("review"));
    els.btnPeopleNext.addEventListener("click", () => goToScreen("assign"));

    // Step 4: Assign
    els.btnSplitAllEqual.addEventListener("click", () => {
      if (bill.people.length === 0) return;
      for (const item of bill.items) {
        const values = {};
        for (const p of bill.people) values[p.id] = 1;
        bill.splits[item.id] = { mode: "equal", values };
      }
      renderAssign();
    });
    els.btnAssignBack.addEventListener("click", () => goToScreen("people"));
    els.btnAssignNext.addEventListener("click", () => goToScreen("settle"));

    // Step 5: Settle
    els.qrFile.addEventListener("change", handleQrUpload);
    els.inputUpiId.addEventListener("input", () => {
      bill.upiId = els.inputUpiId.value.trim();
      renderSettleList();
    });
    els.inputPayeeName.addEventListener("input", () => {
      bill.payeeName = els.inputPayeeName.value.trim();
      renderSettleList();
    });
    els.btnCopySummary.addEventListener("click", handleCopySummary);
    els.btnSettleBack.addEventListener("click", () => goToScreen("assign"));
    els.btnStartNew.addEventListener("click", resetAll);
    els.btnResetAll.addEventListener("click", resetAll);
  }

  function resetAll() {
    bill.items = [];
    bill.tax = 0;
    bill.service = 0;
    bill.discount = 0;
    bill.total = 0;
    bill.people = [];
    bill.payerId = "";
    bill.splits = {};
    bill.upiId = "";
    bill.payeeName = "";

    ui.merchant = "Restaurant Bill";
    ui.selectedFile = null;
    if (ui.receiptPreviewUrl) URL.revokeObjectURL(ui.receiptPreviewUrl);
    ui.receiptPreviewUrl = "";
    ui.isSampleData = false;
    ui.verified = false;
    ui.verificationNote = "";
    ui.paid = {};
    ui.qrDataUrl = "";
    ui.qrMessage = "";
    ui.showQrFor = {};

    els.receiptUploadEmpty.classList.remove("hidden");
    els.receiptPreviewWrap.classList.add("hidden");
    setScanStatus(null);
    syncReviewChargeInputs();
    goToScreen("scan");
  }

  function setSelectedReceiptFile(file) {
    ui.selectedFile = file;
    if (ui.receiptPreviewUrl) URL.revokeObjectURL(ui.receiptPreviewUrl);
    ui.receiptPreviewUrl = URL.createObjectURL(file);
    els.receiptPreviewImg.src = ui.receiptPreviewUrl;
    els.receiptFileName.textContent = file.name;
    els.receiptUploadEmpty.classList.add("hidden");
    els.receiptPreviewWrap.classList.remove("hidden");
  }

  async function handleScanUpload(file) {
    ui.scanBusy = true;
    els.btnSnapReceipt.disabled = true;
    els.btnSnapLabel.textContent = "Scanning receipt…";
    setScanStatus("warn", "Running OpenCV + RapidOCR and verifying totals…");

    try {
      const formData = new FormData();
      formData.append("image", file);
      formData.append("mode", "opencv");

      const resp = await fetch("/api/scan", {
        method: "POST",
        body: formData,
      });
      if (!resp.ok) throw new Error(`Server responded with ${resp.status}`);
      const data = await resp.json();
      applyScannedBill(data, file.name);
      goToScreen("review");
    } catch (err) {
      try {
        const sampleResp = await fetch("/api/sample");
        if (sampleResp.ok) {
          const sampleData = await sampleResp.json();
          applyScannedBill({
            ...sampleData,
            is_sample: true,
            notice: `Scan failed (${err.message}). Loaded sample data instead.`,
          });
          goToScreen("review");
          return;
        }
      } catch {
        // Ignore secondary failure
      }
      setScanStatus("danger", `Could not scan receipt: ${err.message}`);
    } finally {
      ui.scanBusy = false;
      els.btnSnapReceipt.disabled = false;
      els.btnSnapLabel.textContent = "Snap receipt";
    }
  }

  async function handleLoadSample() {
    if (ui.scanBusy) return;
    els.btnLoadSample.disabled = true;
    try {
      const imgResp = await fetch("/static/demo-receipt.jpg");
      if (!imgResp.ok) throw new Error(`HTTP ${imgResp.status}`);
      const blob = await imgResp.blob();
      const demoFile = new File([blob], "Spice_Route_Family_Restaurant.jpg", {
        type: blob.type || "image/jpeg",
      });
      setSelectedReceiptFile(demoFile);
      await handleScanUpload(demoFile);
    } catch (err) {
      try {
        const resp = await fetch("/api/sample");
        if (resp.ok) {
          const data = await resp.json();
          applyScannedBill(data, "Spice Route Family Restaurant");
          goToScreen("review");
          return;
        }
      } catch {
        // Use built-in fallback below
      }
      applyScannedBill(
        {
          items: [
            { name: "Chicken Biryani", qty: 2, amount: 64000 },
            { name: "Dal Makhani", qty: 1, amount: 26000 },
            { name: "Garlic Naan", qty: 3, amount: 18000 },
            { name: "Gulab Jamun (2 pc)", qty: 2, amount: 18000 },
            { name: "Mineral Water", qty: 2, amount: 8000 },
          ],
          tax: 6700,
          service: 0,
          discount: 0,
          total: 140700,
          engine: "sample",
          is_sample: true,
          verified: true,
          notice: `Loaded offline demo receipt (${err.message}).`,
        },
        "Spice Route Family Restaurant"
      );
      goToScreen("review");
    } finally {
      els.btnLoadSample.disabled = false;
    }
  }

  function applyScannedBill(payload, fileNameHint) {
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

    if (fileNameHint) {
      const clean = fileNameHint.replace(/\.[^/.]+$/, "").replace(/[_-]+/g, " ").trim();
      if (clean && !/^media \d+/i.test(clean)) {
        ui.merchant = clean.slice(0, 40);
      }
    }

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
    const activeIdx = SCREENS.indexOf(screenName);
    els.stepBadge.textContent = `Step ${activeIdx + 1} of ${SCREENS.length}`;

    els.stepPills.forEach((pill, idx) => {
      pill.classList.toggle("active", idx === activeIdx);
      pill.classList.toggle("done", idx < activeIdx);
    });
    for (const name of SCREENS) {
      els.screens[name].classList.toggle("active", name === screenName);
    }
    renderActiveScreen();
  }

  function renderAll() {
    renderActiveScreen();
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

  // ---------------- STEP 2: REVIEW ----------------
  function syncReviewChargeInputs() {
    els.inputMerchant.value = ui.merchant;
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
      els.reviewSampleBanner.className = "banner hidden";
      els.reviewSampleBanner.textContent = "";
    }

    els.itemsCountHeading.textContent = `Line items (${bill.items.length})`;
    els.itemsList.innerHTML = "";

    if (bill.items.length === 0) {
      els.itemsList.innerHTML =
        '<p class="lead-text">No items yet. Tap <strong>Add item</strong> or scan a receipt.</p>';
      return;
    }

    for (const item of bill.items) {
      const row = document.createElement("div");
      row.className = "item-edit-row";
      row.dataset.itemId = item.id;
      row.innerHTML = `
        <input type="text" data-field="name" placeholder="Item name" value="${escapeHtml(item.name)}" aria-label="Item name" />
        <input type="number" data-field="qty" min="1" step="1" inputmode="numeric" value="${item.qty}" aria-label="Quantity" />
        <input type="number" data-field="amount" min="0" step="0.01" inputmode="decimal" value="${paiseToRupeesText(item.amount)}" aria-label="Price" />
        <button type="button" class="icon-delete-btn" title="Remove item" aria-label="Remove item">
          <span class="material-symbols-outlined icon-15" aria-hidden="true">delete</span>
        </button>
      `;

      const nameInput = row.querySelector('[data-field="name"]');
      const qtyInput = row.querySelector('[data-field="qty"]');
      const amtInput = row.querySelector('[data-field="amount"]');
      const delBtn = row.querySelector(".icon-delete-btn");

      nameInput.addEventListener("input", () => {
        item.name = nameInput.value;
      });
      qtyInput.addEventListener("input", () => {
        item.qty = Math.max(1, Math.round(Number(qtyInput.value) || 1));
      });
      amtInput.addEventListener("input", () => {
        item.amount = Math.max(0, rupeesToPaise(amtInput.value));
        updateReviewReconciliation();
      });
      amtInput.addEventListener("blur", () => {
        amtInput.value = paiseToRupeesText(item.amount);
      });
      delBtn.addEventListener("click", () => {
        bill.items = bill.items.filter((x) => x.id !== item.id);
        delete bill.splits[item.id];
        renderReviewItems();
        updateReviewReconciliation();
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

  // ---------------- STEP 3: PEOPLE ----------------
  function addPerson(name) {
    const person = {
      id: makePersonId(),
      name: name.trim(),
      colorIdx: bill.people.length,
    };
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
        '<p class="lead-text">No people added yet. Add friends above or tap <strong>+ 3 Demo Friends</strong>.</p>';
      return;
    }

    for (const person of bill.people) {
      const isPayer = person.id === bill.payerId;
      const initials = person.name.slice(0, 2).toUpperCase() || "??";
      const colorClass = `av-${(person.colorIdx ?? 0) % 5}`;

      const card = document.createElement("div");
      card.className = "person-card";
      card.innerHTML = `
        <div class="person-left">
          <span class="avatar-circle ${colorClass}">${escapeHtml(initials)}</span>
          <span class="person-name">${escapeHtml(person.name)}</span>
        </div>
        <div class="person-actions">
          <button type="button" class="payer-toggle${isPayer ? " active" : ""}" data-action="set-payer">
            ${isPayer ? "Payer ✓" : "Set payer"}
          </button>
          <button type="button" class="icon-delete-btn" title="Remove ${escapeHtml(person.name)}" aria-label="Remove ${escapeHtml(person.name)}">
            <span class="material-symbols-outlined icon-15" aria-hidden="true">close</span>
          </button>
        </div>
      `;

      card.querySelector('[data-action="set-payer"]').addEventListener("click", () => {
        bill.payerId = person.id;
        renderPeople();
      });
      card.querySelector(".icon-delete-btn").addEventListener("click", () => {
        removePerson(person.id);
        renderPeople();
      });

      els.peopleList.appendChild(card);
    }
  }

  // ---------------- STEP 4: ASSIGN ----------------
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

  function updateAssignProgressPill(summary) {
    const invalidCount = bill.items.filter(
      (it) => !summary.itemAllocations[it.id]?.valid
    ).length;
    if (bill.items.length === 0) {
      els.assignProgressPill.className = "pill pill-butter";
      els.assignProgressPill.textContent = "No items";
    } else if (invalidCount > 0) {
      els.assignProgressPill.className = "pill pill-butter";
      els.assignProgressPill.textContent = `${invalidCount} item(s) need attention`;
    } else {
      els.assignProgressPill.className = "pill pill-mint";
      els.assignProgressPill.textContent = "All items assigned ✓";
    }
  }

  function renderAssign() {
    els.assignList.innerHTML = "";

    if (bill.items.length === 0) {
      els.assignProgressPill.className = "pill pill-butter";
      els.assignProgressPill.textContent = "No items yet";
      els.assignList.innerHTML =
        '<button type="button" class="btn btn-low" id="jump-to-review">← Add items in Review</button>';
      els.assignList
        .querySelector("#jump-to-review")
        .addEventListener("click", () => goToScreen("review"));
      return;
    }

    if (bill.people.length === 0) {
      els.assignProgressPill.className = "pill pill-butter";
      els.assignProgressPill.textContent = "Add people first";
      els.assignList.innerHTML =
        '<button type="button" class="btn btn-low" id="jump-to-people">← Add people first</button>';
      els.assignList
        .querySelector("#jump-to-people")
        .addEventListener("click", () => goToScreen("people"));
      return;
    }

    const summary = computeBillSplit(bill);
    updateAssignProgressPill(summary);

    for (const item of bill.items) {
      const alloc = summary.itemAllocations[item.id];
      const split = ensureItemSplit(item.id);

      const card = document.createElement("article");
      card.className = "assign-card";
      card.innerHTML = `
        <div class="assign-top">
          <span class="assign-item-title">${item.qty}× ${escapeHtml(item.name || "Untitled item")}</span>
          <span class="assign-item-price">${formatINR(item.amount)}</span>
        </div>
        <div class="mode-tabs" role="group" aria-label="Split mode">
          <button type="button" class="mode-tab${split.mode === "equal" ? " active" : ""}" data-mode="equal">Equal</button>
          <button type="button" class="mode-tab${split.mode === "shares" ? " active" : ""}" data-mode="shares">Shares (2:1)</button>
          <button type="button" class="mode-tab${split.mode === "percent" ? " active" : ""}" data-mode="percent">Percent %</button>
        </div>
      `;

      card.querySelectorAll("[data-mode]").forEach((btn) => {
        btn.addEventListener("click", () => {
          switchItemMode(item.id, btn.dataset.mode);
          renderAssign();
        });
      });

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
        });
        chipGrid.appendChild(chip);
      }
      card.appendChild(chipGrid);

      const selectedPeople = bill.people.filter((p) => p.id in split.values);
      if (selectedPeople.length > 0 && split.mode !== "equal") {
        const weightsList = document.createElement("div");
        weightsList.className = "weights-list";

        if (split.mode === "shares") {
          for (const person of selectedPeople) {
            const val = Number(split.values[person.id] ?? 1);
            const sharePaise = alloc.valid ? alloc.shares[person.id] || 0 : 0;
            const row = document.createElement("div");
            row.className = "weight-row";
            row.innerHTML = `
              <span><strong>${escapeHtml(person.name)}</strong> · <span data-share-preview="${item.id}:${person.id}">${alloc.valid ? formatINR(sharePaise) : "—"}</span></span>
              <div class="weight-controls">
                <button type="button" class="step-mini" data-step="-1" aria-label="Decrease share">−</button>
                <input type="number" min="0" step="1" inputmode="decimal" value="${val}" />
                <button type="button" class="step-mini" data-step="1" aria-label="Increase share">+</button>
              </div>
            `;
            const inp = row.querySelector("input");
            const updateVal = (nextVal) => {
              split.values[person.id] = Math.max(0, nextVal);
              refreshAssignPreviews(item, card);
            };
            inp.addEventListener("input", () => updateVal(Number(inp.value) || 0));
            row.querySelector('[data-step="-1"]').addEventListener("click", () => {
              const next = Math.max(1, (Number(split.values[person.id]) || 1) - 1);
              inp.value = next;
              updateVal(next);
            });
            row.querySelector('[data-step="1"]').addEventListener("click", () => {
              const next = (Number(split.values[person.id]) || 0) + 1;
              inp.value = next;
              updateVal(next);
            });
            weightsList.appendChild(row);
          }
        } else if (split.mode === "percent") {
          const pctHead = document.createElement("div");
          pctHead.className = "weight-row";
          pctHead.innerHTML = `
            <span data-pct-total="${item.id}"></span>
            <button type="button" class="pill-btn pill-mint" data-action="even-pct">Even %</button>
          `;
          pctHead.querySelector('[data-action="even-pct"]').addEventListener("click", () => {
            switchItemMode(item.id, "percent");
            renderAssign();
          });
          weightsList.appendChild(pctHead);

          for (const person of selectedPeople) {
            const val = Number(split.values[person.id] ?? 0);
            const sharePaise = alloc.valid ? alloc.shares[person.id] || 0 : 0;
            const row = document.createElement("div");
            row.className = "weight-row";
            row.innerHTML = `
              <span><strong>${escapeHtml(person.name)}</strong> · <span data-share-preview="${item.id}:${person.id}">${alloc.valid ? formatINR(sharePaise) : "Need 100%"}</span></span>
              <div class="weight-controls">
                <input type="number" min="0" max="100" step="0.01" inputmode="decimal" value="${val}" />
                <span>%</span>
              </div>
            `;
            const inp = row.querySelector("input");
            inp.addEventListener("input", () => {
              split.values[person.id] = Math.max(0, Number(inp.value) || 0);
              refreshAssignPreviews(item, card);
            });
            weightsList.appendChild(row);
          }
        }

        card.appendChild(weightsList);
        if (split.mode === "percent") {
          updatePercentTotalLabel(item, card);
        }
      }

      els.assignList.appendChild(card);
    }
  }

  function updatePercentTotalLabel(item, card) {
    const el = card.querySelector(`[data-pct-total="${item.id}"]`);
    if (!el) return;
    const split = bill.splits[item.id];
    const sum = Object.entries(split?.values || {})
      .filter(([pid]) => bill.people.some((p) => p.id === pid))
      .reduce((acc, [, v]) => acc + (Number(v) || 0), 0);
    el.textContent = `Total: ${Number(sum.toFixed(2))}% (must equal 100%)`;
  }

  function refreshAssignPreviews(item, card) {
    const split = ensureItemSplit(item.id);
    const alloc = computeItemAllocation(item, bill.people, split);
    for (const person of bill.people) {
      const el = card.querySelector(`[data-share-preview="${item.id}:${person.id}"]`);
      if (el) {
        el.textContent = alloc.valid
          ? formatINR(alloc.shares[person.id] || 0)
          : split.mode === "percent"
          ? "Need 100%"
          : "Shares > 0";
      }
    }
    updatePercentTotalLabel(item, card);
    updateAssignProgressPill(computeBillSplit(bill));
  }

  // ---------------- STEP 5: SETTLE ----------------
  async function handleQrUpload(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    els.qrStatus.textContent = "Reading UPI QR code…";
    try {
      const res = await decodeUpiQrFromFile(file);
      if (res.dataUrl) ui.qrDataUrl = res.dataUrl;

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
          "QR decoded, but it is not a UPI payment QR. Enter UPI ID manually below.";
      } else {
        ui.qrMessage =
          "No QR detected in that photo. Enter the UPI ID manually below.";
      }
      els.qrStatus.textContent = ui.qrMessage;
      renderSettleList();
    } catch (err) {
      ui.qrMessage = `Could not decode QR: ${err.message}`;
      els.qrStatus.textContent = ui.qrMessage;
    }
  }

  async function handleCopySummary() {
    const summary = computeBillSplit(bill);
    const payer = bill.people.find((p) => p.id === bill.payerId);
    const lines = [
      `SplitSnap — ${ui.merchant || "Bill Split"} (${formatINR(summary.computedTotal)})`,
      `Paid by: ${payer ? payer.name : "Payer"}`,
      ...summary.personRows.map((r) => `- ${r.name}: ${formatINR(r.total)}`),
    ];
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      els.copySummaryLabel.textContent = "Copied ✓";
      setTimeout(() => {
        els.copySummaryLabel.textContent = "Copy summary";
      }, 1800);
    } catch {
      els.copySummaryLabel.textContent = "Copy failed";
    }
  }

  function renderSettle() {
    els.inputUpiId.value = bill.upiId;
    els.inputPayeeName.value = bill.payeeName;
    els.qrStatus.textContent = ui.qrMessage || "";
    renderSettleList();
  }

  function renderSettleList() {
    const summary = computeBillSplit(bill);
    const payer = bill.people.find((p) => p.id === bill.payerId);

    els.settleTotalBadge.textContent = formatINR(summary.computedTotal);
    els.settleSummaryMeta.innerHTML = `${escapeHtml(ui.merchant || "Bill Split")} • Paid by <strong>${escapeHtml(payer ? payer.name : "Payer")}</strong>`;

    if (summary.errors.length > 0) {
      els.settleValidation.className = "banner banner-danger";
      els.settleValidation.innerHTML = `
        <span>${escapeHtml(summary.errors.join(" "))}</span>
        <button type="button" class="btn btn-small btn-ghost">${bill.people.length === 0 ? "Fix People" : "Fix Assign"}</button>
      `;
      els.settleValidation
        .querySelector("button")
        .addEventListener("click", () => goToScreen(bill.people.length === 0 ? "people" : "assign"));
    } else if (summary.warnings.length > 0) {
      els.settleValidation.className = "banner banner-warn";
      els.settleValidation.innerHTML = `
        <span>${escapeHtml(summary.warnings.join(" "))}</span>
        <button type="button" class="btn btn-small btn-ghost">Check Review</button>
      `;
      els.settleValidation
        .querySelector("button")
        .addEventListener("click", () => goToScreen("review"));
    } else {
      els.settleValidation.className = "banner hidden";
      els.settleValidation.innerHTML = "";
    }

    els.settleList.innerHTML = "";
    if (summary.personRows.length === 0) {
      els.settleList.innerHTML = '<p class="lead-text">Add people and assign items to see shares.</p>';
      return;
    }

    const effectivePayeeName = bill.payeeName || payer?.name || "SplitSnap";

    for (const row of summary.personRows) {
      const isPaid = Boolean(ui.paid[row.id]);
      const card = document.createElement("article");
      card.className = `settle-card${isPaid ? " is-paid" : ""}`;

      if (row.isPayer) {
        card.innerHTML = `
          <div class="settle-top">
            <div class="settle-name-row">
              <span class="settle-name">${escapeHtml(row.name)}</span>
              <span class="pill pill-mint">Payer</span>
            </div>
            <span class="settle-amount">${formatINR(row.total)}</span>
          </div>
          <div class="settle-meta">
            Items: ${formatINR(row.subtotal)} • Extra/Tax: ${formatINR(row.extraShare)}
          </div>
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
            note: ui.merchant || "SplitSnap",
          })
        : "";
      const showQr = Boolean(ui.showQrFor[row.id]);

      card.innerHTML = `
        <div class="settle-top">
          <div class="settle-name-row">
            <span class="settle-name">${escapeHtml(row.name)}</span>
            ${isPaid ? '<span class="pill pill-mint">Settled ✓</span>' : ""}
          </div>
          <span class="settle-amount">${formatINR(row.total)}</span>
        </div>
        <div class="settle-meta">
          Items: ${formatINR(row.subtotal)} • Extra/Tax: ${formatINR(row.extraShare)}
          ${bill.upiId ? ` • Payee: ${escapeHtml(effectivePayeeName)} (${escapeHtml(bill.upiId)})` : ""}
        </div>
        <div class="settle-actions">
          ${
            upiReady
              ? `<a class="btn btn-mint btn-small flex-1" href="${escapeHtml(upiUrl)}">Pay via UPI</a>`
              : `<button type="button" class="btn btn-low btn-small flex-1" disabled>${row.total <= 0 ? "Nothing owed" : "Enter UPI ID above"}</button>`
          }
          <button type="button" class="btn btn-small ${isPaid ? "btn-primary" : "btn-low"}" data-action="toggle-paid">
            ${isPaid ? "Settled ✓" : "Mark settled"}
          </button>
          ${
            bill.upiId
              ? `<button type="button" class="btn btn-small btn-ghost" data-action="copy-upi">Copy ID</button>`
              : ""
          }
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
                 <div>${escapeHtml(bill.upiId || "")}</div>
               </div>`
            : ""
        }
      `;

      card.querySelector('[data-action="toggle-paid"]').addEventListener("click", () => {
        ui.paid[row.id] = !ui.paid[row.id];
        renderSettleList();
      });

      const copyBtn = card.querySelector('[data-action="copy-upi"]');
      if (copyBtn) {
        copyBtn.addEventListener("click", async () => {
          const prev = copyBtn.textContent;
          try {
            await navigator.clipboard.writeText(bill.upiId);
            copyBtn.textContent = "Copied ✓";
          } catch {
            copyBtn.textContent = bill.upiId;
          }
          setTimeout(() => {
            copyBtn.textContent = prev;
          }, 1400);
        });
      }

      const qrBtn = card.querySelector('[data-action="toggle-qr"]');
      if (qrBtn) {
        qrBtn.addEventListener("click", () => {
          ui.showQrFor[row.id] = !ui.showQrFor[row.id];
          renderSettleList();
        });
      }

      els.settleList.appendChild(card);
    }
  }

  let activeCameraStream = null;

  function closeCameraModal() {
    const modal = document.getElementById("camera-modal");
    if (activeCameraStream) {
      activeCameraStream.getTracks().forEach((t) => t.stop());
      activeCameraStream = null;
    }
    if (modal) modal.classList.add("hidden");
  }

  async function openCameraModal() {
    const modal = document.getElementById("camera-modal");
    const video = document.getElementById("camera-video");
    const btnClose = document.getElementById("btn-close-camera");
    const btnCancel = document.getElementById("btn-cancel-camera");
    const btnCapture = document.getElementById("btn-capture-photo");

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !modal || !video) {
      els.receiptFile.setAttribute("capture", "environment");
      els.receiptFile.click();
      return;
    }

    try {
      activeCameraStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } },
        audio: false,
      });
      video.srcObject = activeCameraStream;
      modal.classList.remove("hidden");

      btnClose.onclick = closeCameraModal;
      btnCancel.onclick = closeCameraModal;
      btnCapture.onclick = () => {
        const canvas = document.createElement("canvas");
        canvas.width = video.videoWidth || 1280;
        canvas.height = video.videoHeight || 720;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        closeCameraModal();
        canvas.toBlob(
          (blob) => {
            if (!blob) return;
            const file = new File([blob], `receipt-${Date.now()}.jpg`, { type: "image/jpeg" });
            const dt = new DataTransfer();
            dt.items.add(file);
            els.receiptFile.files = dt.files;
            els.receiptFile.dispatchEvent(new Event("change", { bubbles: true }));
          },
          "image/jpeg",
          0.92
        );
      };
    } catch {
      // Fallback to native file input if camera permission is denied or unavailable
      els.receiptFile.setAttribute("capture", "environment");
      els.receiptFile.click();
    }
  }

  init();
})();
