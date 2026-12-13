import os
import sys
import json
import ssl
import time
import uuid
import hashlib
import socket
import random
import urllib.request
import urllib.parse
from pathlib import Path
import requests
import websocket
from dotenv import load_dotenv

# Настройка UTF-8 для консоли Windows
if sys.platform == "win32" and hasattr(sys.stdout, "reconfigure"):
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:
        pass

# 1. Загрузка переменных окружения из .env
load_dotenv()

# Адрес сервера берется из переменных окружения COMFYUI_API_URL / COMFYUI_SERVER_ADDRESS
SERVER_ADDRESS = os.getenv("COMFYUI_SERVER_ADDRESS", "mrskele.tail5c1221.ts.net")
COMFYUI_FALLBACK_HOST = "mrskele.tail5c1221.ts.net"
COMFYUI_FALLBACK_IP = os.getenv("COMFYUI_FALLBACK_IP", "100.126.92.69").strip()


def _resolve_comfy_target(server_address: str | None = None) -> tuple[str, str, dict[str, str], bool]:
    """
    Resolves ComfyUI HTTP and WebSocket base URLs without mutating global socket.getaddrinfo.
    Returns (http_base, ws_base, headers, is_https).
    """
    raw = (
        server_address
        or os.getenv("COMFYUI_API_URL")
        or os.getenv("COMFYUI_SERVER_ADDRESS")
        or SERVER_ADDRESS
    ).strip()
    if "://" not in raw:
        raw = f"https://{raw}"
    parsed = urllib.parse.urlparse(raw)
    scheme = (parsed.scheme or "https").lower()
    is_https = scheme == "https"
    ws_scheme = "wss" if is_https else "ws"
    hostname = parsed.hostname or SERVER_ADDRESS
    port = parsed.port
    orig_netloc = parsed.netloc or hostname

    connect_host = hostname
    try:
        socket.getaddrinfo(hostname, port or (443 if is_https else 80), type=socket.SOCK_STREAM)
    except socket.gaierror:
        fallback_ip = (
            os.getenv("COMFYUI_FALLBACK_IP", "").strip()
            if "COMFYUI_FALLBACK_IP" in os.environ
            else COMFYUI_FALLBACK_IP
        )
        if fallback_ip and (hostname == COMFYUI_FALLBACK_HOST or "COMFYUI_FALLBACK_IP" in os.environ):
            connect_host = fallback_ip

    connect_netloc = f"{connect_host}:{port}" if port else connect_host
    headers = {"Host": orig_netloc} if connect_host != hostname else {}
    return f"{scheme}://{connect_netloc}", f"{ws_scheme}://{connect_netloc}", headers, is_https


def _file_sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def _upload_reference_image(
    http_base: str,
    ref_path: Path,
    ref_hash: str,
    timeout: float,
    headers: dict[str, str] | None = None,
    is_https: bool = True,
) -> str:
    """Uploads a local reference portrait to ComfyUI /upload/image with deterministic filename."""
    ext = ref_path.suffix.lower() or ".png"
    remote_name = f"hero_ref_{ref_hash[:16]}{ext}"
    mime = "image/webp" if ext == ".webp" else "image/jpeg" if ext in (".jpg", ".jpeg") else "image/png"
    with open(ref_path, "rb") as f:
        resp = requests.post(
            f"{http_base}/upload/image",
            files={"image": (remote_name, f, mime)},
            data={"overwrite": "true"},
            headers=headers or {},
            verify=False if is_https else True,
            timeout=timeout,
        )
    resp.raise_for_status()
    return resp.json().get("name") or remote_name


