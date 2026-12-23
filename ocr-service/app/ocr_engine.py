from __future__ import annotations

import os
import threading
from pathlib import Path
from typing import Any, Callable, Optional

import cv2
import numpy as np
import pymupdf
from rapidocr import ModelType, OCRVersion, RapidOCR
from rapidocr.ch_ppocr_cls import TextClsOutput
from rapidocr.ch_ppocr_rec import TextRecOutput
from rapidocr.main import RapidOCRError

_engine_lock = threading.Lock()
_inference_lock = threading.Lock()
_ocr_instance: Optional[RapidOCR] = None

ProgressCallback = Callable[[int, str], None]


def _resolve_onnx_threads() -> int:
    explicit = os.getenv("ONNX_INTRA_THREADS", "").strip()
    if explicit.isdigit() and int(explicit) > 0:
        return int(explicit)

    # Render Free Tier (and CPU-capped Linux containers) expose host CPU cores via
    # os.cpu_count() even when throttled to <= 1 vCPU; spawning N threads thrashes CFS.
    if os.getenv("RENDER", "").strip().lower() in {"1", "true", "yes"}:
        return 1
    cgroup_max = Path("/sys/fs/cgroup/cpu.max")
    if cgroup_max.is_file():
        try:
            parts = cgroup_max.read_text(encoding="utf-8").strip().split()
            if len(parts) == 2 and parts[0] != "max" and int(parts[1]) > 0:
                if int(parts[0]) / int(parts[1]) <= 1.0:
                    return 1
        except (OSError, ValueError):
            pass

    return min(4, max(1, (os.cpu_count() or 2) // 2))


def _build_ocr_params() -> dict[str, Any]:
    params: dict[str, Any] = {
        "Global.use_cls": True,
        "Det.ocr_version": OCRVersion.PPOCRV4,
        "Det.model_type": ModelType.MOBILE,
        "Det.limit_type": "min",
        "Det.limit_side_len": 736,
        "Rec.ocr_version": OCRVersion.PPOCRV6,
        "Rec.model_type": ModelType.SMALL,
        "EngineConfig.onnxruntime.intra_op_num_threads": _resolve_onnx_threads(),
        "EngineConfig.onnxruntime.inter_op_num_threads": 1,
    }
    model_dir = os.getenv("RAPIDOCR_MODEL_DIR", "").strip()
    if model_dir:
        Path(model_dir).mkdir(parents=True, exist_ok=True)
        params["Global.model_root_dir"] = model_dir
    return params


def get_ocr_engine() -> RapidOCR:
    global _ocr_instance
    if _ocr_instance is None:
        with _engine_lock:
            if _ocr_instance is None:
                _ocr_instance = RapidOCR(params=_build_ocr_params())
    return _ocr_instance


def is_ocr_engine_ready() -> bool:
    return _ocr_instance is not None


def preprocess_bgr_image(bgr: np.ndarray) -> np.ndarray:
    height, width = bgr.shape[:2]
    if height <= 0 or width <= 0:
        return bgr

    max_dim = 1280
    min_long_edge = 800
    long_edge = max(width, height)
    scale = 1.0
    if long_edge < min_long_edge:
        scale = min(2.0, min_long_edge / max(1, long_edge))
    if max(width * scale, height * scale) > max_dim:
        scale = max_dim / long_edge

    if abs(scale - 1.0) > 0.05:
        interp = cv2.INTER_CUBIC if scale > 1.0 else cv2.INTER_AREA
        bgr = cv2.resize(
            bgr,
            (max(1, int(round(width * scale))), max(1, int(round(height * scale)))),
            interpolation=interp,
        )

    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
    # Dark-mode PhonePe/GPay screenshots invert cleanly to dark text on light canvas
    if float(np.mean(gray)) < 105.0:
        bgr = 255 - bgr

    return bgr


def _assemble_lines(boxes: Any, txts: Any, scores: Any) -> tuple[str, float]:
    if not txts:
        return "", 0.0

    entries: list[tuple[float, float, float, str, float]] = []
    heights: list[float] = []

    for idx, text in enumerate(txts):
        clean_text = str(text).strip()
        if not clean_text:
            continue
        score = float(scores[idx]) if scores is not None and idx < len(scores) else 0.0
        box = boxes[idx] if boxes is not None and idx < len(boxes) else None
        if box is not None and len(box) >= 4:
            xs = [float(pt[0]) for pt in box]
            ys = [float(pt[1]) for pt in box]
            x_min = min(xs)
            y_center = sum(ys) / len(ys)
            box_h = max(8.0, max(ys) - min(ys))
        else:
            x_min = 0.0
            y_center = float(idx * 24)
            box_h = 20.0
        heights.append(box_h)
        entries.append((y_center, x_min, box_h, clean_text, score))

    if not entries:
        return "", 0.0

    median_h = float(np.median(heights)) if heights else 20.0
    row_threshold = max(8.0, median_h * 0.55)

    entries.sort(key=lambda item: (item[0], item[1]))
    rows: list[list[tuple[float, float, float, str, float]]] = []
    for item in entries:
        if not rows or abs(item[0] - rows[-1][0][0]) > row_threshold:
            rows.append([item])
        else:
            rows[-1].append(item)

    assembled_lines: list[str] = []
    all_scores: list[float] = []
    for row in rows:
        row.sort(key=lambda item: item[1])
        assembled_lines.append("  ".join(item[3] for item in row))
        all_scores.extend(item[4] for item in row)

    avg_confidence = (sum(all_scores) / len(all_scores) * 100.0) if all_scores else 0.0
    return "\n".join(assembled_lines), avg_confidence


def _emit_progress(progress_cb: Optional[ProgressCallback], pct: int, stage: str) -> None:
    if progress_cb is not None:
        progress_cb(pct, stage)


def _recognize_in_chunks(
    engine: RapidOCR,
    crops: list[np.ndarray],
    progress_cb: Optional[ProgressCallback],
    pct_start: int = 50,
    pct_end: int = 88,
) -> TextRecOutput:
    total = len(crops)
    if total == 0:
        return TextRecOutput(imgs=[], txts=(), scores=[], word_results=())

    chunk_size = 8 if total > 8 else total
    all_imgs: list[np.ndarray] = []
    all_txts: list[str] = []
    all_scores: list[float] = []
    all_words: list[tuple[Any, ...]] = []
    total_elapse = 0.0

    for idx in range(0, total, chunk_size):
        chunk = crops[idx : idx + chunk_size]
        try:
            chunk_res = engine.recognize_txt(chunk)
            txts = list(chunk_res.txts or [])
            scores = list(chunk_res.scores or [])
            imgs = list(chunk_res.imgs or chunk)
            words = list(chunk_res.word_results or [])
            if chunk_res.elapse:
                total_elapse += float(chunk_res.elapse)
        except RapidOCRError:
            txts = [""] * len(chunk)
            scores = [0.0] * len(chunk)
            imgs = chunk
            words = [("", 0.0, None)] * len(chunk)

        while len(txts) < len(chunk):
            txts.append("")
        while len(scores) < len(chunk):
            scores.append(0.0)
        while len(imgs) < len(chunk):
            imgs.append(chunk[len(imgs)])
        while len(words) < len(chunk):
            words.append(("", 0.0, None))

        all_txts.extend(txts[: len(chunk)])
        all_scores.extend(scores[: len(chunk)])
        all_imgs.extend(imgs[: len(chunk)])
        all_words.extend(words[: len(chunk)])

        done = min(total, idx + len(chunk))
        pct = int(pct_start + (pct_end - pct_start) * (done / total))
        _emit_progress(progress_cb, pct, f"Recognizing text ({done}/{total} regions)…")

    return TextRecOutput(
        imgs=all_imgs,
        txts=tuple(all_txts),  # type: ignore[arg-type]
        scores=all_scores,
        word_results=tuple(all_words),  # type: ignore[arg-type]
        elapse=total_elapse,
    )


def _run_rapidocr_on_bgr(
    bgr: np.ndarray,
    progress_cb: Optional[ProgressCallback] = None,
    pct_base: int = 30,
    pct_end: int = 90,
) -> tuple[str, float]:
    _emit_progress(progress_cb, pct_base, "Preprocessing receipt image…")
    prepared = preprocess_bgr_image(bgr)
    engine = get_ocr_engine()

    with _inference_lock:
        engine.update_params(use_det=True, use_cls=False, use_rec=True)
        ori_img = engine.load_img(prepared)
        p_img, op_record = engine.preprocess_img(ori_img)

        det_pct = pct_base + max(4, (pct_end - pct_base) // 6)
        _emit_progress(progress_cb, det_pct, "Detecting text layout…")
        try:
            crops, det_res = engine.detect_and_crop(p_img, op_record)
        except RapidOCRError:
            crops, det_res = [], None

        rec_start = det_pct + max(6, (pct_end - pct_base) // 6)
        if crops and det_res is not None:
            _emit_progress(progress_cb, rec_start, f"Recognizing {len(crops)} text regions…")
            rec_res = _recognize_in_chunks(engine, crops, progress_cb, rec_start, pct_end)
            result = engine.build_final_output(
                ori_img, det_res, TextClsOutput(), rec_res, crops, op_record
            )
            text, conf = _assemble_lines(
                getattr(result, "boxes", None),
                getattr(result, "txts", None),
                getattr(result, "scores", None),
            )
            if text:
                return text, conf

        # Fallback with angle classification only if fast pass produced no text (e.g. upside-down receipt)
        _emit_progress(progress_cb, rec_start, "Retrying orientation check…")
        result = engine(prepared, use_cls=True)
        return _assemble_lines(
            getattr(result, "boxes", None),
            getattr(result, "txts", None),
            getattr(result, "scores", None),
        )


def extract_document_text(
    file_bytes: bytes,
    content_type: str,
    progress_cb: Optional[ProgressCallback] = None,
) -> tuple[str, Optional[float], str]:
    if content_type == "application/pdf":
        _emit_progress(progress_cb, 25, "Reading PDF receipt pages…")
        doc = pymupdf.open(stream=file_bytes, filetype="pdf")
        try:
            if doc.page_count == 0:
                return "", 0.0, "pymupdf"

            text_chunks: list[str] = []
            for page in doc[:5]:
                page_text = page.get_text("text").strip()
                if page_text:
                    text_chunks.append(page_text)
            combined_pdf_text = "\n".join(text_chunks).strip()
            if len(combined_pdf_text) >= 20:
                _emit_progress(progress_cb, 90, "Extracted text from PDF…")
                return combined_pdf_text, None, "pymupdf-text"

            # Scanned / image-only PDF: rasterize up to 3 pages at 150 DPI and run RapidOCR
            pages_to_scan = list(doc[:3])
            ocr_pages: list[str] = []
            confidences: list[float] = []
            span = max(15, 65 // max(1, len(pages_to_scan)))
            for page_idx, page in enumerate(pages_to_scan):
                page_start = 25 + page_idx * span
                page_end = min(92, page_start + span)
                _emit_progress(
                    progress_cb,
                    page_start,
                    f"Scanning PDF page {page_idx + 1} of {len(pages_to_scan)}…",
                )
                pix = page.get_pixmap(dpi=150, alpha=False)
                img_array = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width, pix.n)
                bgr = cv2.cvtColor(img_array, cv2.COLOR_RGB2BGR)
                page_ocr, page_conf = _run_rapidocr_on_bgr(
                    bgr, progress_cb=progress_cb, pct_base=page_start, pct_end=page_end
                )
                if page_ocr:
                    ocr_pages.append(page_ocr)
                    confidences.append(page_conf)
            combined = "\n".join(ocr_pages).strip()
            avg_conf = (sum(confidences) / len(confidences)) if confidences else 0.0
            return combined, avg_conf, "pymupdf+rapidocr"
        finally:
            doc.close()

    _emit_progress(progress_cb, 22, "Decoding uploaded image…")
    arr = np.frombuffer(file_bytes, dtype=np.uint8)
    bgr = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if bgr is None:
        raise ValueError("Uploaded image could not be decoded by OpenCV.")

    text, conf = _run_rapidocr_on_bgr(bgr, progress_cb=progress_cb, pct_base=30, pct_end=90)
    return text, conf, "opencv+rapidocr"
