from __future__ import annotations

from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="DATUM_",
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    database_url: str = "sqlite+aiosqlite:///./datum_local.db"
    storage_dir: Path = Path("./.datum_uploads")
    file_ttl_hours: int = 72
    default_code: str = "ec2"
    notes_llm_mode: str = "off"
    ollama_url: str = "http://localhost:11434"
    ollama_model: str = "llama3.2:3b"
    cors_origins: list[str] = [
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:8000",
        "http://127.0.0.1:8000",
    ]


settings = Settings()
