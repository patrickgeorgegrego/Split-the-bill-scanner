"""Local receipt scanning pipeline using OpenCV preprocessing, RapidOCR, and total verification."""

from __future__ import annotations

import io
import logging
import os
import re
import time
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from functools import lru_cache
from itertools import combinations
from typing import Any

import numpy as np
from PIL import Image, ImageOps

logger = logging.getLogger(__name__)

SAMPLE_BILL: dict[str, Any] = {
    "items": [
        {"name": "Chicken Biryani", "qty": 2, "amount": 64000},
        {"name": "Dal Makhani", "qty": 1, "amount": 26000},
        {"name": "Garlic Naan", "qty": 3, "amount": 18000},
        {"name": "Gulab Jamun (2 pc)", "qty": 2, "amount": 18000},
        {"name": "Mineral Water", "qty": 2, "amount": 8000},
    ],
    "tax": 6700,
    "service": 0,
    "discount": 0,
    "total": 140700,
}


@dataclass
class ScanResult:
    """Normalized scan response returned by /api/scan."""

    data: dict[str, Any]
    engine: str
    is_sample: bool
    verified: bool
    subtotal: int
    notice: str
    verification_note: str

    def to_response(self) -> dict[str, Any]:
        """Return API JSON with spec keys plus verification metadata."""
        return {
            **self.data,
            "engine": self.engine,
            "is_sample": self.is_sample,
            "verified": self.verified,
            "subtotal": self.subtotal,
            "notice": self.notice,
            "verification_note": self.verification_note,
        }


def format_inr(paise: int) -> str:
    """Format integer paise for human-readable status notices."""
    sign = "-" if paise < 0 else ""
    abs_val = abs(int(paise))
    return f"{sign}₹{abs_val // 100:,}.{abs_val % 100:02d}"


def prepare_image(image_bytes: bytes) -> tuple[bytes, np.ndarray]:
    """Decode upload bytes, apply EXIF orientation, and normalize size."""
    with Image.open(io.BytesIO(image_bytes)) as img:
        oriented = ImageOps.exif_transpose(img)
        if oriented.mode != "RGB":
            oriented = oriented.convert("RGB")

        max_side = 1100
        width, height = oriented.size
        if max(width, height) > max_side:
            scale = max_side / float(max(width, height))
            oriented = oriented.resize(
                (max(1, int(width * scale)), max(1, int(height * scale))),
                Image.Resampling.LANCZOS,
            )

        out = io.BytesIO()
        oriented.save(out, format="JPEG", quality=94)
        jpeg_bytes = out.getvalue()

        rgb_arr = np.asarray(oriented)
        bgr_arr = rgb_arr[:, :, ::-1].copy()
        return jpeg_bytes, bgr_arr


def normalize_receipt_payload(raw: dict[str, Any]) -> dict[str, Any]:
    """Coerce parser output into strict integer-paise receipt structure."""
    items: list[dict[str, Any]] = []
    for entry in raw.get("items") or []:
        if not isinstance(entry, dict):
            continue
        name = str(entry.get("name", "")).strip()
        if not name:
            continue
        try:
            qty = max(1, int(round(float(entry.get("qty", 1) or 1))))
        except (TypeError, ValueError):
            qty = 1
        amount = _to_nonneg_int(entry.get("amount", 0))
        items.append({"name": name, "qty": qty, "amount": amount})

    tax = _to_nonneg_int(raw.get("tax", 0))
    service = _to_nonneg_int(raw.get("service", 0))
    discount = _to_nonneg_int(raw.get("discount", 0))
    total = _to_nonneg_int(raw.get("total", 0))

    items_sum = sum(item["amount"] for item in items)
    if total == 0 and items:
        total = max(0, items_sum + tax + service - discount)

    return {
        "items": items,
        "tax": tax,
        "service": service,
        "discount": discount,
        "total": total,
    }


def _to_nonneg_int(val: Any) -> int:
    try:
        return max(0, int(round(float(val or 0))))
    except (TypeError, ValueError):
        return 0


# ---------------------------------------------------------------------------
# OpenCV preprocessing + RapidOCR local receipt parser
# ---------------------------------------------------------------------------

@lru_cache(maxsize=1)
def _get_rapidocr():
    os.environ.setdefault("OMP_NUM_THREADS", "1")
    os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")
    from rapidocr_onnxruntime import RapidOCR

    return RapidOCR(use_angle_cls=False, intra_op_num_threads=1, inter_op_num_threads=1)


