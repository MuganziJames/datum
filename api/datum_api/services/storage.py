from __future__ import annotations

import hashlib
import shutil
import time
from pathlib import Path

from datum_api.config import settings


def ensure_storage_dir() -> Path:
    root = settings.storage_dir
    root.mkdir(parents=True, exist_ok=True)
    return root


def save_upload_bytes(revision_id: str, document_id: str, filename: str, content: bytes) -> tuple[Path, str]:
    """Persist uploaded document bytes locally under storage_dir/<revision_id>/<doc_id>_<name>."""
    rev_dir = ensure_storage_dir() / revision_id
    rev_dir.mkdir(parents=True, exist_ok=True)
    safe_name = Path(filename).name
    dest = rev_dir / f"{document_id}_{safe_name}"
    dest.write_bytes(content)
    sha = hashlib.sha256(content).hexdigest()
    return dest, sha


def cleanup_expired_uploads() -> int:
    """Delete local upload folders older than DATUM_FILE_TTL_HOURS to keep free-tier storage tiny."""
    root = settings.storage_dir
    if not root.exists():
        return 0
    cutoff = time.time() - (settings.file_ttl_hours * 3600)
    removed = 0
    for child in root.iterdir():
        try:
            if child.stat().st_mtime < cutoff:
                if child.is_dir():
                    shutil.rmtree(child, ignore_errors=True)
                else:
                    child.unlink(missing_ok=True)
                removed += 1
        except OSError:
            continue
    return removed
