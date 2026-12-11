import os
import sys
import json
import ssl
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

# Адрес сервера берется из переменной окружения COMFYUI_SERVER_ADDRESS
SERVER_ADDRESS = os.getenv("COMFYUI_SERVER_ADDRESS", "mrskele.tail5c1221.ts.net")

# Автоматический DNS-резолвер для хоста Tailscale, если в Windows не включен MagicDNS
orig_getaddrinfo = socket.getaddrinfo


def custom_getaddrinfo(host, port, *args, **kwargs):
    if host == "mrskele.tail5c1221.ts.net":
        host = "100.126.92.69"
    return orig_getaddrinfo(host, port, *args, **kwargs)


socket.getaddrinfo = custom_getaddrinfo


def _file_sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def _upload_reference_image(server: str, ref_path: Path, ref_hash: str, timeout: float) -> str:
    """Uploads a local reference portrait to ComfyUI /upload/image with deterministic filename."""
    ext = ref_path.suffix.lower() or ".png"
    remote_name = f"hero_ref_{ref_hash[:16]}{ext}"
    mime = "image/webp" if ext == ".webp" else "image/jpeg" if ext in (".jpg", ".jpeg") else "image/png"
    with open(ref_path, "rb") as f:
        resp = requests.post(
            f"https://{server}/upload/image",
            files={"image": (remote_name, f, mime)},
            data={"overwrite": "true"},
            verify=False,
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
    workflow_path: str | Path = "qwen_api.json",
    output_dir: str | Path = "data/images",
    filename_prefix: str = "result",
    server_address: str | None = None,
    timeout: float = 20.0,
    reference_image_path: str | Path | None = None,
) -> list[str]:
    """
    Генерирует изображение через ComfyUI API с использованием WebSocket
    и дискового кэширования по хэшу параметров.
    При передаче reference_image_path использует TextEncodeQwenImage21 для сохранения внешности героя.
    """
    server = server_address or os.getenv("COMFYUI_SERVER_ADDRESS", SERVER_ADDRESS)
    client_id = str(uuid.uuid4())

    ref_path: Path | None = None
    ref_hash: str | None = None
    if reference_image_path:
        candidate = Path(reference_image_path)
        if candidate.exists() and candidate.is_file():
            ref_path = candidate
            ref_hash = _file_sha256(candidate)

    cache_prompt = f"[ref:{ref_hash[:16]}] {prompt}" if ref_hash else prompt

    # 0. Проверяем кэш изображений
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
        script_dir_file = Path(__file__).parent / workflow_path
        if script_dir_file.exists():
            workflow_file = script_dir_file

    with open(workflow_file, "r", encoding="utf-8") as f:
        base_workflow = json.load(f)

    effective_seed = seed if seed is not None else random.randint(1, 10**15)

    if ref_path and ref_hash:
        remote_ref_name = _upload_reference_image(server, ref_path, ref_hash, timeout=timeout)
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

    print(f"[*] Отправка задачи в ComfyUI ({server})...")
    print(f"    Промпт: \"{prompt}\"")
    print(f"    Размер: {width}x{height}, Шагов: {steps}")

    ssl_ctx = ssl.create_default_context()
    ssl_ctx.check_hostname = False
    ssl_ctx.verify_mode = ssl.CERT_NONE

    # 3. Отправляем задачу в очередь
    p = {"prompt": workflow, "client_id": client_id}
    data = json.dumps(p).encode("utf-8")
    req = urllib.request.Request(
        f"https://{server}/prompt",
        data=data,
        headers={"Content-Type": "application/json"},
    )

    prompt_res = json.loads(urllib.request.urlopen(req, context=ssl_ctx, timeout=timeout).read())
    prompt_id = prompt_res["prompt_id"]
    print(f"[+] Задача отправлена. ID: {prompt_id}. Ждем генерации через WebSocket...")

    # 4. Ждем завершения через WebSocket
    ws = websocket.WebSocket(sslopt={"cert_reqs": ssl.CERT_NONE})
    ws.connect(f"wss://{server}/ws?clientId={client_id}", timeout=max(timeout, 120.0))

    try:
        while True:
            out = ws.recv()
            if isinstance(out, str):
                message = json.loads(out)
                if message.get("type") == "executing":
                    data = message.get("data", {})
                    if data.get("node") is None and data.get("prompt_id") == prompt_id:
                        print("✅ Генерация завершена!")
                        break
    finally:
        ws.close()

    # 5. Получаем историю и скачиваем картинку
    history_resp = requests.get(f"https://{server}/history/{prompt_id}", verify=False, timeout=timeout)
    history = history_resp.json()
    prompt_history = history.get(prompt_id, {})

    saved_files = []
    out_dir = Path(output_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    for _, node_output in prompt_history.get("outputs", {}).items():
        if "images" in node_output:
            for image in node_output["images"]:
                fn = image["filename"]
                sub = urllib.parse.quote(image.get("subfolder", ""))
                img_type = urllib.parse.quote(image.get("type", "output"))
                url = f"https://{server}/view?filename={urllib.parse.quote(fn)}&subfolder={sub}&type={img_type}"

                dest_filename = f"{filename_prefix}_{fn}"
                save_path = out_dir / dest_filename

                try:
                    view_req = urllib.request.Request(url)
                    img_data = urllib.request.urlopen(view_req, context=ssl_ctx, timeout=timeout).read()
                    with open(save_path, "wb") as f_out:
                        f_out.write(img_data)
                    print(f"✅ Картинка сохранена: {save_path} ({len(img_data)} байт)")
                    saved_files.append(str(save_path))
                except Exception as e:
                    print(f"❌ Ошибка скачивания {fn}: {e}")

    # Сохраняем сгенерированные файлы в кэш и возвращаем пути в кэше
    cached_paths = []
    try:
        from server.utils import image_cache
        for sf in saved_files:
            cached_path = image_cache.save_to_cache(
                prompt=cache_prompt,
                image_data=sf,
                negative_prompt=negative_prompt,
                seed=seed,
                width=width,
                height=height,
                steps=steps,
                cfg=cfg,
            )
            cached_paths.append(str(cached_path))
    except Exception as e:
        print(f"[!] Предупреждение сохранения в кэш: {e}")

    return cached_paths or saved_files
