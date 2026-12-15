/**
 * UPI QR decoding (via jsQR) and payment link builder (browser + Node compatible).
 * Implements Section 9 of split-bill-mvp.md.
 */
(function (root) {
  "use strict";

  const VPA_RE = /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z0-9.-]{2,64}$/;

  /**
   * Parse a raw QR payload string into { upiId, payeeName, raw }.
   */
  function parseUpiQrText(qrText) {
    const raw = String(qrText || "").trim();
    if (!raw) return null;

    // Handle bare VPA strings if someone encoded just name@bank
    if (VPA_RE.test(raw)) {
      return { upiId: raw, payeeName: "", raw };
    }

    if (!/^upi:\/\/pay/i.test(raw)) {
      return null;
    }

    const qIdx = raw.indexOf("?");
    if (qIdx === -1) return null;

    const params = {};
    const queryPart = raw.slice(qIdx + 1);
    for (const pair of queryPart.split("&")) {
      if (!pair) continue;
      const eqIdx = pair.indexOf("=");
      const key = decodeSafe(eqIdx === -1 ? pair : pair.slice(0, eqIdx)).toLowerCase();
      const val = decodeSafe(eqIdx === -1 ? "" : pair.slice(eqIdx + 1));
      if (key) params[key] = val;
    }

    const upiId = (params.pa || "").trim();
    const payeeName = (params.pn || "").trim();
    if (!upiId) return null;

    return { upiId, payeeName, raw };
  }

  function decodeSafe(str) {
    try {
      return decodeURIComponent(String(str || "").replace(/\+/g, " "));
    } catch {
      return String(str || "");
    }
  }

  /**
   * Build a UPI deep link formatted per NPCI & split-bill-mvp.md Section 9:
   * upi://pay?pa=name@bank&pn=Name&am=240.00&cu=INR&tn=Dinner
   */
  function buildUpiLink({ upiId, payeeName, amountPaise, note }) {
    const pa = String(upiId || "").trim();
    if (!pa) return "";

    const pn = String(payeeName || "Friend").trim();
    const amountNum = Math.max(0, Math.round(Number(amountPaise) || 0)) / 100;
    const am = amountNum.toFixed(2);
    const tn = String(note || "Bill Split").trim().slice(0, 80);

    const encodedPa = encodeURIComponent(pa).replace(/%40/g, "@");
    const encodedPn = encodeURIComponent(pn);
    const encodedTn = encodeURIComponent(tn);

    return `upi://pay?pa=${encodedPa}&pn=${encodedPn}&am=${am}&cu=INR&tn=${encodedTn}`;
  }

  /**
   * Decode a UPI QR code from an image File/Blob in the browser using jsQR.
   * Returns { upiId, payeeName, raw, dataUrl }.
   */
  async function decodeUpiQrFromFile(file) {
    if (typeof window === "undefined" || typeof document === "undefined") {
      throw new Error("QR image decoding requires a browser environment.");
    }
    const qrFn = window.jsQR;
    if (typeof qrFn !== "function") {
      throw new Error("jsQR library is not loaded.");
    }

    const dataUrl = await readFileAsDataUrl(file);
    const img = await loadImage(dataUrl);

    const attempts = [
      { maxDim: 1000, cropRatio: 1.0 },
      { maxDim: 650, cropRatio: 1.0 },
      { maxDim: 900, cropRatio: 0.72 },
    ];

    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) {
      throw new Error("Canvas 2D context unavailable.");
    }

    for (const attempt of attempts) {
      const srcW = Math.round(img.naturalWidth * attempt.cropRatio);
      const srcH = Math.round(img.naturalHeight * attempt.cropRatio);
      const srcX = Math.round((img.naturalWidth - srcW) / 2);
      const srcY = Math.round((img.naturalHeight - srcH) / 2);

      const scale = Math.min(1, attempt.maxDim / Math.max(srcW, srcH, 1));
      const dstW = Math.max(1, Math.round(srcW * scale));
      const dstH = Math.max(1, Math.round(srcH * scale));

      canvas.width = dstW;
      canvas.height = dstH;
      ctx.clearRect(0, 0, dstW, dstH);
      ctx.drawImage(img, srcX, srcY, srcW, srcH, 0, 0, dstW, dstH);

      const imageData = ctx.getImageData(0, 0, dstW, dstH);
      const decoded = qrFn(imageData.data, dstW, dstH, {
        inversionAttempts: "attemptBoth",
      });
      if (decoded && decoded.data) {
        const parsed = parseUpiQrText(decoded.data);
        if (parsed) {
          return { ...parsed, dataUrl };
        }
        return { upiId: "", payeeName: "", raw: decoded.data, dataUrl, nonUpi: true };
      }
    }

    return { upiId: "", payeeName: "", raw: "", dataUrl, notFound: true };
  }

  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("Could not read image file."));
      reader.readAsDataURL(file);
    });
  }

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("Could not decode image."));
      img.src = src;
    });
  }

  const api = {
    parseUpiQrText,
    buildUpiLink,
    decodeUpiQrFromFile,
  };

  if (typeof window !== "undefined") {
    window.UpiHelper = api;
  }
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
