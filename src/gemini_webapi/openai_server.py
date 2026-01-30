import asyncio
import base64
import hashlib
import json
import os
import re
import tempfile
import time
from pathlib import Path
from typing import Any, Literal

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, StreamingResponse, FileResponse
from httpx import AsyncClient
from pydantic import BaseModel, Field

from .client import GeminiClient
from .constants import Model
from .exceptions import GeminiError, TimeoutError
from .types import Image, ModelOutput
from .utils import logger
from .utils.watermark import remove_watermark_file

DATA_URL_RE = re.compile(r"^data:(?P<mime>[-\\w.+/]+);base64,(?P<data>.+)$", re.DOTALL)
MIME_EXT = {
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "image/jpg": ".jpg",
    "image/webp": ".webp",
    "image/gif": ".gif",
    "image/bmp": ".bmp",
}

app = FastAPI(title="Gemini OpenAI-Compatible API", version="0.1.0")

_client: GeminiClient | None = None
_client_lock = asyncio.Lock()
_config: dict[str, Any] = {}

# Multi-account client management
_clients: dict[str, GeminiClient] = {}  # account_id -> GeminiClient
_client_locks: dict[str, asyncio.Lock] = {}  # account_id -> Lock
_cookie_hashes: dict[str, str] = {}  # account_id -> cookie_hash
_cookie_cache: dict[str, dict[str, Any]] = {}  # account_id -> cookie_data
_cookie_cache_file: Path | None = None


def _load_config() -> dict[str, Any]:
    config_path = os.getenv("GEMINI_CONFIG_PATH", "config.json")
    path = Path(config_path)
    if not path.is_file():
        return {}
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return {}


_config = _load_config()


def _get_setting(key: str, env_name: str, default: Any = None) -> Any:
    if key in _config and _config[key] is not None:
        return _config[key]
    return os.getenv(env_name, default)


def _get_cache_dir() -> Path:
    cache_dir = _get_setting("cache_dir", "GEMINI_CACHE_DIR", "cache")
    path = Path(cache_dir)
    path.mkdir(parents=True, exist_ok=True)
    return path


def _build_cache_url(request: Request, filename: str) -> str:
    base_url = _get_setting("base_url", "GEMINI_BASE_URL")
    if base_url:
        return f"{base_url.rstrip('/')}/v1/images/cache/{filename}"
    return f"{str(request.base_url).rstrip('/')}/v1/images/cache/{filename}"


class ChatCompletionRequest(BaseModel):
    model: str
    messages: list[dict[str, Any]]
    temperature: float | None = None
    max_tokens: int | None = None
    top_p: float | None = None
    n: int | None = None
    stream: bool | None = None


class ImageGenerationRequest(BaseModel):
    prompt: str
    model: str | None = None
    n: int | None = None
    response_format: Literal["url", "b64_json"] | None = None
    size: str | None = None
    image: str | None = None
    images: list[str] | None = None


# Cookie Push API Models
class CookiePushRequest(BaseModel):
    """Cookie推送请求模型"""
    account_id: str = Field(default="default", description="账户ID")
    account_name: str = Field(default="默认账户", description="账户名称")
    domain: str = Field(default="gemini.google.com", description="Cookie域名")
    timestamp: int = Field(default=0, description="时间戳")
    cookies: dict[str, str] = Field(..., description="Cookie键值对")


class CookiePushResponse(BaseModel):
    """Cookie推送响应模型"""
    code: int = Field(default=0, description="状态码，0表示成功")
    message: str = Field(default="success", description="响应消息")
    data: dict[str, Any] | None = Field(default=None, description="响应数据")


class AccountInfo(BaseModel):
    """账户信息模型"""
    account_id: str
    account_name: str
    last_update: int | None = None
    valid: bool = True


# ============ Cookie缓存管理 ============

def _get_cookie_cache_path() -> Path:
    """获取Cookie缓存文件路径"""
    global _cookie_cache_file
    if _cookie_cache_file is None:
        cache_dir = _get_cache_dir()
        _cookie_cache_file = cache_dir / "cookies_cache.json"
    return _cookie_cache_file


