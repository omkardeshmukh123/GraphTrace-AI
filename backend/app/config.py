from pathlib import Path
from typing import Literal

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

from backend.app.parser_limits import default_parser_memory_mb


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="GRAPHTRACE_", env_file=(".env", "backend/.env"), extra="ignore"
    )

    store: Literal["local", "neo4j"] = "local"
    data_dir: Path = Path(".data")
    cors_origins: list[str] = ["http://localhost:3000", "http://localhost:5173"]
    cors_methods: list[Literal["GET", "POST", "DELETE", "OPTIONS"]] = ["GET", "POST", "DELETE"]
    archive_excludes: list[str] = Field(default_factory=list)
    git_repository_roots: list[Path] = Field(default_factory=list)
    git_timeout_seconds: float = Field(default=30, gt=0)
    github_token: SecretStr = SecretStr("")
    github_cache_max_bytes: int = Field(default=512 * 1024 * 1024, gt=0)
    max_parse_file_bytes: int = Field(default=4 * 1024 * 1024, gt=0)
    parser_timeout_seconds: float = Field(default=60, gt=0)
    parser_memory_mb: int = Field(default_factory=default_parser_memory_mb, ge=128, le=32768)
    analysis_workers: int = Field(default=1, ge=1)
    analysis_queue_size: int = Field(default=3, ge=0)
    parser: str = ""
    graph_writer: str = ""
    ai_provider: Literal["ollama", "openai"] = "ollama"
    openai_api_key: SecretStr = SecretStr("")
    openai_model: str = "gpt-6.1-terra"
    openai_reasoning_effort: str = "low"
    ollama_model: str = "qwen2.5:3b"
    ollama_embedding_model: str = "nomic-embed-text"
    openai_embedding_model: str = "text-embedding-3-small"
    provider_concurrency: int = Field(2, ge=1)
    provider_input_bytes: int | None = Field(None, ge=1)
    ask_max_provider_calls: int | None = Field(None, ge=0)
    ask_max_micro_usd: int | None = Field(None, ge=0)
    input_usd_per_million: float | None = Field(None, gt=0, allow_inf_nan=False)
    output_usd_per_million: float | None = Field(None, gt=0, allow_inf_nan=False)
    embedding_usd_per_million: float | None = Field(None, gt=0, allow_inf_nan=False)
    answer_cache_entries: int = Field(0, ge=0, le=1024)
    provider_output_tokens: int | None = Field(None, ge=1)
    planner_output_tokens: int | None = Field(None, ge=1)
    provider_queue_size: int = Field(4, ge=0)
    provider_queue_timeout_seconds: float = Field(3, gt=0)
    provider_connect_timeout_seconds: float = Field(5, gt=0)
    provider_generation_timeout_seconds: float = Field(120, gt=0)
    provider_embedding_timeout_seconds: float = Field(60, gt=0)
    evidence_items_per_type: int = Field(24, ge=1)
    evidence_excerpt_chars: int = Field(2400, ge=1)
    embedding_cache_bytes: int = Field(32 * 1024 * 1024, ge=0)
    retained_source_max_bytes: int = Field(4 * 1024 ** 3, gt=0)
    neo4j_uri: str = "bolt://localhost:7687"
    neo4j_username: str = "neo4j"
    neo4j_password: SecretStr = SecretStr("")
    neo4j_database: str = "neo4j"
    max_upload_bytes: int = Field(default=20 * 1024 * 1024, gt=0)
    max_extracted_bytes: int = Field(default=100 * 1024 * 1024, gt=0)
    max_files: int = Field(default=2000, gt=0)
    max_sidecar_bytes: int = Field(default=1024 * 1024, gt=0)

    @property
    def neo4j_user(self) -> str:
        """Alias for M2 compatibility where field is named neo4j_user."""
        return self.neo4j_username
