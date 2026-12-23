from __future__ import annotations

import datetime as dt
import logging
import os
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from dataclasses import asdict, dataclass
from typing import Any, AsyncIterator, Literal, Optional

from fastapi import Depends, FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware

from .auth import (
    RequestActor,
    allow_guest_ocr,
    get_configured_clerk_issuer,
    is_clerk_configured,
    resolve_request_actor,
)
from .ocr_engine import extract_document_text, get_ocr_engine, is_ocr_engine_ready
from .parser import SlipHint, parse_ocr_text

_logger = logging.getLogger("moneymanga.ocr")

MAX_UPLOAD_BYTES = 10 * 1024 * 1024
ALLOWED_MIME_TYPES = {
    "image/jpeg",
    "image/png",
    "image/webp",
    "application/pdf",
}
JOB_TTL_SECONDS = 30 * 60
MAX_STORED_JOBS = 200


@dataclass
class OcrJobRecord:
    jobId: str
    ownerId: str
    status: Literal["processing", "awaiting_confirmation", "failed"]
    uploadedAt: str
    createdMono: float
    progressPct: int
    stage: str
    engine: Optional[str] = None
    extracted: Optional[dict[str, Any]] = None
    error: Optional[str] = None


_jobs_lock = threading.Lock()
_jobs: dict[str, OcrJobRecord] = {}
_executor = ThreadPoolExecutor(max_workers=2, thread_name_prefix="moneymanga-ocr")


def _detect_magic_mime(data: bytes) -> Optional[str]:
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    if data.startswith(b"%PDF-"):
        return "application/pdf"
    return None


def _prune_jobs_locked() -> None:
    now = time.monotonic()
    expired = [jid for jid, rec in _jobs.items() if now - rec.createdMono > JOB_TTL_SECONDS]
    for jid in expired:
        _jobs.pop(jid, None)
    if len(_jobs) > MAX_STORED_JOBS:
        oldest = sorted(_jobs.items(), key=lambda pair: pair[1].createdMono)
        for jid, _ in oldest[: len(_jobs) - MAX_STORED_JOBS]:
            _jobs.pop(jid, None)


def _process_job(
    job_id: str,
    file_bytes: bytes,
    content_type: str,
    slip_hint: SlipHint,
    today_iso: str,
) -> None:
    def _update_progress(pct: int, stage: str) -> None:
        with _jobs_lock:
            job = _jobs.get(job_id)
            if job and job.status == "processing":
                job.progressPct = pct
                job.stage = stage

    try:
        _update_progress(20, "Preparing document for Python OCR…")

        raw_text, confidence, engine_label = extract_document_text(
            file_bytes,
            content_type,
            progress_cb=_update_progress,
        )
        _update_progress(94, "Parsing merchant, ₹ amount, and UPI details…")
        parsed = parse_ocr_text(
            text=raw_text,
            confidence=confidence,
            today_iso=today_iso,
            slip_hint=slip_hint,
        )

        with _jobs_lock:
            job = _jobs.get(job_id)
            if not job:
                return
            job.engine = engine_label
            if not parsed.rawText:
                job.status = "failed"
                job.progressPct = 100
                job.stage = "No readable text found"
                job.error = "Python OCR could not detect readable text in this image or PDF. Try a sharper upload or enter details manually."
                return

            job.status = "awaiting_confirmation"
            job.progressPct = 100
            job.stage = "Extraction ready for verification"
            job.extracted = {
                "merchant": parsed.merchant,
                "amount": parsed.amount,
                "date": parsed.date,
                "category": parsed.category,
                "expenseNature": parsed.expenseNature,
                "paymentMethod": parsed.paymentMethod,
                "upiRef": parsed.upiRef,
                "items": [asdict(item) for item in parsed.items],
                "transactions": [asdict(tx) for tx in parsed.transactions],
                "confidence": parsed.confidence,
                "rawText": parsed.rawText,
                "warnings": parsed.warnings,
            }
    except Exception as exc:
        _logger.exception("OCR job %s failed", job_id)
        with _jobs_lock:
            job = _jobs.get(job_id)
            if job:
                job.status = "failed"
                job.progressPct = 100
                job.stage = "OCR extraction failed"
                job.error = str(exc)


def _warm_ocr_engine_in_background() -> None:
    def _runner() -> None:
        try:
            get_ocr_engine()
        except Exception:
            _logger.exception("Background RapidOCR warmup failed")

    threading.Thread(
        target=_runner,
        name="moneymanga-ocr-warmup",
        daemon=True,
    ).start()


