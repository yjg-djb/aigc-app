import hashlib
import math
import re

from app.models.providers.base import ModelProvider
from app.models.types import ModelCapability, ModelRequest, ModelResponse, ProviderHealth


class HashEmbeddingProvider(ModelProvider):
    """Deterministic local feature-hashing baseline with no external credentials."""

    def __init__(self, dimensions: int = 256) -> None:
        if dimensions < 32:
            raise ValueError("Embedding dimensions must be at least 32")
        self._dimensions = dimensions

    @property
    def provider_id(self) -> str:
        return "local-hash-embedding"

    @property
    def capabilities(self) -> frozenset[ModelCapability]:
        return frozenset({ModelCapability.EMBEDDING})

    def _tokens(self, text: str) -> list[str]:
        normalized = text.casefold()
        words = re.findall(r"[a-z0-9_]+|[\u4e00-\u9fff]", normalized)
        bigrams = [f"{left}{right}" for left, right in zip(words, words[1:], strict=False)]
        return [*words, *bigrams]

    def _embed(self, text: str) -> list[float]:
        vector = [0.0] * self._dimensions
        for token in self._tokens(text):
            digest = hashlib.blake2b(token.encode("utf-8"), digest_size=16).digest()
            index = int.from_bytes(digest[:8], "big") % self._dimensions
            sign = 1.0 if digest[8] & 1 else -1.0
            vector[index] += sign
        norm = math.sqrt(sum(value * value for value in vector))
        if norm:
            return [value / norm for value in vector]
        return vector

    async def generate(self, request: ModelRequest) -> ModelResponse:
        return ModelResponse(
            provider=self.provider_id,
            model=request.model or "hash-embedding-v1",
            capability=ModelCapability.EMBEDDING,
            output=self._embed(request.prompt),
        )

    async def health(self) -> ProviderHealth:
        return ProviderHealth(
            provider=self.provider_id,
            status="ready",
            detail=f"dimensions={self._dimensions}",
        )