def _load_cookie_cache() -> dict[str, dict[str, Any]]:
    """从文件加载Cookie缓存"""
    global _cookie_cache
    cache_path = _get_cookie_cache_path()
    if cache_path.is_file():
        try:
            with open(cache_path, "r", encoding="utf-8") as f:
                data = json.load(f)
                _cookie_cache = data.get("accounts", {})
        except Exception as e:
            logger.warning(f"加载Cookie缓存失败: {e}")
            _cookie_cache = {}
    return _cookie_cache


def _save_cookie_cache() -> None:
    """保存Cookie缓存到文件"""
    global _cookie_cache
    cache_path = _get_cookie_cache_path()
    try:
        with open(cache_path, "w", encoding="utf-8") as f:
            json.dump({"accounts": _cookie_cache}, f, ensure_ascii=False, indent=2)
    except Exception as e:
        logger.error(f"保存Cookie缓存失败: {e}")


def _compute_cookie_hash(cookies: dict[str, str]) -> str:
    """计算Cookie的hash值（仅基于__Secure-1PSID）"""
    key_cookie = cookies.get("__Secure-1PSID", "")
    return hashlib.sha256(key_cookie.encode()).hexdigest()[:16]


async def _get_client_for_account(account_id: str = "default") -> GeminiClient | None:
    """获取指定账户的Client实例（带智能缓存）"""
    global _clients, _client_locks, _cookie_hashes, _cookie_cache
    
    # 确保锁存在
    if account_id not in _client_locks:
        _client_locks[account_id] = asyncio.Lock()
    
    async with _client_locks[account_id]:
        # 检查是否有缓存的Cookie
        if account_id not in _cookie_cache:
            _load_cookie_cache()
        
        if account_id not in _cookie_cache:
            logger.warning(f"账户 {account_id} 无缓存Cookie")
            return None
        
        cached_data = _cookie_cache[account_id]
        cookies = cached_data.get("cookies", {})
        
        if not cookies.get("__Secure-1PSID"):
            logger.warning(f"账户 {account_id} Cookie缺少 __Secure-1PSID")
            return None
        
        # 计算当前Cookie的hash
        current_hash = _compute_cookie_hash(cookies)
        
        # 检查是否可以复用现有Client
        if account_id in _clients and _clients[account_id]._running:
            if _cookie_hashes.get(account_id) == current_hash:
                logger.debug(f"复用账户 {account_id} 的现有Client")
                return _clients[account_id]
            else:
                # Cookie已变化，关闭旧Client
                logger.info(f"账户 {account_id} Cookie已变化，重建Client")
                try:
                    await _clients[account_id].close()
                except Exception:
                    pass
        
        # 创建新Client
        logger.info(f"为账户 {account_id} 创建新Client")
        proxy = _get_setting("proxy", "GEMINI_PROXY")
        timeout = float(_get_setting("timeout", "GEMINI_TIMEOUT", "300"))
        auto_close = _parse_bool(
            str(_get_setting("auto_close", "GEMINI_AUTO_CLOSE", "false")), False
        )
        close_delay = float(_get_setting("close_delay", "GEMINI_CLOSE_DELAY", "300"))
        auto_refresh = _parse_bool(
            str(_get_setting("auto_refresh", "GEMINI_AUTO_REFRESH", "true")), True
        )
        refresh_interval = float(
            _get_setting("refresh_interval", "GEMINI_REFRESH_INTERVAL", "540")
        )
        
        try:
            client = GeminiClient(
                secure_1psid=cookies.get("__Secure-1PSID"),
                secure_1psidts=cookies.get("__Secure-1PSIDTS"),
                proxy=proxy,
            )
            await client.init(
                timeout=timeout,
                auto_close=auto_close,
                close_delay=close_delay,
                auto_refresh=auto_refresh,
                refresh_interval=refresh_interval,
                verbose=True,
            )
            _clients[account_id] = client
            _cookie_hashes[account_id] = current_hash
            return client
        except Exception as e:
            logger.error(f"为账户 {account_id} 创建Client失败: {e}")
            return None


