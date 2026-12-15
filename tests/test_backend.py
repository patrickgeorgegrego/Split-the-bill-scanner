"""Backend tests for Split-the-Bill Scanner."""

from __future__ import annotations

import io
import unittest
from pathlib import Path

from fastapi.testclient import TestClient
from PIL import Image, ImageDraw, ImageFont

from app.main import app
from app.scanner import (
    _extract_detailed_rows,
    parse_receipt_rows,
    verify_and_reconcile,
)


def _make_receipt_image_bytes() -> bytes:
    """Create a clean synthetic receipt PNG for OpenCV + RapidOCR testing."""
    img = Image.new("RGB", (760, 720), color=(252, 252, 250))
    draw = ImageDraw.Draw(img)
    try:
        font = ImageFont.truetype("arial.ttf", 28)
    except OSError:
        font = ImageFont.load_default()

    lines = [
        ("SPICE GARDEN RESTAURANT", ""),
        ("4 x Porotta", "60.00"),
        ("1 x Paneer Butter Masala", "240.00"),
        ("1 x Chicken 65", "220.00"),
        ("CGST 2.5%", "13.00"),
        ("SGST 2.5%", "13.00"),
        ("Grand Total", "546.00"),
    ]
    y = 45
    for left, right in lines:
        draw.text((40, y), left, fill=(20, 20, 20), font=font)
        if right:
            draw.text((570, y), right, fill=(20, 20, 20), font=font)
        y += 80

    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


