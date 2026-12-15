import base64
import os
from dataclasses import dataclass
from pathlib import Path
from typing import Optional

import jwt
from fastapi import Header, HTTPException
from jwt import PyJWKClient


def _read_public_key_from_dotenv(env_path: Path) -> Optional[str]:
    if not env_path.is_file():
        return None
    try:
        for raw_line in env_path.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, val = line.split("=", 1)
            key = key.strip()
            if key in {"CLERK_ISSUER", "CLERK_PUBLISHABLE_KEY", "VITE_CLERK_PUBLISHABLE_KEY"}:
                return val.strip().strip('"').strip("'")
    except OSError:
        return None
    return None


def _issuer_from_publishable_key(pk: str) -> Optional[str]:
    parts = pk.strip().split("_", 2)
    if len(parts) != 3:
        return None
    encoded = parts[2]
    padding = "=" * (-len(encoded) % 4)
    try:
        decoded = base64.b64decode(encoded + padding).decode("utf-8").rstrip("$")
    except Exception:
        return None
    if not decoded or "." not in decoded:
        return None
    return f"https://{decoded}"


def _clean_env_value(raw: Optional[str]) -> str:
    if not raw:
        return ""
    return raw.strip().strip('"').strip("'")


def _resolve_clerk_issuer() -> Optional[str]:
    explicit = _clean_env_value(os.getenv("CLERK_ISSUER")).rstrip("/")
    if explicit:
        return explicit
    pk = _clean_env_value(os.getenv("CLERK_PUBLISHABLE_KEY")) or _clean_env_value(
        os.getenv("VITE_CLERK_PUBLISHABLE_KEY")
    )
    if pk:
        return _issuer_from_publishable_key(pk)

    root_dir = Path(__file__).resolve().parent.parent
    candidates = [
        root_dir / ".env",
        root_dir.parent / "my-clerk-react-app" / ".env.local",
        root_dir.parent / "my-clerk-react-app" / ".env",
    ]
    for path in candidates:
        found = _read_public_key_from_dotenv(path)
        if not found:
            continue
        if found.startswith("https://"):
            return found.rstrip("/")
        if found.startswith("pk_"):
            issuer = _issuer_from_publishable_key(found)
            if issuer:
                return issuer
    return None


@dataclass(frozen=True)
class RequestActor:
    owner_id: str
    is_authenticated: bool


class ClerkTokenVerifier:
    def __init__(self) -> None:
        self._issuer = _resolve_clerk_issuer()
        jwks_url = _clean_env_value(os.getenv("CLERK_JWKS_URL"))
        if not jwks_url and self._issuer:
            jwks_url = f"{self._issuer}/.well-known/jwks.json"
        self._jwks_url = jwks_url
        self._jwk_client: Optional[PyJWKClient] = (
            PyJWKClient(self._jwks_url, cache_keys=True) if self._jwks_url else None
        )

    @property
    def is_configured(self) -> bool:
        return self._jwk_client is not None

    def verify_bearer(self, token: str) -> str:
        if not self._jwk_client:
            raise HTTPException(
                status_code=503,
                detail="Clerk JWKS verifier is not configured on the OCR service.",
            )
        try:
            signing_key = self._jwk_client.get_signing_key_from_jwt(token)
            options = {"verify_aud": False}
            decode_kwargs: dict[str, object] = {
                "algorithms": ["RS256"],
                "options": options,
                "leeway": 15,
            }
            if self._issuer:
                decode_kwargs["issuer"] = self._issuer
            payload = jwt.decode(token, signing_key.key, **decode_kwargs)
            sub = payload.get("sub")
            if not isinstance(sub, str) or not sub.strip():
                raise HTTPException(status_code=401, detail="Invalid Clerk token subject.")
            return sub
        except HTTPException:
            raise
        except Exception as exc:
            raise HTTPException(status_code=401, detail=f"Invalid Clerk session token: {exc}") from exc


_verifier = ClerkTokenVerifier()


def allow_guest_ocr() -> bool:
    return os.getenv("ALLOW_GUEST_OCR", "true").strip().lower() in {"1", "true", "yes"}


def resolve_request_actor(authorization: Optional[str] = Header(default=None)) -> RequestActor:
    if authorization and authorization.strip():
        parts = authorization.strip().split(" ", 1)
        if len(parts) != 2 or parts[0].lower() != "bearer" or not parts[1].strip():
            raise HTTPException(status_code=401, detail="Malformed Authorization Bearer header.")
        sub = _verifier.verify_bearer(parts[1].strip())
        return RequestActor(owner_id=f"user:{sub}", is_authenticated=True)

    if allow_guest_ocr():
        return RequestActor(owner_id="guest", is_authenticated=False)

    raise HTTPException(status_code=401, detail="Authentication is required to scan receipts.")