def _parse_bool(value: str | None, default: bool) -> bool:
    if value is None:
        return default
    return value.strip().lower() in {"1", "true", "yes", "y", "on"}


async def _get_client() -> GeminiClient:
    global _client
    if _client and _client._running:
        return _client
    async with _client_lock:
        if _client and _client._running:
            return _client
        secure_1psid = _get_setting("secure_1psid", "GEMINI_SECURE_1PSID")
        secure_1psidts = _get_setting("secure_1psidts", "GEMINI_SECURE_1PSIDTS")
        proxy = _get_setting("proxy", "GEMINI_PROXY")
        timeout = float(_get_setting("timeout", "GEMINI_TIMEOUT", "300"))
        auto_close = _parse_bool(
            str(_get_setting("auto_close", "GEMINI_AUTO_CLOSE", "false")), False
        )
        close_delay = float(_get_setting("close_delay", "GEMINI_CLOSE_DELAY", "300"))
        auto_refresh = _parse_bool(
            str(_get_setting("auto_refresh", "GEMINI_AUTO_REFRESH", "true")), True
        )
        refresh_interval = float(
            _get_setting("refresh_interval", "GEMINI_REFRESH_INTERVAL", "540")
        )

        _client = GeminiClient(
            secure_1psid=secure_1psid,
            secure_1psidts=secure_1psidts,
            proxy=proxy,
        )
        await _client.init(
            timeout=timeout,
            auto_close=auto_close,
            close_delay=close_delay,
            auto_refresh=auto_refresh,
            refresh_interval=refresh_interval,
            verbose=True,
        )
        return _client


def _error_response(
    message: str,
    status_code: int = 400,
    error_type: str = "invalid_request_error",
    param: str | None = None,
    code: str | None = None,
) -> JSONResponse:
    return JSONResponse(
        status_code=status_code,
        content={
            "error": {
                "message": message,
                "type": error_type,
                "param": param,
                "code": code,
            }
        },
    )


def _decode_base64_image(data: str) -> Path:
    data = data.strip()
    match = DATA_URL_RE.match(data)
    if match:
        mime = match.group("mime").lower()
        b64_data = match.group("data")
    else:
        mime = "image/png"
        b64_data = data

    b64_data = re.sub(r"\\s+", "", b64_data)
    try:
        raw = base64.b64decode(b64_data, validate=True)
    except Exception as exc:
        raise ValueError("Invalid base64 image data.") from exc

    suffix = MIME_EXT.get(mime, ".bin")
    tmp = tempfile.NamedTemporaryFile(delete=False, suffix=suffix)
    tmp.write(raw)
    tmp.close()
    return Path(tmp.name)


async def _download_image(url: str) -> Path:
    async with AsyncClient(follow_redirects=True) as client:
        response = await client.get(url, timeout=30.0)
        response.raise_for_status()
        content_type = (response.headers.get("content-type") or "").split(";")[0].strip()
        suffix = MIME_EXT.get(content_type)
        if not suffix:
            suffix = Path(url.split("?")[0]).suffix or ".bin"

        tmp = tempfile.NamedTemporaryFile(delete=False, suffix=suffix)
        tmp.write(response.content)
        tmp.close()
        return Path(tmp.name)


def _extract_text_and_images(content: Any) -> tuple[str, list[str]]:
    if content is None:
        return "", []
    if isinstance(content, str):
        return content, []
    if isinstance(content, list):
        texts: list[str] = []
        images: list[str] = []
        for part in content:
            if not isinstance(part, dict):
                continue
            if part.get("type") == "text":
                text = part.get("text")
                if isinstance(text, str) and text.strip():
                    texts.append(text)
            elif part.get("type") == "image_url":
                image_url = part.get("image_url")
                if isinstance(image_url, dict):
                    url = image_url.get("url")
                else:
                    url = image_url
                if isinstance(url, str) and url.strip():
                    images.append(url.strip())
        return "\n".join(texts).strip(), images
    return "", []


