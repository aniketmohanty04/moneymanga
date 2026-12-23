import io
import time

import pymupdf
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw, ImageFont

from app.main import app
from app.parser import parse_ocr_text


def _render_receipt_png(lines: list[str], dark_mode: bool = False) -> bytes:
    bg = (18, 22, 28) if dark_mode else (255, 255, 255)
    fg = (242, 245, 250) if dark_mode else (15, 18, 22)
    img = Image.new("RGB", (900, max(240, 80 + len(lines) * 44)), bg)
    draw = ImageDraw.Draw(img)
    try:
        font = ImageFont.truetype("arial.ttf", 28)
    except OSError:
        font = ImageFont.load_default()
    y = 32
    for line in lines:
        draw.text((36, y), line, fill=fg, font=font)
        y += 42
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def _wait_for_job(client: TestClient, job_id: str, headers: dict[str, str] | None = None) -> dict:
    for _ in range(40):
        res = client.get(f"/api/jobs/{job_id}", headers=headers or {})
        assert res.status_code == 200
        body = res.json()
        if body["status"] in ("awaiting_confirmation", "failed"):
            return body
        time.sleep(0.15)
    raise AssertionError("OCR job did not finish in time")


def test_parser_extracts_phonepe_and_grocery_receipt():
    phonepe = """
    Transaction Successful
    08:42 pm on 10 Dec 2026
    Paid to
    Annapurna Mess
    annapurnamess@ybl
    Rs. 1,450.00
    UTR: 634382910412
    """
    res = parse_ocr_text(phonepe, 89.0, "2026-12-15", "upi")
    assert res.merchant == "Annapurna Mess"
    assert res.amount == 1450.0
    assert res.date == "2026-12-10"
    assert res.paymentMethod == "UPI - PhonePe"
    assert res.upiRef == "634382910412"
    assert res.category == "Food"


def test_health_and_validation_rejects_bad_file_and_forged_jwt():
    client = TestClient(app)
    root_res = client.get("/")
    assert root_res.status_code == 200
    assert root_res.json() == {
        "message": "MoneyManga OCR API is running",
        "docs": "/docs",
        "health": "/health",
    }
    assert client.get("/health").status_code == 200

    bad = client.post(
        "/api/transactions/upload",
        files={"file": ("bad.txt", b"not an image", "text/plain")},
    )
    assert bad.status_code == 400

    forged = client.post(
        "/api/transactions/upload",
        headers={"Authorization": "Bearer forged.jwt.token"},
        files={"file": ("slip.png", _render_receipt_png(["Paid to Mess", "Rs. 100"]), "image/png")},
    )
    assert forged.status_code in (401, 503)


def test_real_rapidocr_reads_rendered_light_and_dark_upi_pngs():
    client = TestClient(app)

    png_bytes = _render_receipt_png(
        [
            "Google Pay",
            "Paid to Zolo Mayfield",
            "Rs. 10000.00",
            "10 Dec 2026",
            "UTR: 435910283746",
        ],
        dark_mode=True,
    )
    upload = client.post(
        "/api/transactions/upload",
        data={"sourceHint": "gpay", "todayIso": "2026-12-15"},
        files={"file": ("zolo-dark.png", png_bytes, "image/png")},
    )
    assert upload.status_code == 202
    job = _wait_for_job(client, upload.json()["jobId"])
    assert job["status"] == "awaiting_confirmation", job
    extracted = job["extracted"]
    assert extracted["amount"] == 10000.0
    assert "Zolo" in extracted["merchant"]
    assert extracted["date"] == "2026-12-10"
    assert extracted["category"] == "Rent"
    assert extracted["expenseNature"] == "fixed"
    assert extracted["paymentMethod"] == "UPI - GPay"
    assert extracted["upiRef"] == "435910283746"
    assert job["engine"] == "opencv+rapidocr"
    assert isinstance(extracted["confidence"], int) and 0 <= extracted["confidence"] <= 100


def test_real_pymupdf_reads_pdf_receipt():
    client = TestClient(app)
    doc = pymupdf.open()
    page = doc.new_page()
    page.insert_text(
        (72, 72),
        "FRESH MART SUPERMARKET\nDate: 11/12/2026\nBill No: INV-8821\n2 x Masala Chai  40.00\nGrand Total  Rs. 240.00\nPaid via PhonePe",
        fontsize=14,
    )
    pdf_bytes = doc.tobytes()
    doc.close()

    upload = client.post(
        "/api/transactions/upload",
        data={"sourceHint": "receipt", "todayIso": "2026-12-15"},
        files={"file": ("bill.pdf", pdf_bytes, "application/pdf")},
    )
    assert upload.status_code == 202
    job = _wait_for_job(client, upload.json()["jobId"])
    assert job["status"] == "awaiting_confirmation"
    extracted = job["extracted"]
    assert extracted["merchant"] == "FRESH MART SUPERMARKET"
    assert extracted["amount"] == 240.0
    assert extracted["date"] == "2026-12-11"
    assert extracted["paymentMethod"] == "UPI - PhonePe"
    assert extracted["upiRef"] == "INV-8821"
    assert len(extracted["items"]) >= 1
    assert job["engine"] == "pymupdf-text"
    assert extracted["confidence"] is None


