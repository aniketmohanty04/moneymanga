import base64
import logging
import os
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Optional

import jwt
from fastapi import Header, HTTPException
from jwt import PyJWKClient

_logger = logging.getLogger("moneymanga.ocr.auth")

_ENV_KEYS_OF_INTEREST = {
    "CLERK_ISSUER",
    "CLERK_JWKS_URL",
    "CLERK_PROXY_URL",
    "VITE_CLERK_PROXY_URL",
    "CLERK_PUBLISHABLE_KEY",
    "VITE_CLERK_PUBLISHABLE_KEY",
}
_VERCEL_CLERK_HOST_RE = re.compile(r"^https://clerk\.([a-z0-9-]+\.vercel\.app)$", re.IGNORECASE)


def _clean_env_value(raw: Optional[str]) -> str:
    if not raw:
        return ""
    return raw.strip().strip('"').strip("'")


def _clean_optional_url(raw: Optional[str]) -> str:
    return _clean_env_value(raw).rstrip("/")


def _read_dotenv_vars(env_path: Path) -> dict[str, str]:
    found: dict[str, str] = {}
    if not env_path.is_file():
        return found
    try:
        for raw_line in env_path.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, val = line.split("=", 1)
            key = key.strip()
            if key in _ENV_KEYS_OF_INTEREST and key not in found:
                cleaned = _clean_env_value(val)
                if cleaned:
                    found[key] = cleaned
    except OSError:
        return {}
    return found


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


def _read_merged_clerk_env() -> dict[str, str]:
    merged: dict[str, str] = {}
    root_dir = Path(__file__).resolve().parent.parent
    # Load lowest-priority local file fallbacks first; real process env wins cleanly.
    candidates = [
        root_dir.parent / "my-clerk-react-app" / ".env",
        root_dir.parent / "my-clerk-react-app" / ".env.local",
        root_dir / ".env",
    ]
    for path in candidates:
        merged.update(_read_dotenv_vars(path))

    for key in _ENV_KEYS_OF_INTEREST:
        val = _clean_env_value(os.getenv(key))
        if val:
            merged[key] = val
    return merged


def _resolve_clerk_settings() -> tuple[Optional[str], list[str], str]:
    """
    Resolve primary Clerk issuer, allowed JWT issuers, and JWKS URL.

    Supports both direct Clerk instances (*.clerk.accounts.dev / custom domains)
    and proxied Vercel production deployments (https://<app>.vercel.app/__clerk).
    """
    env = _read_merged_clerk_env()

    explicit_issuer = _clean_optional_url(env.get("CLERK_ISSUER"))
    explicit_jwks = _clean_optional_url(env.get("CLERK_JWKS_URL"))
    proxy_url = _clean_optional_url(env.get("CLERK_PROXY_URL")) or _clean_optional_url(
        env.get("VITE_CLERK_PROXY_URL")
    )
    pk = env.get("CLERK_PUBLISHABLE_KEY") or env.get("VITE_CLERK_PUBLISHABLE_KEY") or ""
    pk_issuer = _issuer_from_publishable_key(pk) if pk else None

    if explicit_issuer:
        allowed_issuers = [explicit_issuer]
        if proxy_url and proxy_url not in allowed_issuers:
            allowed_issuers.append(proxy_url)
        jwks_url = explicit_jwks or f"{(proxy_url or explicit_issuer)}/.well-known/jwks.json"
        return explicit_issuer, allowed_issuers, jwks_url

    if proxy_url:
        allowed_issuers = [proxy_url]
        if pk_issuer and pk_issuer not in allowed_issuers:
            allowed_issuers.append(pk_issuer)
        jwks_url = explicit_jwks or f"{proxy_url}/.well-known/jwks.json"
        return proxy_url, allowed_issuers, jwks_url

    if pk_issuer:
        # Vercel *.vercel.app domains cannot serve Clerk's hosted clerk.* subdomain directly
        # and route Frontend API + JWKS through https://<app>.vercel.app/__clerk instead.
        vercel_match = _VERCEL_CLERK_HOST_RE.match(pk_issuer)
        if vercel_match and not explicit_jwks:
            inferred_proxy = f"https://{vercel_match.group(1)}/__clerk"
            return inferred_proxy, [inferred_proxy, pk_issuer], f"{inferred_proxy}/.well-known/jwks.json"

        jwks_url = explicit_jwks or f"{pk_issuer}/.well-known/jwks.json"
        return pk_issuer, [pk_issuer], jwks_url

    if explicit_jwks:
        derived_issuer = (
            explicit_jwks[: -len("/.well-known/jwks.json")].rstrip("/")
            if explicit_jwks.endswith("/.well-known/jwks.json")
            else None
        )
        return derived_issuer, ([derived_issuer] if derived_issuer else []), explicit_jwks

    return None, [], ""


@dataclass(frozen=True)
class RequestActor:
    owner_id: str
    is_authenticated: bool


class ClerkTokenVerifier:
    def __init__(self) -> None:
        self._issuer, self._allowed_issuers, self._jwks_url = _resolve_clerk_settings()
        self._jwk_client: Optional[PyJWKClient] = (
            PyJWKClient(
                self._jwks_url,
                cache_keys=True,
                lifespan=300,
                headers={"User-Agent": "MoneyManga-OCR/1.0"},
            )
            if self._jwks_url
            else None
        )

    @property
    def is_configured(self) -> bool:
        return self._jwk_client is not None

    @property
    def issuer(self) -> Optional[str]:
        return self._issuer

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
            if len(self._allowed_issuers) == 1:
                decode_kwargs["issuer"] = self._allowed_issuers[0]
            elif len(self._allowed_issuers) > 1:
                decode_kwargs["issuer"] = self._allowed_issuers
            payload = jwt.decode(token, signing_key.key, **decode_kwargs)
            sub = payload.get("sub")
            if not isinstance(sub, str) or not sub.strip():
                raise HTTPException(status_code=401, detail="Invalid Clerk token subject.")
            return sub
        except HTTPException:
            raise
        except Exception as exc:
            _logger.warning(
                "Clerk JWT verification failed (configured issuer=%s): %s",
                self._issuer,
                exc,
            )
            raise HTTPException(status_code=401, detail=f"Invalid Clerk session token: {exc}") from exc


_verifier = ClerkTokenVerifier()


def is_clerk_configured() -> bool:
    return _verifier.is_configured


def get_configured_clerk_issuer() -> Optional[str]:
    return _verifier.issuer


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