async def _build_prompt_and_files(
    messages: list[dict[str, Any]],
) -> tuple[str, list[Path]]:
    prompt_lines: list[str] = []
    image_inputs: list[str] = []
    for msg in messages:
        role = msg.get("role", "user")
        text, images = _extract_text_and_images(msg.get("content"))
        if not text and images:
            text = "[image]"
        if text:
            prompt_lines.append(f"{role}: {text}")
        else:
            prompt_lines.append(f"{role}:")
        image_inputs.extend(images)

    prompt = "\n".join(prompt_lines).strip()
    if not prompt:
        prompt = "Please analyze the provided input."

    files: list[Path] = []
    for image_input in image_inputs:
        if image_input.startswith("data:"):
            files.append(_decode_base64_image(image_input))
            continue
        try:
            files.append(_decode_base64_image(image_input))
            continue
        except ValueError:
            pass
        if image_input.startswith("http://") or image_input.startswith("https://"):
            files.append(await _download_image(image_input))
        else:
            raise ValueError("Unsupported image_url format.")

    return prompt, files


async def _images_to_response(
    images: list[Image],
    response_format: Literal["url", "b64_json"],
) -> list[dict[str, str]]:
    data: list[dict[str, str]] = []
    if response_format == "url":
        for image in images:
            data.append({"url": image.url})
        return data

    with tempfile.TemporaryDirectory() as tmp_dir:
        for index, image in enumerate(images):
            filename = f"image_{index}.png"
            path = await image.save(path=tmp_dir, filename=filename, verbose=False)
            if not path:
                continue
            raw = Path(path).read_bytes()
            b64 = base64.b64encode(raw).decode()
            data.append({"b64_json": b64})

    return data


async def _cache_images(
    images: list[Image],
    request: Request,
) -> list[dict[str, str]]:
    cache_dir = _get_cache_dir()
    cache_timeout = float(
        _get_setting("cache_image_timeout", "GEMINI_CACHE_IMAGE_TIMEOUT", "60")
    )
    cache_retries = int(
        _get_setting("cache_image_retries", "GEMINI_CACHE_IMAGE_RETRIES", "2")
    )
    cache_retry_delay = float(
        _get_setting("cache_image_retry_delay", "GEMINI_CACHE_IMAGE_RETRY_DELAY", "0.6")
    )
    data: list[dict[str, str]] = []
    for index, image in enumerate(images):
        suffix = Path(image.url.split("?")[0]).suffix or ".png"
        filename = f"img_{int(time.time() * 1000)}_{index}{suffix}"
        try:
            saved = await image.save(
                path=str(cache_dir),
                filename=filename,
                verbose=False,
                timeout=cache_timeout,
                retries=cache_retries,
                retry_delay=cache_retry_delay,
            )
        except Exception as exc:
            logger.warning(f"Failed to cache image: {image.url} ({type(exc).__name__})")
            continue
        if not saved:
            logger.warning(f"Image cache skipped (invalid filename): {image.url}")
            continue
        try:
            remove_watermark_file(saved)
        except Exception as exc:
            logger.warning(
                f"Failed to remove watermark: {saved} ({type(exc).__name__})"
            )
        url = _build_cache_url(request, Path(saved).name)
        logger.info(f"Cached image saved: {saved} -> {url}")
        data.append({"url": url})
    return data


def _split_preserve_whitespace(text: str) -> list[str]:
    if not text:
        return []
    return re.findall(r"\s+|\S+", text)


@app.get("/v1/models")
async def list_models() -> dict[str, Any]:
    data = []
    for model in Model:
        data.append(
            {
                "id": model.model_name,
                "object": "model",
                "created": 0,
                "owned_by": "gemini-webapi",
            }
        )
    return {"object": "list", "data": data}