def test_parser_and_endpoint_extract_all_phonepe_history_transactions():
    history_ocr = """
    11:06  00:56  7
    History
    Q  Search
    SHREE RAJA RAJESHWARICAT...  3
    01 Dec  Debited from
    Paid to
    7  R Jayapriya  10
    01 Dec  Debited from
    Paid to
    7  R Jayapriya  ₹10
    01 Dec  Debited fromS
    Paid to
    7  PURPLEFOODS  30
    01 Dec  Debited fromS
    Paid to
    7  METROPOLITAN TRANSPORT ... 19
    01 Dec  Debited from
    Paid to
    7  GAYATHRI R  ₹15
    01 Dec  Debited from
    Q
    Home  Search  Alerts  History
    """
    parsed = parse_ocr_text(history_ocr, 97.2, "2026-12-15", "phonepe")
    assert len(parsed.transactions) == 6
    assert [(tx.merchant, tx.amount, tx.date) for tx in parsed.transactions] == [
        ("SHREE RAJA RAJESHWARICAT...", 3.0, "2026-12-01"),
        ("R Jayapriya", 10.0, "2026-12-01"),
        ("R Jayapriya", 10.0, "2026-12-01"),
        ("PURPLEFOODS", 30.0, "2026-12-01"),
        ("METROPOLITAN TRANSPORT ...", 19.0, "2026-12-01"),
        ("GAYATHRI R", 15.0, "2026-12-01"),
    ]
    assert parsed.transactions[3].category == "Food"
    assert parsed.transactions[4].category == "Fuel"

    client = TestClient(app)
    png_bytes = _render_receipt_png(
        [
            "History",
            "Paid to",
            "R Jayapriya  Rs. 10",
            "01 Dec  Debited from",
            "Paid to",
            "R Jayapriya  Rs. 10",
            "01 Dec  Debited from",
            "Paid to",
            "PURPLE FOODS  Rs. 30",
            "01 Dec  Debited from",
            "Received from",
            "Aniket  + Rs. 200",
            "02 Dec  Credited to",
        ],
        dark_mode=True,
    )
    upload = client.post(
        "/api/transactions/upload",
        data={"sourceHint": "phonepe", "todayIso": "2026-12-15"},
        files={"file": ("history-dark.png", png_bytes, "image/png")},
    )
    assert upload.status_code == 202
    job = _wait_for_job(client, upload.json()["jobId"])
    assert job["status"] == "awaiting_confirmation", job
    txs = job["extracted"]["transactions"]
    assert len(txs) == 4
    assert [tx["amount"] for tx in txs] == [10.0, 10.0, 30.0, 200.0]
    assert txs[2]["category"] == "Food"
    assert txs[3]["type"] == "income"


def test_cors_normalizes_trailing_slashes_and_quotes(monkeypatch):
    from app.main import create_app

    monkeypatch.setenv("CORS_ORIGINS", '"https://moneymanga.vercel.app/", http://localhost:5173/ ')
    test_client = TestClient(create_app())
    preflight = test_client.options(
        "/api/transactions/upload",
        headers={
            "Origin": "https://moneymanga.vercel.app",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "authorization",
        },
    )
    assert preflight.status_code == 200
    assert preflight.headers.get("access-control-allow-origin") == "https://moneymanga.vercel.app"


def test_clerk_issuer_normalization_and_expired_jwt_rejection(monkeypatch):
    import datetime as dt
    import jwt as pyjwt
    from cryptography.hazmat.primitives.asymmetric import rsa
    from fastapi import HTTPException
    from app.auth import ClerkTokenVerifier

    monkeypatch.setenv("CLERK_ISSUER", '"https://clerk.moneymanga.app/"')
    monkeypatch.setenv("CLERK_JWKS_URL", ' "https://clerk.moneymanga.app/.well-known/jwks.json" ')
    verifier = ClerkTokenVerifier()
    assert verifier._issuer == "https://clerk.moneymanga.app"
    assert verifier._jwks_url == "https://clerk.moneymanga.app/.well-known/jwks.json"

    private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    public_key = private_key.public_key()
    expired_token = pyjwt.encode(
        {
            "sub": "user_prod_1",
            "iss": "https://clerk.moneymanga.app",
            "exp": dt.datetime.now(dt.timezone.utc) - dt.timedelta(seconds=60),
        },
        private_key,
        algorithm="RS256",
    )

    class _StubSigningKey:
        key = public_key

    monkeypatch.setattr(verifier._jwk_client, "get_signing_key_from_jwt", lambda _t: _StubSigningKey())
    try:
        verifier.verify_bearer(expired_token)
        raise AssertionError("Expected expired RS256 token to be rejected")
    except HTTPException as exc:
        assert exc.status_code == 401
        assert "Signature has expired" in str(exc.detail)


