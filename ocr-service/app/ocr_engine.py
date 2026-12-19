from __future__ import annotations

import threading
from typing import Any, Optional

import cv2
import numpy as np
import pymupdf
from rapidocr import RapidOCR

_engine_lock = threading.Lock()
_inference_lock = threading.Lock()
_ocr_instance: Optional[RapidOCR] = None


def get_ocr_engine() -> RapidOCR:
    global _ocr_instance
    if _ocr_instance is None:
        with _engine_lock:
            if _ocr_instance is None:
                _ocr_instance = RapidOCR()
    return _ocr_instance


def is_ocr_engine_ready() -> bool:
    return _ocr_instance is not None


def preprocess_bgr_image(bgr: np.ndarray) -> np.ndarray:
    height, width = bgr.shape[:2]
    if height <= 0 or width <= 0:
        return bgr

    max_dim = 1600
    min_long_edge = 850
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


def _run_rapidocr_on_bgr(bgr: np.ndarray) -> tuple[str, float]:
    prepared = preprocess_bgr_image(bgr)
    engine = get_ocr_engine()
    with _inference_lock:
        result = engine(prepared)
    return _assemble_lines(
        getattr(result, "boxes", None),
        getattr(result, "txts", None),
        getattr(result, "scores", None),
    )


def extract_document_text(file_bytes: bytes, content_type: str) -> tuple[str, Optional[float], str]:
    if content_type == "application/pdf":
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
                return combined_pdf_text, None, "pymupdf-text"

            # Scanned / image-only PDF: rasterize up to 3 pages at 150 DPI and run RapidOCR
            ocr_pages: list[str] = []
            confidences: list[float] = []
            for page in doc[:3]:
                pix = page.get_pixmap(dpi=150, alpha=False)
                img_array = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width, pix.n)
                bgr = cv2.cvtColor(img_array, cv2.COLOR_RGB2BGR)
                page_ocr, page_conf = _run_rapidocr_on_bgr(bgr)
                if page_ocr:
                    ocr_pages.append(page_ocr)
                    confidences.append(page_conf)
            combined = "\n".join(ocr_pages).strip()
            avg_conf = (sum(confidences) / len(confidences)) if confidences else 0.0
            return combined, avg_conf, "pymupdf+rapidocr"
        finally:
            doc.close()

    arr = np.frombuffer(file_bytes, dtype=np.uint8)
    bgr = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if bgr is None:
        raise ValueError("Uploaded image could not be decoded by OpenCV.")

    text, conf = _run_rapidocr_on_bgr(bgr)
    return text, conf, "opencv+rapidocr"