@asynccontextmanager
async def _app_lifespan(_app: FastAPI) -> AsyncIterator[None]:
    _warm_ocr_engine_in_background()
    yield


def _parse_cors_origins(raw: str) -> list[str]:
    origins: list[str] = []
    for entry in raw.split(","):
        cleaned = entry.strip().strip('"').strip("'").rstrip("/")
        if cleaned and cleaned not in origins:
            origins.append(cleaned)
    return origins


def create_app() -> FastAPI:
    app = FastAPI(
        title="MoneyManga Python OCR Service",
        version="1.0.0",
        lifespan=_app_lifespan,
    )

    cors_raw = os.getenv(
        "CORS_ORIGINS",
        "http://localhost:5173,http://127.0.0.1:5173,http://localhost:4173,http://127.0.0.1:4173",
    )
    allow_origins = _parse_cors_origins(cors_raw)
    allow_origin_regex = (
        os.getenv("CORS_ORIGIN_REGEX", "").strip().strip('"').strip("'") or None
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=allow_origins,
        allow_origin_regex=allow_origin_regex,
        allow_credentials=True,
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type"],
    )

    @app.get("/")
    def root() -> dict[str, str]:
        return {
            "message": "MoneyManga OCR API is running",
            "docs": "/docs",
            "health": "/health",
        }

    @app.get("/health")
    def health() -> dict[str, Any]:
        return {
            "status": "ok",
            "engine": "python-fastapi-rapidocr-opencv-pymupdf",
            "ocrEngineReady": is_ocr_engine_ready(),
            "clerkAuthConfigured": is_clerk_configured(),
            "clerkIssuer": get_configured_clerk_issuer(),
            "allowGuestOcr": allow_guest_ocr(),
        }

    @app.post("/api/transactions/upload", status_code=202)
    async def upload_receipt(
        file: UploadFile = File(...),
        sourceHint: Optional[str] = Form(default="upi"),
        todayIso: Optional[str] = Form(default=None),
        actor: RequestActor = Depends(resolve_request_actor),
    ) -> dict[str, Any]:
        raw_bytes = await file.read(MAX_UPLOAD_BYTES + 1)
        if len(raw_bytes) == 0:
            raise HTTPException(status_code=400, detail="Uploaded file is empty.")
        if len(raw_bytes) > MAX_UPLOAD_BYTES:
            raise HTTPException(status_code=413, detail="Documents must be at most 10 MB.")

        detected_mime = _detect_magic_mime(raw_bytes)
        declared_mime = (file.content_type or "").lower()
        effective_mime = detected_mime or declared_mime
        if effective_mime not in ALLOWED_MIME_TYPES:
            raise HTTPException(
                status_code=400,
                detail="Unsupported document type. Upload PNG, JPG, WebP, or PDF.",
            )

        normalized_hint: SlipHint = (
            sourceHint if sourceHint in {"phonepe", "gpay", "upi", "receipt"} else "upi"  # type: ignore[assignment]
        )
        safe_today = dt.date.today().isoformat()
        if todayIso:
            try:
                dt.date.fromisoformat(todayIso.strip())
                safe_today = todayIso.strip()
            except ValueError:
                pass

        job_id = f"job_ocr_{uuid.uuid4().hex}"
        uploaded_at = dt.datetime.now(dt.timezone.utc).isoformat()
        record = OcrJobRecord(
            jobId=job_id,
            ownerId=actor.owner_id,
            status="processing",
            uploadedAt=uploaded_at,
            createdMono=time.monotonic(),
            progressPct=10,
            stage="Queued in Python OCR worker…",
        )
        with _jobs_lock:
            _prune_jobs_locked()
            _jobs[job_id] = record

        _executor.submit(_process_job, job_id, raw_bytes, effective_mime, normalized_hint, safe_today)

        return {
            "jobId": job_id,
            "status": "processing",
            "uploadedAt": uploaded_at,
        }

    @app.get("/api/jobs/{job_id}")
    def get_job_status(
        job_id: str,
        actor: RequestActor = Depends(resolve_request_actor),
    ) -> dict[str, Any]:
        with _jobs_lock:
            job = _jobs.get(job_id)
            if not job or job.ownerId != actor.owner_id:
                raise HTTPException(status_code=404, detail="OCR job not found.")
            return {
                "jobId": job.jobId,
                "status": job.status,
                "uploadedAt": job.uploadedAt,
                "progressPct": job.progressPct,
                "stage": job.stage,
                "engine": job.engine,
                "extracted": job.extracted,
                "error": job.error,
            }

    return app


app = create_app()
