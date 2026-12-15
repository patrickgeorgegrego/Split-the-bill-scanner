"""FastAPI backend for Split-the-Bill Scanner."""

from __future__ import annotations

from pathlib import Path

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

APP_DIR = Path(__file__).resolve().parent
STATIC_DIR = APP_DIR / "static"

if __package__:
    from .scanner import SAMPLE_BILL, normalize_receipt_payload, scan_receipt_bytes
else:
    from scanner import SAMPLE_BILL, normalize_receipt_payload, scan_receipt_bytes

app = FastAPI(title="Split-the-Bill Scanner", version="0.2.0")
app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")


@app.get("/")
async def index() -> FileResponse:
    """Serve the single-page mobile-first frontend."""
    return FileResponse(STATIC_DIR / "index.html")


@app.get("/api/health")
async def health() -> dict[str, object]:
    """Report backend readiness and active local scanner engine."""
    return {
        "status": "ok",
        "default_engine": "opencv",
        "scanner": "OpenCV + RapidOCR",
    }


@app.get("/api/sample")
async def sample_bill() -> dict[str, object]:
    """Return the built-in sample receipt in the exact /api/scan shape."""
    sample = normalize_receipt_payload(SAMPLE_BILL)
    return {
        **sample,
        "engine": "sample",
        "is_sample": True,
        "verified": True,
        "subtotal": sum(item["amount"] for item in sample["items"]),
        "notice": "Loaded sample receipt data.",
        "verification_note": "Sample receipt totals match.",
    }


@app.post("/api/scan")
async def scan_receipt(
    image: UploadFile = File(...),
    mode: str = Form("opencv"),
) -> dict[str, object]:
    """Scan an uploaded receipt photo with OpenCV + RapidOCR and verify totals."""
    image_bytes = await image.read()
    if not image_bytes:
        raise HTTPException(status_code=400, detail="Uploaded image is empty.")
    if len(image_bytes) > 15 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="Image exceeds 15 MB limit.")

    result = scan_receipt_bytes(image_bytes, mode=mode)
    return result.to_response()