@app.post("/v1/chat/completions")
async def create_chat_completion(payload: ChatCompletionRequest, request: Request):
    n = payload.n or 1
    if n < 1:
        return _error_response("Parameter 'n' must be >= 1.", status_code=400)

    async def _stream_response(prompt: str, files: list[Path]):
        temp_paths = files
        try:
            client = await _get_client()
            output = await client.generate_content(
                prompt=prompt,
                files=[str(path) for path in files] if files else None,
                model=payload.model,
            )
        finally:
            for path in temp_paths:
                try:
                    path.unlink(missing_ok=True)
                except Exception:
                    pass

        created = int(time.time())
        chunk_id = f"chatcmpl-{int(time.time() * 1000)}"
        image_urls: list[str] = []
        if output.images:
            cached = await _cache_images(output.images, request=request)
            image_urls = [item["url"] for item in cached if "url" in item]
        choice_index = 0
        for choice_index, candidate in enumerate(output.candidates[:n]):
            text = candidate.text or ""
            parts = _split_preserve_whitespace(text)
            if not parts:
                data = {
                    "id": chunk_id,
                    "object": "chat.completion.chunk",
                    "created": created,
                    "model": payload.model,
                    "choices": [
                        {"index": choice_index, "delta": {}, "finish_reason": "stop"}
                    ],
                }
                yield f"data: {json.dumps(data)}\n\n"
                continue

            for part in parts:
                data = {
                    "id": chunk_id,
                    "object": "chat.completion.chunk",
                    "created": created,
                    "model": payload.model,
                    "choices": [
                        {
                            "index": choice_index,
                            "delta": {"content": part},
                            "finish_reason": None,
                        }
                    ],
                }
                yield f"data: {json.dumps(data)}\n\n"

        if image_urls:
            images_block = "\n\n[images]\n" + "\n".join(image_urls)
            data = {
                "id": chunk_id,
                "object": "chat.completion.chunk",
                "created": created,
                "model": payload.model,
                "choices": [
                    {
                        "index": choice_index,
                        "delta": {"content": images_block},
                        "finish_reason": None,
                    }
                ],
            }
            yield f"data: {json.dumps(data)}\n\n"

        data = {
            "id": chunk_id,
            "object": "chat.completion.chunk",
            "created": created,
            "model": payload.model,
            "choices": [
                {"index": choice_index, "delta": {}, "finish_reason": "stop"}
            ],
        }
        yield f"data: {json.dumps(data)}\n\n"

        yield "data: [DONE]\n\n"

    try:
        if payload.model:
            Model.from_name(payload.model)
        prompt, files = await _build_prompt_and_files(payload.messages)
    except ValueError as exc:
        return _error_response(str(exc), status_code=400)

    if payload.stream:
        return StreamingResponse(
            _stream_response(prompt, files),
            media_type="text/event-stream",
        )

    temp_paths = files
    try:
        client = await _get_client()
        output = await client.generate_content(
            prompt=prompt,
            files=[str(path) for path in files] if files else None,
            model=payload.model,
        )
    except TimeoutError as exc:
        return _error_response(str(exc), status_code=504, error_type="timeout")
    except GeminiError as exc:
        return _error_response(str(exc), status_code=400)
    except Exception as exc:
        return _error_response(str(exc), status_code=500, error_type="server_error")
    finally:
        for path in temp_paths:
            try:
                path.unlink(missing_ok=True)
            except Exception:
                pass

    image_urls: list[str] = []
    if output.images:
        cached = await _cache_images(output.images, request=request)
        image_urls = [item["url"] for item in cached if "url" in item]

    choices = []
    for index, candidate in enumerate(output.candidates[:n]):
        content = candidate.text
        if image_urls:
            content = (content or "") + "\n\n为你生成好的图片：\n" + "\n".join(image_urls)
        choices.append(
            {
                "index": index,
                "message": {"role": "assistant", "content": content},
                "finish_reason": "stop",
            }
        )

    if image_urls:
        choices.append(
            {
                "index": len(choices),
                "message": {
                    "role": "assistant",
                    "content": "\n".join(image_urls),
                },
                "finish_reason": "stop",
            }
        )

    return {
        "id": f"chatcmpl-{int(time.time() * 1000)}",
        "object": "chat.completion",
        "created": int(time.time()),
        "model": payload.model,
        "choices": choices,
        "usage": {"prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0},
    }


@app.post("/v1/images/generations")
async def create_image(payload: ImageGenerationRequest, request: Request):
    n = payload.n or 1
    if n < 1:
        return _error_response("Parameter 'n' must be >= 1.", status_code=400)

    image_inputs = []
    if payload.image:
        image_inputs.append(payload.image)
    if payload.images:
        image_inputs.extend(payload.images)

    if payload.model:
        try:
            Model.from_name(payload.model)
        except ValueError as exc:
            return _error_response(str(exc), status_code=400)

    files: list[Path] = []
    for image_input in image_inputs:
        try:
            files.append(_decode_base64_image(image_input))
            continue
        except ValueError:
            pass
        if image_input.startswith("http://") or image_input.startswith("https://"):
            files.append(await _download_image(image_input))
        else:
            return _error_response("Unsupported image input format.", status_code=400)

    temp_paths = files
    try:
        client = await _get_client()
        output: ModelOutput = await client.generate_content(
            prompt=payload.prompt,
            files=[str(path) for path in files] if files else None,
            model=payload.model or Model.UNSPECIFIED.model_name,
        )
    except TimeoutError as exc:
        return _error_response(str(exc), status_code=504, error_type="timeout")
    except GeminiError as exc:
        return _error_response(str(exc), status_code=400)
    except Exception as exc:
        return _error_response(str(exc), status_code=500, error_type="server_error")
    finally:
        for path in temp_paths:
            try:
                path.unlink(missing_ok=True)
            except Exception:
                pass

    images = output.images[:n]
    if not images:
        logger.warning("Image generation completed but no images were returned.")
        return _error_response("No images returned from the model.", status_code=502)

    response_format = payload.response_format or "url"
    try:
        if response_format == "url":
            data = await _cache_images(images, request=request)
        else:
            data = await _images_to_response(images, response_format=response_format)
    except Exception as exc:
        return _error_response(str(exc), status_code=500, error_type="server_error")

    if response_format == "url" and not data:
        return _error_response(
            "Image cache failed. Check proxy settings or network access.",
            status_code=502,
        )

    return {
        "created": int(time.time()),
        "data": data,
    }


@app.get("/v1/images/cache/{filename}")
async def get_cached_image(filename: str):
    cache_dir = _get_cache_dir()
    path = cache_dir / filename
    if not path.is_file():
        return _error_response("File not found.", status_code=404)
    return FileResponse(path)


# ============ Cookie推送API ============

@app.post("/v1/cookies", response_model=CookiePushResponse)
async def receive_cookies(payload: CookiePushRequest):
    """
    接收Chrome扩展推送的Cookie
    
    - 自动解析Cookie中的关键字段
    - 缓存到本地文件
    - 智能判断是否需要重建Client
    """
    global _cookie_cache
    
    try:
        account_id = payload.account_id
        cookies = payload.cookies
        
        # 验证必需的Cookie
        if not cookies.get("__Secure-1PSID"):
            return CookiePushResponse(
                code=-1,
                message="缺少必需的Cookie: __Secure-1PSID",
                data=None
            )
        
        # 加载现有缓存
        if not _cookie_cache:
            _load_cookie_cache()
        
        # 检查Cookie是否变化
        old_hash = ""
        if account_id in _cookie_cache:
            old_cookies = _cookie_cache[account_id].get("cookies", {})
            old_hash = _compute_cookie_hash(old_cookies)
        
        new_hash = _compute_cookie_hash(cookies)
        cookie_changed = old_hash != new_hash
        
        # 更新缓存
        _cookie_cache[account_id] = {
            "account_id": account_id,
            "account_name": payload.account_name,
            "domain": payload.domain,
            "cookies": cookies,
            "last_update": int(time.time()),
            "cookie_hash": new_hash
        }
        
        # 保存到文件
        _save_cookie_cache()
        
        # 如果Cookie变化，尝试预热Client
        client_rebuilt = False
        if cookie_changed:
            logger.info(f"账户 {account_id} Cookie已更新，尝试预热Client")
            try:
                client = await _get_client_for_account(account_id)
                client_rebuilt = client is not None
            except Exception as e:
                logger.warning(f"预热Client失败: {e}")
        
        return CookiePushResponse(
            code=0,
            message="Cookie received successfully",
            data={
                "account_id": account_id,
                "client_rebuilt": client_rebuilt,
                "cookie_changed": cookie_changed
            }
        )
        
    except Exception as e:
        logger.error(f"接收Cookie失败: {e}")
        return CookiePushResponse(
            code=-1,
            message=f"接收Cookie失败: {str(e)}",
            data=None
        )


@app.get("/v1/cookies/accounts")
async def list_accounts():
    """
    获取所有已缓存的账户列表
    """
    global _cookie_cache
    
    if not _cookie_cache:
        _load_cookie_cache()
    
    accounts = []
    for account_id, data in _cookie_cache.items():
        # 检查Client是否可用
        valid = account_id in _clients and _clients[account_id]._running
        
        accounts.append({
            "account_id": account_id,
            "account_name": data.get("account_name", ""),
            "last_update": data.get("last_update"),
            "valid": valid
        })
    
    return {
        "code": 0,
        "data": {
            "accounts": accounts
        }
    }


@app.get("/v1/cookies/{account_id}")
async def get_account_cookies(account_id: str):
    """
    获取指定账户的Cookie信息（脱敏）
    """
    global _cookie_cache
    
    if not _cookie_cache:
        _load_cookie_cache()
    
    if account_id not in _cookie_cache:
        return _error_response(f"账户 {account_id} 不存在", status_code=404)
    
    data = _cookie_cache[account_id]
    cookies = data.get("cookies", {})
    
    # 脱敏处理
    masked_cookies = {}
    for name, value in cookies.items():
        if len(value) > 20:
            masked_cookies[name] = value[:10] + "..." + value[-10:]
        else:
            masked_cookies[name] = value
    
    return {
        "code": 0,
        "data": {
            "account_id": account_id,
            "account_name": data.get("account_name", ""),
            "domain": data.get("domain", ""),
            "last_update": data.get("last_update"),
            "cookies": masked_cookies,
            "client_active": account_id in _clients and _clients[account_id]._running
        }
    }


@app.delete("/v1/cookies/{account_id}")
async def delete_account(account_id: str):
    """
    删除指定账户的Cookie缓存和Client
    """
    global _cookie_cache, _clients, _cookie_hashes
    
    if not _cookie_cache:
        _load_cookie_cache()
    
    if account_id not in _cookie_cache:
        return _error_response(f"账户 {account_id} 不存在", status_code=404)
    
    # 关闭Client
    if account_id in _clients:
        try:
            await _clients[account_id].close()
        except Exception:
            pass
        del _clients[account_id]
    
    # 删除hash缓存
    if account_id in _cookie_hashes:
        del _cookie_hashes[account_id]
    
    # 删除Cookie缓存
    del _cookie_cache[account_id]
    _save_cookie_cache()
    
    return {
        "code": 0,
        "message": f"账户 {account_id} 已删除"
    }


@app.post("/v1/cookies/{account_id}/refresh")
async def refresh_account_client(account_id: str):
    """
    强制刷新指定账户的Client
    """
    global _cookie_cache, _clients, _cookie_hashes
    
    if not _cookie_cache:
        _load_cookie_cache()
    
    if account_id not in _cookie_cache:
        return _error_response(f"账户 {account_id} 不存在", status_code=404)
    
    # 关闭现有Client
    if account_id in _clients:
        try:
            await _clients[account_id].close()
        except Exception:
            pass
        del _clients[account_id]
    
    # 清除hash缓存，强制重建
    if account_id in _cookie_hashes:
        del _cookie_hashes[account_id]
    
    # 重建Client
    try:
        client = await _get_client_for_account(account_id)
        if client:
            return {
                "code": 0,
                "message": f"账户 {account_id} Client已刷新",
                "data": {"active": True}
            }
        else:
            return _error_response(f"刷新账户 {account_id} Client失败", status_code=500)
    except Exception as e:
        return _error_response(f"刷新失败: {str(e)}", status_code=500)