def preprocess_receipt_variants(bgr_img: np.ndarray) -> list[tuple[str, np.ndarray]]:
    """Generate ordered OpenCV preprocessing variants for multi-pass OCR."""
    import cv2

    working = bgr_img.copy()
    height, width = working.shape[:2]

    if width < 720:
        scale = 720.0 / float(max(1, width))
        working = cv2.resize(working, None, fx=scale, fy=scale, interpolation=cv2.INTER_CUBIC)

    warped = _try_perspective_warp(working)
    cropped_bgr = warped if warped is not None else working

    cw = cropped_bgr.shape[1]
    if cw < 720:
        scale = 720.0 / float(max(1, cw))
        cropped_bgr = cv2.resize(
            cropped_bgr, None, fx=scale, fy=scale, interpolation=cv2.INTER_CUBIC
        )

    gray = cv2.cvtColor(cropped_bgr, cv2.COLOR_BGR2GRAY)
    denoised = cv2.bilateralFilter(gray, 7, 50, 50)
    clahe = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8))
    enhanced_bgr = cv2.cvtColor(clahe.apply(denoised), cv2.COLOR_GRAY2BGR)

    blur = cv2.GaussianBlur(gray, (0, 0), 1.2)
    sharpened = cv2.addWeighted(gray, 1.5, blur, -0.5, 0)
    sharp_bgr = cv2.cvtColor(sharpened, cv2.COLOR_GRAY2BGR)

    variants: list[tuple[str, np.ndarray]] = [("cropped", cropped_bgr)]
    if warped is not None:
        variants.append(("raw", working))
    variants.append(("enhanced", enhanced_bgr))
    variants.append(("sharpened", sharp_bgr))
    return variants


