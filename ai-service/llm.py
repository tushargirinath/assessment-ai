import os
import re
import json
import logging
import time
from contextvars import ContextVar
from typing import Type, TypeVar, Optional, List, Any
from pydantic import BaseModel, ValidationError
from openai import OpenAI, APIStatusError, APITimeoutError, RateLimitError

logger = logging.getLogger("ai_service.llm")

T = TypeVar("T", bound=BaseModel)

_llm_requests_made: ContextVar[int] = ContextVar("llm_requests_made", default=0)


def reset_llm_request_count() -> None:
    _llm_requests_made.set(0)


def get_llm_request_count() -> int:
    return _llm_requests_made.get()


def _increment_llm_request_count() -> None:
    _llm_requests_made.set(_llm_requests_made.get() + 1)


def get_llm_config() -> tuple[str, str, str, List[str]]:
    """
    Validates and retrieves LLM credentials and model configurations.
    Fully configurable via environment variables:
    - LLM_API_KEY (or OPENROUTER_API_KEY)
    - LLM_MODEL: Required explicit model name. Fails at startup if missing.
    - LLM_FALLBACK_MODELS: Optional comma-separated list of fallback models.
    - LLM_BASE_URL: Defaults to https://openrouter.ai/api/v1
    Never logs or echoes raw key values.
    """
    api_key = os.getenv("LLM_API_KEY") or os.getenv("OPENROUTER_API_KEY")
    model = os.getenv("LLM_MODEL")
    base_url = (
        os.getenv("LLM_BASE_URL")
        or os.getenv("OPENROUTER_BASE_URL")
        or "https://openrouter.ai/api/v1"
    )
    fallback_models_str = os.getenv("LLM_FALLBACK_MODELS", "")
    fallback_models = [m.strip() for m in fallback_models_str.split(",") if m.strip()]

    if not api_key:
        raise RuntimeError(
            "Missing required environment variable: LLM_API_KEY (or OPENROUTER_API_KEY)"
        )
    if not model or not model.strip():
        raise RuntimeError(
            "Missing required environment variable: LLM_MODEL. An explicit model name is required."
        )

    return api_key, model.strip(), base_url, fallback_models


def repair_json_string(raw: str) -> str:
    """
    Repairs noisy LLM responses (markdown fences, conversational preamble/postamble, trailing commas).
    """
    cleaned = raw.strip()

    # 1. Strip markdown fences if present
    fence_match = re.search(r"```(?:json)?\s*([\s\S]*?)\s*```", cleaned)
    if fence_match:
        cleaned = fence_match.group(1).strip()
    elif cleaned.startswith("```"):
        lines = cleaned.split("\n")
        if lines[0].startswith("```"):
            lines = lines[1:]
        if lines and lines[-1].startswith("```"):
            lines = lines[:-1]
        cleaned = "\n".join(lines).strip()

    # 2. Extract substring between first { or [ and last } or ]
    start_brace = cleaned.find("{")
    start_bracket = cleaned.find("[")

    start_idx = -1
    end_char = ""
    if start_brace != -1 and (start_bracket == -1 or start_brace < start_bracket):
        start_idx = start_brace
        end_char = "}"
    elif start_bracket != -1:
        start_idx = start_bracket
        end_char = "]"

    if start_idx != -1:
        end_idx = cleaned.rfind(end_char)
        if end_idx != -1 and end_idx >= start_idx:
            cleaned = cleaned[start_idx : end_idx + 1]

    # 3. Clean invalid trailing commas (e.g. `",\n}"` -> `"\n}"` or `", ]"` -> `" ]"`)
    cleaned = re.sub(r",\s*([}\]])", r"\1", cleaned)

    return cleaned