class BackendTests(unittest.TestCase):
    """Test FastAPI endpoints, receipt row parser, OpenCV OCR, and fallbacks."""

    def setUp(self) -> None:
        self.client = TestClient(app)

    def test_static_and_health_endpoints(self) -> None:
        root_resp = self.client.get("/")
        self.assertEqual(root_resp.status_code, 200)
        self.assertIn("SplitSnap", root_resp.text)

        jsqr_resp = self.client.get("/static/vendor/jsQR.js")
        self.assertEqual(jsqr_resp.status_code, 200)
        self.assertGreater(len(jsqr_resp.content), 1000)

        health_resp = self.client.get("/api/health")
        self.assertEqual(health_resp.status_code, 200)
        payload = health_resp.json()
        self.assertEqual(payload["status"], "ok")
        self.assertEqual(payload["default_engine"], "opencv")
        self.assertNotIn("gemini_configured", payload)

    def test_parse_receipt_rows_handles_columns_tax_discount_and_numbers(self) -> None:
        rows = [
            [(10, 200, "Porotta"), (220, 250, "4"), (300, 380, "15.00"), (440, 520, "60.00")],
            [(10, 200, "Chicken 65"), (220, 250, "1"), (440, 520, "220.00")],
            [(10, 200, "CGST 2.5%"), (440, 520, "7.00")],
            [(10, 200, "SGST 2.5%"), (440, 520, "7.00")],
            [(10, 200, "Discount"), (440, 520, "-14.00")],
            [(10, 200, "Grand Total"), (440, 520, "280.00")],
        ]
        parsed = parse_receipt_rows(rows)
        self.assertEqual(
            parsed["items"],
            [
                {"name": "Porotta", "qty": 4, "amount": 6000},
                {"name": "Chicken 65", "qty": 1, "amount": 22000},
            ],
        )
        self.assertEqual(parsed["tax"], 1400)
        self.assertEqual(parsed["discount"], 1400)
        self.assertEqual(parsed["total"], 28000)

    def test_double_verification_repairs_rupee_symbol_misread_as_7_and_R(self) -> None:
        rows = [
            [(10, 200, "2xChicken Biryani"), (440, 520, "R640.00")],
            [(10, 200, "1 x Dal Makhani"), (440, 520, "R260.00")],
            [(10, 200, "3 x Garlic Naan"), (440, 520, "7180.00")],
            [(10, 120, "2 ×"), (130, 280, "Gulab Jamun (2 pc)"), (440, 520, "R180.00")],
            [(10, 200, "2 × Mineral Water"), (440, 520, "80.00")],
            [(10, 200, "SUBTOTAL"), (440, 520, "R1,340.00")],
            [(10, 200, "CGST (2.5%)"), (440, 520, "733.50")],
            [(10, 200, "SGST (2.5%)"), (440, 520, "33.50")],
            [(10, 200, "TOTAL"), (440, 520, "R1,407.00")],
        ]
        detailed = _extract_detailed_rows(rows)
        checked = verify_and_reconcile(detailed)
        self.assertTrue(checked["verified"], checked["verification_note"])
        self.assertEqual(
            checked["payload"]["items"],
            [
                {"name": "Chicken Biryani", "qty": 2, "amount": 64000},
                {"name": "Dal Makhani", "qty": 1, "amount": 26000},
                {"name": "Garlic Naan", "qty": 3, "amount": 18000},
                {"name": "Gulab Jamun (2 pc)", "qty": 2, "amount": 18000},
                {"name": "Mineral Water", "qty": 2, "amount": 8000},
            ],
        )
        self.assertEqual(checked["payload"]["tax"], 6700)
        self.assertEqual(checked["payload"]["total"], 140700)

    def test_scan_endpoint_opencv_synthetic_receipt(self) -> None:
        receipt_png = _make_receipt_image_bytes()
        resp = self.client.post(
            "/api/scan",
            files={"image": ("receipt.png", receipt_png, "image/png")},
            data={"mode": "opencv"},
        )
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertIn("items", data)
        self.assertEqual(data["engine"], "opencv")
        self.assertFalse(data["is_sample"])
        names = [item["name"] for item in data["items"]]
        self.assertTrue(any("Porotta" in n for n in names), f"Parsed items: {data['items']}")
        self.assertTrue(any("Paneer" in n for n in names), f"Parsed items: {data['items']}")
        porotta = next(item for item in data["items"] if "Porotta" in item["name"])
        self.assertEqual(porotta["qty"], 4)
        self.assertEqual(porotta["amount"], 6000)
        self.assertEqual(data["tax"], 2600)
        self.assertEqual(data["total"], 54600)

    def test_scan_fallback_to_sample_on_blank_image(self) -> None:
        blank = Image.new("RGB", (200, 200), color=(255, 255, 255))
        buf = io.BytesIO()
        blank.save(buf, format="PNG")
        resp = self.client.post(
            "/api/scan",
            files={"image": ("blank.png", buf.getvalue(), "image/png")},
            data={"mode": "opencv"},
        )
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertEqual(data["engine"], "sample")
        self.assertTrue(data["is_sample"])
        self.assertGreater(len(data["items"]), 0)

    def test_demo_receipt_scans_with_exact_verified_totals(self) -> None:
        demo_path = Path(__file__).resolve().parents[1] / "app" / "static" / "demo-receipt.jpg"
        self.assertTrue(demo_path.exists())
        resp = self.client.post(
            "/api/scan",
            files={"image": ("Spice_Route_Family_Restaurant.jpg", demo_path.read_bytes(), "image/jpeg")},
            data={"mode": "opencv"},
        )
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertEqual(data["engine"], "opencv")
        self.assertFalse(data["is_sample"])
        self.assertTrue(data["verified"], data.get("verification_note"))
        self.assertEqual(
            data["items"],
            [
                {"name": "Chicken Biryani", "qty": 2, "amount": 64000},
                {"name": "Dal Makhani", "qty": 1, "amount": 26000},
                {"name": "Garlic Naan", "qty": 3, "amount": 18000},
                {"name": "Gulab Jamun (2 pc)", "qty": 2, "amount": 18000},
                {"name": "Mineral Water", "qty": 2, "amount": 8000},
            ],
        )
        self.assertEqual(data["tax"], 6700)
        self.assertEqual(data["subtotal"], 134000)
        self.assertEqual(data["total"], 140700)

    def test_scan_rejects_empty_file(self) -> None:
        resp = self.client.post(
            "/api/scan",
            files={"image": ("empty.png", b"", "image/png")},
        )
        self.assertEqual(resp.status_code, 400)


if __name__ == "__main__":
    unittest.main()