def test_clerk_proxy_url_and_vercel_pk_live_resolution(monkeypatch):
    import datetime as dt
    import jwt as pyjwt
    from cryptography.hazmat.primitives.asymmetric import rsa
    from app.auth import ClerkTokenVerifier

    for key in (
        "CLERK_ISSUER",
        "CLERK_JWKS_URL",
        "CLERK_PROXY_URL",
        "VITE_CLERK_PROXY_URL",
        "CLERK_PUBLISHABLE_KEY",
        "VITE_CLERK_PUBLISHABLE_KEY",
    ):
        monkeypatch.delenv(key, raising=False)

    # Even with only a Vercel pk_live_* publishable key (decodes to clerk.moneymanga.vercel.app),
    # resolver targets the active Vercel Frontend API proxy JWKS instead of unreachable clerk.*.vercel.app.
    monkeypatch.setenv("CLERK_PUBLISHABLE_KEY", "pk_live_Y2xlcmsubW9uZXltYW5nYS52ZXJjZWwuYXBwJA")
    pk_verifier = ClerkTokenVerifier()
    assert pk_verifier._issuer == "https://moneymanga.vercel.app/__clerk"
    assert pk_verifier._jwks_url == "https://moneymanga.vercel.app/__clerk/.well-known/jwks.json"

    # Explicit CLERK_PROXY_URL sets issuer & JWKS endpoint cleanly even with surrounding tabs/quotes.
    monkeypatch.setenv("CLERK_PROXY_URL", ' "\thttps://moneymanga.vercel.app/__clerk/" ')
    proxy_verifier = ClerkTokenVerifier()
    assert proxy_verifier._issuer == "https://moneymanga.vercel.app/__clerk"
    assert proxy_verifier._jwks_url == "https://moneymanga.vercel.app/__clerk/.well-known/jwks.json"

    private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    public_key = private_key.public_key()

    class _StubKey:
        key = public_key

    monkeypatch.setattr(proxy_verifier._jwk_client, "get_signing_key_from_jwt", lambda _t: _StubKey())
    valid_token = pyjwt.encode(
        {
            "sub": "user_live_42",
            "iss": "https://moneymanga.vercel.app/__clerk",
            "exp": dt.datetime.now(dt.timezone.utc) + dt.timedelta(seconds=60),
        },
        private_key,
        algorithm="RS256",
    )
    assert proxy_verifier.verify_bearer(valid_token) == "user_live_42"


def test_health_reports_safe_readiness_and_auth_metadata():
    client = TestClient(app)
    res = client.get("/health")
    assert res.status_code == 200
    payload = res.json()
    assert payload["status"] == "ok"
    assert payload["engine"] == "python-fastapi-rapidocr-opencv-pymupdf"
    assert isinstance(payload["ocrEngineReady"], bool)
    assert isinstance(payload["clerkAuthConfigured"], bool)
    assert isinstance(payload["allowGuestOcr"], bool)
    assert "clerkIssuer" in payload


def test_onnx_threads_pin_to_single_thread_on_render_and_report_staged_progress(monkeypatch):
    from app.ocr_engine import _resolve_onnx_threads, extract_document_text

    monkeypatch.delenv("ONNX_INTRA_THREADS", raising=False)
    monkeypatch.setenv("RENDER", "true")
    assert _resolve_onnx_threads() == 1

    seen: list[tuple[int, str]] = []
    png_bytes = _render_receipt_png(["Paid to Mess Hall", "Rs. 95.00", "19 Dec 2026"])
    txt, _conf, eng = extract_document_text(
        png_bytes,
        "image/png",
        progress_cb=lambda pct, stage: seen.append((pct, stage)),
    )
    assert eng == "opencv+rapidocr"
    assert "Mess Hall" in txt
    assert len(seen) >= 4
    assert [pct for pct, _ in seen] == sorted(pct for pct, _ in seen)


def test_build_ocr_params_honors_custom_model_root_dir(tmp_path, monkeypatch):
    from app.ocr_engine import _build_ocr_params

    custom_dir = tmp_path / "models_cache"
    monkeypatch.setenv("RAPIDOCR_MODEL_DIR", str(custom_dir))
    params = _build_ocr_params()
    assert params["Global.model_root_dir"] == str(custom_dir)
    assert custom_dir.is_dir()