def generate_structured(
    prompt: str,
    schema: Type[T],
    system_prompt: Optional[str] = None,
    max_retries_per_model: int = 2,
    timeout: float = 35.0,
    client: Optional[OpenAI] = None,
    max_tokens: Optional[int] = None,
) -> T:
    """
    Robust structured output generation for free-tier LLM models (stateless).

    Guarantees:
    - Automatic fallback through LLM_FALLBACK_MODELS chain if primary model is rate limited or fails.
    - Noise and markdown repair pipeline.
    - Pydantic double-validation feeding specific errors back to the model.
    - Tracks exact number of LLM requests made (including retries/fallbacks) via contextvar.
    - Zero leaks of provider API keys or raw prompts.
    """
    if os.getenv("TESTING") == "1" and client is None:
        raise RuntimeError(
            "Guard activated: Attempted real network call to LLM provider during test execution without a mock client!"
        )

    api_key, primary_model, base_url, fallback_models = get_llm_config()
    model_chain = [primary_model] + [m for m in fallback_models if m != primary_model]

    if client is None:
        client = OpenAI(
            api_key=api_key,
            base_url=base_url,
            timeout=timeout,
            default_headers={
                "HTTP-Referer": "https://assessment-ai.local",
                "X-Title": "Assessment AI",
            },
        )

    schema_json = json.dumps(schema.model_json_schema())

    base_messages = []
    if system_prompt:
        base_messages.append({"role": "system", "content": system_prompt})
    base_messages.append({
        "role": "user",
        "content": (
            f"{prompt}\n\n"
            f"You MUST respond ONLY with a raw JSON object conforming strictly to this JSON Schema:\n"
            f"{schema_json}\n"
            f"Do not include markdown fences, comments, introductory text, or trailing characters."
        ),
    })

    last_error: Optional[Exception] = None

    for model_idx, current_model in enumerate(model_chain):
        messages = list(base_messages)

        for attempt in range(1, max_retries_per_model + 1):
            try:
                _increment_llm_request_count()
                try:
                    kwargs: dict[str, Any] = {
                        "model": current_model,
                        "messages": messages,
                        "response_format": {"type": "json_object"},
                        "temperature": 0.1,
                    }
                    if max_tokens is not None:
                        kwargs["max_tokens"] = max_tokens
                    response = client.chat.completions.create(**kwargs)
                except RateLimitError:
                    raise
                except Exception:
                    # Model might not support response_format={"type": "json_object"}
                    _increment_llm_request_count()
                    fallback_kwargs: dict[str, Any] = {
                        "model": current_model,
                        "messages": messages,
                        "temperature": 0.1,
                    }
                    if max_tokens is not None:
                        fallback_kwargs["max_tokens"] = max_tokens
                    response = client.chat.completions.create(**fallback_kwargs)

                raw_content = response.choices[0].message.content or "{}"
                repaired_json = repair_json_string(raw_content)

                parsed = schema.model_validate_json(repaired_json)
                return parsed

            except ValidationError as ve:
                last_error = ve
                logger.warning(
                    f"Model '{current_model}' output validation failed (attempt {attempt}/{max_retries_per_model})"
                )
                messages.append(
                    {"role": "assistant", "content": raw_content if "raw_content" in locals() else "{}"}
                )
                messages.append({
                    "role": "user",
                    "content": (
                        f"The output failed schema validation:\n{ve}\n"
                        f"Please output corrected, valid JSON conforming to the schema."
                    ),
                })
                time.sleep(1.0 * attempt)

            except (RateLimitError, APIStatusError) as ae:
                last_error = ae
                status_code = getattr(ae, "status_code", None)
                logger.warning(
                    f"Model '{current_model}' returned status {status_code} (attempt {attempt}/{max_retries_per_model})"
                )
                if status_code in (400, 404, 422, 429):
                    # Break out to try fallback model immediately on unavailable model or rate limits
                    break
                elif status_code and status_code >= 500:
                    time.sleep(1.0 * attempt)
                else:
                    break

            except APITimeoutError as te:
                last_error = te
                logger.warning(f"Model '{current_model}' timed out (attempt {attempt}/{max_retries_per_model})")
                time.sleep(1.0 * attempt)

            except Exception as e:
                last_error = e
                logger.warning(f"Model '{current_model}' unexpected error: {e}")
                break

        # Log fallback transition if more models exist in chain
        if model_idx < len(model_chain) - 1:
            next_model = model_chain[model_idx + 1]
            logger.info(f"Transitioning to fallback model: '{next_model}'")

    raise RuntimeError(
        f"All models in fallback chain failed to generate valid structured output: {last_error}"
    )
