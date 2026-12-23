FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    OMP_NUM_THREADS=1 \
    OPENBLAS_NUM_THREADS=1 \
    RAPIDOCR_MODEL_DIR=/app/models

WORKDIR /app

# Minimal Linux runtime libraries needed by OpenCV/PyMuPDF/ONNX Runtime OpenMP
# plus CA certificates for Clerk JWKS HTTPS calls and RapidOCR model prefetch.
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    libglib2.0-0 \
    libgomp1 \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt ./requirements.txt
RUN pip install --no-cache-dir --upgrade pip \
    && pip install --no-cache-dir -r requirements.txt

COPY app ./app

RUN adduser --disabled-password --gecos "" appuser \
    && mkdir -p /app/models \
    && chown -R appuser:appuser /app

USER appuser

# Pre-download and verify all configured RapidOCR ONNX models (Det, Cls, Rec) as appuser
# during image build so runtime requests never hit permissions issues or lazy downloads.
RUN python -c "import cv2, numpy as np; from app.ocr_engine import get_ocr_engine; img = np.full((96, 320, 3), 255, dtype=np.uint8); cv2.putText(img, 'Paid Rs 100', (16, 60), cv2.FONT_HERSHEY_SIMPLEX, 1.0, (0, 0, 0), 2); eng = get_ocr_engine(); r1 = eng(img, use_cls=False); r2 = eng(img, use_cls=True); assert r1.txts and r2.txts, (r1, r2)"

EXPOSE 8000

CMD ["sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000} --workers 1"]