def _build_qwen21_reference_workflow(
    base_workflow: dict,
    ref_image_name: str,
    prompt: str,
    negative_prompt: str,
    resolution: int,
    steps: int,
    cfg: float,
    seed: int,
    filename_prefix: str,
) -> dict:
    """
    Converts the base Qwen 2.1 Turbo workflow to use TextEncodeQwenImage21 + LoadImage
    so the hero from `ref_image_name` preserves their exact face, hair, and outfit in the scene.
    """
    unet_name = base_workflow.get("1", {}).get("inputs", {}).get("unet_name", "qwen_image_2.1_turbo_Q4_K_M.gguf")
    clip_inputs = base_workflow.get("2", {}).get("inputs", {})
    vae_name = base_workflow.get("3", {}).get("inputs", {}).get("vae_name", "qwen_image_2.1_vae_bf16.safetensors")

    return {
        "1": {
            "inputs": {"unet_name": unet_name},
            "class_type": "UnetLoaderGGUF",
        },
        "2": {
            "inputs": {
                "clip_name": clip_inputs.get("clip_name", "qwen3vl_8b_int8_convrot.safetensors"),
                "type": clip_inputs.get("type", "qwen_image"),
                "device": clip_inputs.get("device", "default"),
            },
            "class_type": "CLIPLoader",
        },
        "3": {
            "inputs": {"vae_name": vae_name},
            "class_type": "VAELoader",
        },
        "10": {
            "inputs": {"image": ref_image_name},
            "class_type": "LoadImage",
        },
        "11": {
            "inputs": {
                "clip": ["2", 0],
                "vae": ["3", 0],
                "prompt": prompt,
                "negative_prompt": negative_prompt,
                "resolution": max(384, min(1024, (resolution // 32) * 32)),
                "images": {"image_1": ["10", 0]},
            },
            "class_type": "TextEncodeQwenImage21",
        },
        "6": {
            "inputs": {
                "seed": seed,
                "steps": steps,
                "cfg": cfg,
                "sampler_name": "euler",
                "scheduler": "simple",
                "denoise": 1,
                "model": ["1", 0],
                "positive": ["11", 0],
                "negative": ["11", 1],
                "latent_image": ["11", 2],
            },
            "class_type": "KSampler",
        },
        "8": {
            "inputs": {"samples": ["6", 0], "vae": ["3", 0]},
            "class_type": "VAEDecode",
        },
        "9": {
            "inputs": {"filename_prefix": filename_prefix, "images": ["8", 0]},
            "class_type": "SaveImage",
        },
    }


def generate_image(
    prompt: str = "Питер Гриффин",
    negative_prompt: str = "размыто, низкое качество, плохое лицо, артефакты",
    width: int = 512,
    height: int = 512,
    steps: int = 8,
    cfg: float = 1.0,
    seed: int | None = None,
    workflow_path: str | Path = Path("server") / "workflows" / "qwen_api.json",
    output_dir: str | Path = "data/images",
    filename_prefix: str = "result",
    server_address: str | None = None,
    timeout: float = 20.0,
    reference_image_path: str | Path | None = None,
    reference_image_hash: str | None = None,
    check_cache: bool = True,
) -> list[str]:
    """
    Генерирует изображение через ComfyUI API с использованием WebSocket
    и дискового кэширования по хэшу параметров.
    При передаче reference_image_path использует TextEncodeQwenImage21 для сохранения внешности героя.
    """
    http_base, ws_base, extra_headers, is_https = _resolve_comfy_target(server_address)
    client_id = str(uuid.uuid4())
    total_timeout = float(timeout) if timeout is not None and timeout > 0 else 120.0

    ref_path: Path | None = None
    ref_hash: str | None = reference_image_hash
    if reference_image_path:
        candidate = Path(reference_image_path)
        if candidate.exists() and candidate.is_file():
            ref_path = candidate
            if not ref_hash:
                ref_hash = _file_sha256(candidate)

    cache_prompt = f"[ref:{ref_hash[:16]}] {prompt}" if ref_hash else prompt

    # 0. Проверяем кэш изображений (если проверка ещё не выполнена вызывающей стороной)
    if check_cache:
        try:
            from server.utils import image_cache
            cached = image_cache.get_cached_image(
                prompt=cache_prompt,
                negative_prompt=negative_prompt,
                seed=seed,
                width=width,
                height=height,
                steps=steps,
                cfg=cfg,
            )
            if cached:
                print(f"[*] Изображение найдено в кэше: {cached}")
                return [str(cached)]
        except Exception as e:
            print(f"[!] Предупреждение проверки кэша: {e}")

    # 1. Загружаем схему workflow
    workflow_file = Path(workflow_path)
    if not workflow_file.is_absolute():
        project_root = Path(__file__).resolve().parents[2]
        for candidate in (
            project_root / workflow_path,
            project_root / "server" / "workflows" / workflow_path,
        ):
            if candidate.exists():
                workflow_file = candidate
                break

    with open(workflow_file, "r", encoding="utf-8") as f:
        base_workflow = json.load(f)

    effective_seed = seed if seed is not None else random.randint(1, 10**15)

    if ref_path and ref_hash:
        remote_ref_name = _upload_reference_image(
            http_base,
            ref_path,
            ref_hash,
            timeout=total_timeout,
            headers=extra_headers,
            is_https=is_https,
        )
        workflow = _build_qwen21_reference_workflow(
            base_workflow=base_workflow,
            ref_image_name=remote_ref_name,
            prompt=prompt,
            negative_prompt=negative_prompt or "",
            resolution=max(width or 512, height or 512, 512),
            steps=steps or 8,
            cfg=cfg if cfg is not None else 1.0,
            seed=effective_seed,
            filename_prefix=filename_prefix or "Qwen_Image",
        )
    else:
        workflow = base_workflow
        # 2. Настраиваем регулируемые параметры
        if "4" in workflow and "inputs" in workflow["4"]:
            workflow["4"]["inputs"]["text"] = prompt

        if "5" in workflow and "inputs" in workflow["5"] and negative_prompt is not None:
            workflow["5"]["inputs"]["text"] = negative_prompt

        if "7" in workflow and "inputs" in workflow["7"]:
            if width is not None:
                workflow["7"]["inputs"]["width"] = width
            if height is not None:
                workflow["7"]["inputs"]["height"] = height

        if "6" in workflow and "inputs" in workflow["6"]:
            if steps is not None:
                workflow["6"]["inputs"]["steps"] = steps
            if cfg is not None:
                workflow["6"]["inputs"]["cfg"] = cfg
            workflow["6"]["inputs"]["seed"] = effective_seed

    print(f"[*] Отправка задачи в ComfyUI ({http_base})...")
    print(f"    Промпт: \"{prompt}\"")
    print(f"    Размер: {width}x{height}, Шагов: {steps}")

    ssl_ctx = None
    if is_https:
        ssl_ctx = ssl.create_default_context()
        ssl_ctx.check_hostname = False
        ssl_ctx.verify_mode = ssl.CERT_NONE

    # 3. Отправляем задачу в очередь
    p = {"prompt": workflow, "client_id": client_id}
    data = json.dumps(p).encode("utf-8")
    req_headers = {"Content-Type": "application/json", **extra_headers}
    req = urllib.request.Request(
        f"{http_base}/prompt",
        data=data,
        headers=req_headers,
    )

    prompt_res = json.loads(urllib.request.urlopen(req, context=ssl_ctx, timeout=total_timeout).read())
    prompt_id = prompt_res["prompt_id"]
    print(f"[+] Задача отправлена. ID: {prompt_id}. Ждем генерации через WebSocket...")

    # 4. Ждем завершения через WebSocket с общим deadline
    deadline = time.monotonic() + total_timeout
    ws_kwargs = {"sslopt": {"cert_reqs": ssl.CERT_NONE}} if is_https else {}
    ws = websocket.WebSocket(**ws_kwargs)
    ws_connect_kwargs = {"timeout": min(total_timeout, 15.0)}
    if extra_headers:
        ws_connect_kwargs["header"] = [f"{k}: {v}" for k, v in extra_headers.items()]
    ws.connect(f"{ws_base}/ws?clientId={client_id}", **ws_connect_kwargs)

    try:
        while True:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise TimeoutError(f"ComfyUI WebSocket timed out after {total_timeout}s")
            ws.settimeout(min(remaining, 5.0))
            try:
                out = ws.recv()
            except (websocket.WebSocketTimeoutException, socket.timeout, TimeoutError):
                if time.monotonic() >= deadline:
                    raise TimeoutError(f"ComfyUI WebSocket timed out after {total_timeout}s")
                continue

            if isinstance(out, str):
                message = json.loads(out)
                if message.get("type") == "executing":
                    msg_data = message.get("data", {})
                    if msg_data.get("node") is None and msg_data.get("prompt_id") == prompt_id:
                        print("✅ Генерация завершена!")
                        break

            if time.monotonic() >= deadline:
                raise TimeoutError(f"ComfyUI WebSocket timed out after {total_timeout}s")
    finally:
        ws.close()

    # 5. Получаем историю и скачиваем картинку (напрямую в LRU-кэш без мусорных дублей на диске)
    history_resp = requests.get(
        f"{http_base}/history/{prompt_id}",
        headers=extra_headers,
        verify=False,
        timeout=total_timeout,
    )
    history = history_resp.json()
    prompt_history = history.get(prompt_id, {})

    cached_paths = []
    fallback_paths = []

    try:
        from server.utils import image_cache
        cache_enabled = bool(getattr(image_cache.default_cache, "enabled", True))
    except Exception:
        image_cache = None
        cache_enabled = False

    for _, node_output in prompt_history.get("outputs", {}).items():
        if "images" in node_output:
            for image in node_output["images"]:
                fn = image["filename"]
                sub = urllib.parse.quote(image.get("subfolder", ""))
                img_type = urllib.parse.quote(image.get("type", "output"))
                url = f"{http_base}/view?filename={urllib.parse.quote(fn)}&subfolder={sub}&type={img_type}"

                try:
                    view_req = urllib.request.Request(url, headers=extra_headers)
                    img_data = urllib.request.urlopen(view_req, context=ssl_ctx, timeout=total_timeout).read()
                    if cache_enabled and image_cache is not None:
                        cached_path = image_cache.save_to_cache(
                            prompt=cache_prompt,
                            image_data=img_data,
                            negative_prompt=negative_prompt,
                            seed=seed,
                            width=width,
                            height=height,
                            steps=steps,
                            cfg=cfg,
                        )
                        cached_paths.append(str(cached_path))
                    else:
                        out_dir = Path(output_dir)
                        out_dir.mkdir(parents=True, exist_ok=True)
                        save_path = out_dir / f"{filename_prefix}_{fn}"
                        with open(save_path, "wb") as f_out:
                            f_out.write(img_data)
                        fallback_paths.append(str(save_path))
                except Exception as e:
                    print(f"❌ Ошибка скачивания/сохранения {fn}: {e}")

    return cached_paths or fallback_paths