def _try_perspective_warp(bgr_img: np.ndarray) -> np.ndarray | None:
    """Warp a skewed 4-corner receipt contour only when confidence is high."""
    import cv2

    img_h, img_w = bgr_img.shape[:2]
    img_area = float(img_h * img_w)

    gray = cv2.cvtColor(bgr_img, cv2.COLOR_BGR2GRAY)
    blurred = cv2.GaussianBlur(gray, (5, 5), 0)
    edges = cv2.Canny(blurred, 50, 150)
    edges = cv2.dilate(edges, np.ones((3, 3), np.uint8), iterations=1)

    contours, _ = cv2.findContours(edges, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    contours = sorted(contours, key=cv2.contourArea, reverse=True)[:5]

    for contour in contours:
        area = cv2.contourArea(contour)
        if area < 0.35 * img_area or area > 0.96 * img_area:
            continue
        peri = cv2.arcLength(contour, True)
        approx = cv2.approxPolyDP(contour, 0.02 * peri, True)
        if len(approx) != 4:
            continue

        pts = approx.reshape(4, 2).astype("float32")
        rect = _order_quad_points(pts)
        (tl, tr, br, bl) = rect
        max_w = int(max(np.linalg.norm(br - bl), np.linalg.norm(tr - tl)))
        max_h = int(max(np.linalg.norm(tr - br), np.linalg.norm(tl - bl)))
        if max_w < 200 or max_h < 200:
            continue

        dst = np.array(
            [[0, 0], [max_w - 1, 0], [max_w - 1, max_h - 1], [0, max_h - 1]],
            dtype="float32",
        )
        matrix = cv2.getPerspectiveTransform(rect, dst)
        return cv2.warpPerspective(bgr_img, matrix, (max_w, max_h))

    return None


def _order_quad_points(pts: np.ndarray) -> np.ndarray:
    rect = np.zeros((4, 2), dtype="float32")
    s = pts.sum(axis=1)
    rect[0] = pts[np.argmin(s)]
    rect[2] = pts[np.argmax(s)]
    diff = np.diff(pts, axis=1)
    rect[1] = pts[np.argmin(diff)]
    rect[3] = pts[np.argmax(diff)]
    return rect


def _group_ocr_rows(raw_ocr: list[Any]) -> list[list[tuple[float, float, str]]]:
    """Cluster RapidOCR box results into horizontal text rows ordered top-to-bottom, left-to-right."""
    boxes: list[tuple[float, float, float, float, str]] = []
    for entry in raw_ocr:
        if not entry or len(entry) < 2:
            continue
        coords, text = entry[0], str(entry[1]).strip()
        if not text:
            continue
        xs = [float(p[0]) for p in coords]
        ys = [float(p[1]) for p in coords]
        x_left = min(xs)
        x_right = max(xs)
        y_center = (min(ys) + max(ys)) / 2.0
        box_h = max(8.0, max(ys) - min(ys))
        boxes.append((y_center, box_h, x_left, x_right, text))

    if not boxes:
        return []

    boxes.sort(key=lambda b: (b[0], b[2]))
    rows: list[list[tuple[float, float, float, float, str]]] = []

    for box in boxes:
        y_c, b_h, *_ = box
        if not rows:
            rows.append([box])
            continue

        current_row = rows[-1]
        row_y = sum(item[0] for item in current_row) / len(current_row)
        row_h = sum(item[1] for item in current_row) / len(current_row)
        tolerance = max(10.0, 0.55 * max(row_h, b_h))
        if abs(y_c - row_y) <= tolerance:
            current_row.append(box)
        else:
            rows.append([box])

    ordered_rows: list[list[tuple[float, float, str]]] = []
    for row in rows:
        row.sort(key=lambda b: b[2])
        ordered_rows.append([(b[2], b[3], b[4]) for b in row])
    return ordered_rows


_IGNORE_LINE_RE = re.compile(
    r"\b("
    r"gstin|gst\s*no|fssai|tin\s*no|pan\s*no|sac|hsn|"
    r"bill\s*no|receipt\s*no|inv(?:oice)?\s*no|order\s*(?:no|id)|table\s*(?:no|number)?|"
    r"customer|cashier|waiter|server|steward|captain|covers|pax|"
    r"date|time|ph(?:one)?|tel|mob(?:ile)?|www\.|http|"
    r"thank\s*you|visit\s*again|have\s*a\s*nice|welcome|"
    r"cash\s*tendered|change\s*due|paid\s*by|payment\s*(?:mode)?|"
    r"upi\s*id|card\s*no|auth\s*code|rrn|balance|sample\s*format|"
    r"road|street|avenue|nagar|layout|colony|bengaluru|bangalore|mumbai|delhi|chennai|hyderabad|pune|kolkata|kochi"
    r")\b",
    re.IGNORECASE,
)

_HEADER_COL_RE = re.compile(
    r"^\s*(?:item|particulars|description|menu|dish)\b.*\b(?:qty|rate|price|amt|amount)\b",
    re.IGNORECASE,
)

_SUBTOTAL_RE = re.compile(
    r"\b(?:sub\s*total|subtotal|item\s*total|food\s*total|net\s*amount|taxable\s*(?:amt|amount|value))(?![a-z])",
    re.IGNORECASE,
)
_TAX_RE = re.compile(r"\b(?:cgst|sgst|igst|utgst|gst|vat|tax)(?![a-z])", re.IGNORECASE)
_TOTAL_TAX_RE = re.compile(r"\btotal\s*(?:gst|tax)(?![a-z])", re.IGNORECASE)
_SERVICE_RE = re.compile(
    r"\b(?:service\s*(?:charge|chg|tax)?|s\.?\s*c\.?|packing|container|delivery\s*(?:charge|fee)?|tips?)(?![a-z])",
    re.IGNORECASE,
)
_DISCOUNT_RE = re.compile(r"\b(?:discount|disc\.?|promo|coupon|offer|less)(?![a-z])", re.IGNORECASE)
_ROUND_OFF_RE = re.compile(r"\b(?:round\s*off|rounding)(?![a-z])", re.IGNORECASE)
_GRAND_TOTAL_RE = re.compile(
    r"\b(?:grand\s*total|net\s*payable|amount\s*payable|total\s*payable|bill\s*total|total\s*amount|total)(?![a-z])",
    re.IGNORECASE,
)

# Recognize ₹, Rs, INR, and uppercase R (common RapidOCR misread of ₹ before digits)
_CURRENCY_PREFIX_PATTERN = r"(?:₹|[Rr][Ss]\.?|[Ii][Nn][Rr]|\bR(?=\s*\d))"
_MONEY_TOKEN_RE = re.compile(
    rf"([-(]?\s*(?:{_CURRENCY_PREFIX_PATTERN})?\s*\d[\d,]*(?:\.\d{{1,2}})?\s*\)?)"
)
_HAS_CURRENCY_RE = re.compile(_CURRENCY_PREFIX_PATTERN)
_PCT_HINT_RE = re.compile(r"(\d+(?:\.\d+)?)\s*%")


def _parse_money_to_paise(token: str) -> int | None:
    """Parse a currency/price token into integer paise (can be negative)."""
    raw = token.strip()
    if not raw or "/" in raw or ":" in raw or "%" in raw:
        return None

    has_currency = bool(_HAS_CURRENCY_RE.search(raw))
    negative = raw.startswith("-") or (raw.startswith("(") and raw.endswith(")"))
    cleaned = re.sub(r"[^\d.]", "", raw)
    if not cleaned or cleaned.count(".") > 1:
        return None
    if "." not in cleaned and len(cleaned) >= 6 and not has_currency:
        return None

    try:
        dec = Decimal(cleaned)
    except InvalidOperation:
        return None

    paise = int((dec * 100).quantize(Decimal("1"), rounding=ROUND_HALF_UP))
    if paise > 10_000_000:
        return None
    return -paise if negative else paise


def _extract_rightmost_price(tokens: list[str]) -> tuple[int | None, int, str, bool]:
    """Find the rightmost money value from row cells.

    Returns (paise_value, token_index, raw_matched_str, had_currency_prefix).
    """
    for idx in range(len(tokens) - 1, -1, -1):
        cell = tokens[idx].strip()
        if not cell or "%" in cell:
            continue
        matches = list(_MONEY_TOKEN_RE.finditer(cell))
        for match in reversed(matches):
            # A price cannot have dish/address words to its right in the same cell.
            trailing = cell[match.end() :]
            if re.search(r"[A-Za-z]", trailing):
                continue
            # Do not extract digits glued after letters/hyphens (e.g. R-11872, 2026-10-14).
            if match.start() > 0 and cell[match.start() - 1] not in " \t(₹":
                continue
            candidate = match.group(1).strip()
            if "%" in trailing[:2]:
                continue
            digits_only = re.sub(r"\D", "", candidate)
            has_curr = bool(_HAS_CURRENCY_RE.search(candidate))
            if "." not in candidate and not has_curr:
                if digits_only in {"2024", "2025", "2026", "2027"}:
                    continue
                if len(digits_only) > 5:
                    continue
            paise = _parse_money_to_paise(candidate)
            if paise is not None:
                return paise, idx, candidate, has_curr
    return None, -1, "", False


def _extract_qty_and_name(left_cells: list[str] | str) -> tuple[int, str]:
    """Extract clean item name and integer quantity from left columns."""
    if isinstance(left_cells, str):
        cells = [left_cells]
    else:
        cells = [c.strip() for c in left_cells if c and c.strip()]

    qty = 1

    # Handle leading standalone qty cell like ["2 ×", "GulabJamun(2pc)"]
    if len(cells) >= 2:
        m_lead_cell = re.match(r"^(\d{1,2})\s*[xX×*]?$", cells[0])
        if m_lead_cell and 1 <= int(m_lead_cell.group(1)) <= 50:
            qty = int(m_lead_cell.group(1))
            cells.pop(0)

    # Peel trailing separate numeric columns (unit rate / qty) when OCR split columns.
    if len(cells) >= 2 and re.match(r"^(?:₹|[Rr][Ss]\.?|R)?\d[\d,]*\.\d{2}$", cells[-1]):
        cells.pop()
    if len(cells) >= 2:
        last_cell = cells[-1]
        m_col_qty = re.match(r"^[xX×*]?(\d{1,2})[xX×*]?$", last_cell)
        if m_col_qty and 1 <= int(m_col_qty.group(1)) <= 50:
            qty = int(m_col_qty.group(1))
            cells.pop()
        elif re.match(r"^(\d{1,2})\s*(?:nos|pcs|qty|plates?)$", last_cell, re.I):
            qty = max(1, min(50, int(re.match(r"^(\d{1,2})", last_cell).group(1))))
            cells.pop()

    text = re.sub(r"^\s*\d{1,2}[.)]\s+", "", " ".join(cells)).strip()

    # Pattern: "2xChicken Biryani", "2 x Chicken Biryani", "2 × Mineral Water"
    m_prefix = re.match(r"^(\d{1,2})\s*[xX×*]\s*(?=[A-Za-z])(.+)$", text)
    if m_prefix:
        return max(1, int(m_prefix.group(1))), m_prefix.group(2).strip(" -:")

    # Pattern: "Porotta  4" (2+ spaces separating name and qty inside one OCR box)
    m_multi_space_qty = re.match(r"^(.+?)\s{2,}(\d{1,2})$", text)
    if m_multi_space_qty and 1 <= int(m_multi_space_qty.group(2)) <= 50:
        qty = int(m_multi_space_qty.group(2))
        text = m_multi_space_qty.group(1).strip()

    # Fallback when OCR merged "Porotta 4 15.00" into one cell
    tokens = text.split()
    if len(tokens) >= 2 and re.match(r"^(?:₹|[Rr][Ss]\.?|R)?\d[\d,]*\.\d{2}$", tokens[-1]):
        tokens.pop()
        if len(tokens) >= 2 and re.match(r"^[xX×*]?(\d{1,2})[xX×*]?$", tokens[-1]):
            val = int(re.match(r"^[xX×*]?(\d{1,2})[xX×*]?$", tokens[-1]).group(1))
            if 1 <= val <= 50:
                qty = val
                tokens.pop()
    elif len(tokens) >= 2:
        m_suffix_x = re.match(r"^[xX×](\d{1,2})$|^(\d{1,2})[xX×]$", tokens[-1])
        if m_suffix_x:
            val = int(m_suffix_x.group(1) or m_suffix_x.group(2))
            if 1 <= val <= 50:
                qty = val
                tokens.pop()
        elif qty == 1 and re.fullmatch(r"\d{1,2}", tokens[-1]) and 2 <= int(tokens[-1]) <= 20:
            qty = int(tokens.pop())

    clean_name = re.sub(r"\s+", " ", " ".join(tokens)).strip(" -|:*")
    return qty, clean_name


def _extract_detailed_rows(rows: list[list[tuple[float, float, str]]]) -> dict[str, Any]:
    """Parse OCR rows while preserving raw tokens and subtotal/tax hints for verification."""
    items: list[dict[str, Any]] = []
    subtotals: list[dict[str, Any]] = []
    component_taxes: list[dict[str, Any]] = []
    total_taxes: list[dict[str, Any]] = []
    services: list[dict[str, Any]] = []
    discounts: list[dict[str, Any]] = []
    grand_totals: list[dict[str, Any]] = []

    for row in rows:
        cells = [cell_text for _, _, cell_text in row]
        full_line = " ".join(cells).strip()
        if not full_line or _HEADER_COL_RE.search(full_line) or _IGNORE_LINE_RE.search(full_line):
            continue

        if re.search(r"\b\d{1,2}[-/]\d{1,2}[-/]\d{2,4}\b", full_line) and not re.search(
            r"\.\d{2}\b", full_line
        ):
            continue

        price_paise, price_idx, raw_token, had_curr = _extract_rightmost_price(cells)

        if _ROUND_OFF_RE.search(full_line):
            continue

        if _SUBTOTAL_RE.search(full_line):
            if price_paise is not None and price_paise > 0:
                subtotals.append(
                    {"label": full_line, "paise": price_paise, "raw": raw_token, "had_currency": had_curr}
                )
            continue

        if _TOTAL_TAX_RE.search(full_line):
            if price_paise is not None and price_paise > 0:
                total_taxes.append(
                    {"label": full_line, "paise": price_paise, "raw": raw_token, "had_currency": had_curr}
                )
            continue

        if _TAX_RE.search(full_line):
            if price_paise is not None and price_paise > 0:
                pct_m = _PCT_HINT_RE.search(full_line)
                component_taxes.append(
                    {
                        "label": full_line,
                        "paise": price_paise,
                        "raw": raw_token,
                        "had_currency": had_curr,
                        "rate_pct": float(pct_m.group(1)) if pct_m else None,
                    }
                )
            continue

        if _SERVICE_RE.search(full_line):
            if price_paise is not None and price_paise > 0:
                services.append(
                    {"label": full_line, "paise": price_paise, "raw": raw_token, "had_currency": had_curr}
                )
            continue

        if _DISCOUNT_RE.search(full_line):
            if price_paise is not None and price_paise != 0:
                discounts.append(
                    {"label": full_line, "paise": abs(price_paise), "raw": raw_token, "had_currency": had_curr}
                )
            continue

        if _GRAND_TOTAL_RE.search(full_line):
            if price_paise is not None and price_paise > 0:
                grand_totals.append(
                    {"label": full_line, "paise": price_paise, "raw": raw_token, "had_currency": had_curr}
                )
            continue

        if price_paise is None or price_paise <= 0:
            continue

        left_cells = cells[:price_idx]
        trailing_cell = cells[price_idx]
        last_num = None
        for m in _MONEY_TOKEN_RE.finditer(trailing_cell):
            last_num = m
        prefix_in_price_cell = trailing_cell[: last_num.start()].strip() if last_num else ""
        if prefix_in_price_cell:
            left_cells = [*left_cells, prefix_in_price_cell]

        qty, name = _extract_qty_and_name(left_cells)
        if not name or not re.search(r"[A-Za-z]{2,}", name):
            continue

        items.append(
            {
                "name": name,
                "qty": qty,
                "amount": price_paise,
                "raw": raw_token,
                "had_currency": had_curr,
            }
        )

    return {
        "items": items,
        "subtotals": subtotals,
        "component_taxes": component_taxes,
        "total_taxes": total_taxes,
        "services": services,
        "discounts": discounts,
        "grand_totals": grand_totals,
    }


def _strip_rupee_lookalike_candidates(entry: dict[str, Any]) -> list[int]:
    """If raw OCR token had no ₹/R prefix and starts with a ₹-lookalike digit (e.g. 7), yield stripped paise."""
    if entry.get("had_currency"):
        return []
    raw = str(entry.get("raw") or "").strip()
    digits_part = re.sub(r"[^\d.]", "", raw)
    if "." in digits_part:
        whole, frac = digits_part.split(".", 1)
    else:
        whole, frac = digits_part, ""

    # Must have at least 2 digits before decimal so e.g. "7.00" isn't stripped to ".00".
    if len(whole) < 2:
        return []
    # RapidOCR most frequently turns ₹ into 7 (sometimes 2, 4, 3, 1)
    if whole[0] not in ("7", "2", "4", "3", "1"):
        return []

    stripped_str = whole[1:] + (f".{frac}" if frac else "")
    new_paise = _parse_money_to_paise(stripped_str)
    if new_paise is None or new_paise <= 0 or new_paise >= entry.get("paise", entry.get("amount", 0)):
        return []
    return [new_paise]


def verify_and_reconcile(parsed: dict[str, Any]) -> dict[str, Any]:
    """Double-verify scanned items and taxes against printed subtotal and grand total.

    Only applies a prefix-digit repair if it achieves an exact 0-paisa reconciliation.
    """
    items = [dict(it) for it in parsed["items"]]
    subtotals = parsed["subtotals"]
    printed_subtotal = subtotals[-1]["paise"] if subtotals else 0

    use_component_taxes = bool(parsed["component_taxes"])
    taxes = [dict(t) for t in (parsed["component_taxes"] if use_component_taxes else parsed["total_taxes"])]
    services = [dict(s) for s in parsed["services"]]
    discounts = [dict(d) for d in parsed["discounts"]]
    printed_total_entry = parsed["grand_totals"][-1] if parsed["grand_totals"] else None
    printed_total = printed_total_entry["paise"] if printed_total_entry else 0

    repairs: list[str] = []

    def sums() -> tuple[int, int, int, int, int]:
        i_sum = sum(x["amount"] for x in items)
        t_sum = sum(x["paise"] for x in taxes)
        s_sum = sum(x["paise"] for x in services)
        d_sum = sum(x["paise"] for x in discounts)
        c_tot = i_sum + t_sum + s_sum - d_sum
        return i_sum, t_sum, s_sum, d_sum, c_tot

    items_sum, tax_sum, svc_sum, disc_sum, calc_total = sums()

    # Check if subtotal itself was prefixed with a ₹-lookalike digit while items already sum cleanly
    if printed_subtotal > 0 and items_sum < printed_subtotal:
        for cand in _strip_rupee_lookalike_candidates(subtotals[-1]):
            if cand == items_sum:
                repairs.append(f"Subtotal {format_inr(printed_subtotal)} -> {format_inr(cand)}")
                printed_subtotal = cand
                break

    # Repair items when items_sum overshoots printed_subtotal (or target_items when subtotal omitted)
    target_items = printed_subtotal if printed_subtotal > 0 else (
        printed_total - (tax_sum + svc_sum - disc_sum)
        if printed_total > 0 and tax_sum + svc_sum - disc_sum >= 0
        else 0
    )
    if target_items > 0 and items_sum > target_items:
        gap = items_sum - target_items
        fixed = _find_exact_item_repairs(items, gap)
        if fixed:
            for idx, new_amt in fixed.items():
                old_amt = items[idx]["amount"]
                items[idx]["amount"] = new_amt
                repairs.append(f"{items[idx]['name']} {format_inr(old_amt)} -> {format_inr(new_amt)}")

    items_sum, tax_sum, svc_sum, disc_sum, calc_total = sums()

    # Repair taxes using explicit printed % hint or exact (printed_total - items_sum) gap
    if printed_total > 0 and items_sum <= printed_total:
        base_for_pct = printed_subtotal if printed_subtotal > 0 else items_sum
        for t in taxes:
            if t.get("rate_pct") and base_for_pct > 0:
                expected = int(round(base_for_pct * t["rate_pct"] / 100.0))
                for cand in _strip_rupee_lookalike_candidates(t):
                    if abs(cand - expected) <= 2 and t["paise"] != cand:
                        repairs.append(f"{t['label']} {format_inr(t['paise'])} -> {format_inr(cand)}")
                        t["paise"] = cand
                        break

        items_sum, tax_sum, svc_sum, disc_sum, calc_total = sums()
        if calc_total > printed_total:
            extra_gap = calc_total - printed_total
            charge_entries = taxes + services
            fixed_charges = _find_exact_charge_repairs(charge_entries, extra_gap)
            if fixed_charges:
                for idx, new_amt in fixed_charges.items():
                    old_amt = charge_entries[idx]["paise"]
                    charge_entries[idx]["paise"] = new_amt
                    repairs.append(
                        f"{charge_entries[idx]['label']} {format_inr(old_amt)} -> {format_inr(new_amt)}"
                    )

    items_sum, tax_sum, svc_sum, disc_sum, calc_total = sums()

    # Repair printed_total if items + extra match after stripping a leading lookalike digit from printed_total
    if printed_total_entry and printed_total > calc_total:
        for cand in _strip_rupee_lookalike_candidates(printed_total_entry):
            if cand == calc_total:
                repairs.append(f"Total {format_inr(printed_total)} -> {format_inr(cand)}")
                printed_total = cand
                break

    # Re-evaluate total tax if explicit total_tax matched better than component_taxes
    if parsed["total_taxes"] and parsed["component_taxes"]:
        tot_tax_val = max(t["paise"] for t in parsed["total_taxes"])
        if printed_total > 0 and (items_sum + tot_tax_val + svc_sum - disc_sum == printed_total) and (
            calc_total != printed_total
        ):
            tax_sum = tot_tax_val
            calc_total = items_sum + tax_sum + svc_sum - disc_sum

    subtotal_ok = (printed_subtotal == 0) or (items_sum == printed_subtotal)
    total_ok = (printed_total > 0) and (calc_total == printed_total)
    verified = bool(items) and total_ok and subtotal_ok

    if verified:
        prefix = "Double-verified" if not repairs else "Double-verified (corrected ₹ prefix)"
        verification_note = (
            f"{prefix}: {len(items)} items ({format_inr(items_sum)}) + "
            f"extra ({format_inr(tax_sum + svc_sum - disc_sum)}) = {format_inr(printed_total)}."
        )
        if repairs:
            verification_note += " Adjusted: " + "; ".join(repairs) + "."
    elif printed_total > 0:
        diff = calc_total - printed_total
        direction = "above" if diff > 0 else "below"
        verification_note = (
            f"Verification mismatch: scanned items + charges ({format_inr(calc_total)}) is "
            f"{format_inr(abs(diff))} {direction} printed total ({format_inr(printed_total)}). "
            "Please review and fix amounts before splitting."
        )
    else:
        verification_note = (
            "Printed grand total was not detected clearly — please verify item amounts manually."
        )

    clean_items = [{"name": it["name"], "qty": it["qty"], "amount": it["amount"]} for it in items]
    payload = normalize_receipt_payload(
        {
            "items": clean_items,
            "tax": tax_sum,
            "service": svc_sum,
            "discount": disc_sum,
            "total": printed_total if printed_total > 0 else calc_total,
        }
    )

    # Error score used to rank OCR preprocessing views
    err_score = (
        abs(items_sum - printed_subtotal) if printed_subtotal > 0 else 0
    ) + (
        abs(calc_total - printed_total) if printed_total > 0 else 0
    )

    return {
        "payload": payload,
        "verified": verified,
        "subtotal": printed_subtotal if printed_subtotal > 0 else items_sum,
        "repairs": repairs,
        "error_score": err_score,
        "verification_note": verification_note,
    }


def _find_exact_item_repairs(items: list[dict[str, Any]], gap: int) -> dict[int, int] | None:
    """Find 1 or 2 item currency-prefix repairs whose reductions sum exactly to gap."""
    options: list[tuple[int, int, int]] = []
    for idx, item in enumerate(items):
        for cand in _strip_rupee_lookalike_candidates(
            {"raw": item["raw"], "had_currency": item["had_currency"], "paise": item["amount"]}
        ):
            reduction = item["amount"] - cand
            if 0 < reduction <= gap:
                options.append((idx, cand, reduction))

    for idx, cand, red in options:
        if red == gap:
            return {idx: cand}
    for (i1, c1, r1), (i2, c2, r2) in combinations(options, 2):
        if i1 != i2 and r1 + r2 == gap:
            return {i1: c1, i2: c2}
    return None


def _find_exact_charge_repairs(charges: list[dict[str, Any]], gap: int) -> dict[int, int] | None:
    """Find 1 or 2 tax/service currency-prefix repairs whose reductions sum exactly to gap."""
    options: list[tuple[int, int, int]] = []
    for idx, ch in enumerate(charges):
        for cand in _strip_rupee_lookalike_candidates(ch):
            reduction = ch["paise"] - cand
            if 0 < reduction <= gap:
                options.append((idx, cand, reduction))

    for idx, cand, red in options:
        if red == gap:
            return {idx: cand}
    for (i1, c1, r1), (i2, c2, r2) in combinations(options, 2):
        if i1 != i2 and r1 + r2 == gap:
            return {i1: c1, i2: c2}
    return None


def parse_receipt_rows(rows: list[list[tuple[float, float, str]]]) -> dict[str, Any]:
    """Parse ordered OCR rows and return verified receipt payload."""
    detailed = _extract_detailed_rows(rows)
    return verify_and_reconcile(detailed)["payload"]


def scan_with_opencv(bgr_img: np.ndarray) -> dict[str, Any] | None:
    """Run multi-pass OpenCV + RapidOCR and pick the best mathematically verified parse."""
    ocr = _get_rapidocr()
    variants = preprocess_receipt_variants(bgr_img)
    started = time.monotonic()

    candidates: list[dict[str, Any]] = []
    for idx, (variant_name, variant_img) in enumerate(variants):
        if idx > 0 and (time.monotonic() - started) > 12.0:
            break
        result, _ = ocr(variant_img)
        if not result:
            continue
        rows = _group_ocr_rows(result)
        detailed = _extract_detailed_rows(rows)
        checked = verify_and_reconcile(detailed)
        if not checked["payload"]["items"]:
            continue
        checked["variant"] = variant_name
        candidates.append(checked)

        # Stop immediately if an un-repaired view passes 100% mathematical verification.
        if checked["verified"] and not checked["repairs"]:
            break

    if not candidates:
        return None

    # Rank: verified first, fewest repairs second, lowest arithmetic error third, most items fourth.
    candidates.sort(
        key=lambda c: (
            0 if c["verified"] else 1,
            len(c["repairs"]),
            c["error_score"],
            -len(c["payload"]["items"]),
        )
    )
    return candidates[0]


def scan_receipt_bytes(image_bytes: bytes, mode: str = "opencv") -> ScanResult:
    """Scan receipt image via OpenCV + RapidOCR, falling back to sample data on failure."""
    normalized_mode = (mode or "opencv").strip().lower()
    if normalized_mode == "sample":
        sample = normalize_receipt_payload(SAMPLE_BILL)
        return ScanResult(
            data=sample,
            engine="sample",
            is_sample=True,
            verified=True,
            subtotal=sum(i["amount"] for i in sample["items"]),
            notice="Loaded sample receipt data.",
            verification_note="Sample receipt totals match.",
        )

    try:
        _, bgr_img = prepare_image(image_bytes)
        best = scan_with_opencv(bgr_img)
    except Exception as exc:  # noqa: BLE001
        logger.warning("OpenCV OCR failed: %s", exc)
        best = None

    if best is not None:
        return ScanResult(
            data=best["payload"],
            engine="opencv",
            is_sample=False,
            verified=best["verified"],
            subtotal=best["subtotal"],
            notice=f"Scanned with OpenCV + RapidOCR ({best['variant']} pass).",
            verification_note=best["verification_note"],
        )

    sample = normalize_receipt_payload(SAMPLE_BILL)
    return ScanResult(
        data=sample,
        engine="sample",
        is_sample=True,
        verified=True,
        subtotal=sum(i["amount"] for i in sample["items"]),
        notice="Could not detect itemized prices in this photo. Loaded sample receipt data — edit freely or try another photo.",
        verification_note="Sample receipt totals match.",
    )
