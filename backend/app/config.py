from pathlib import Path
from typing import Literal

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="GRAPHTRACE_", env_file=(".env", "backend/.env"), extra="ignore"
    )

    store: Literal["local", "neo4j"] = "local"
    data_dir: Path = Path(".data")
    cors_origins: list[str] = ["http://localhost:3000", "http://localhost:5173"]
    parser: str = ""
    graph_writer: str = ""
    ai_provider: Literal["ollama", "openai"] = "ollama"
    openai_api_key: SecretStr = SecretStr("")
    openai_model: str = "gpt-6-luna"
    openai_reasoning_effort: str = "none"
    ollama_model: str = "qwen2.5:3b"
    ollama_embedding_model: str = "nomic-embed-text"
    openai_embedding_model: str = "text-embedding-3-small"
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
