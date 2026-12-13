import sys
import os
import pytest
import requests

# Add project root to sys.path
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), '..')))

from server.utils.image import generate_image, _resolve_comfy_target


def _ensure_comfyui_reachable(probe_timeout: float = 3.0) -> None:
    """Fast reachability probe so offline runs skip in ~3s instead of waiting for full inference timeout."""
    http_base, _, extra_headers, is_https = _resolve_comfy_target()
    try:
        resp = requests.get(
            f"{http_base}/system_stats",
            headers=extra_headers,
            verify=False if is_https else True,
            timeout=probe_timeout,
        )
        resp.raise_for_status()
    except Exception as e:
        pytest.skip(f"Live ComfyUI service is offline or unreachable ({e}). Skipping live inference test.")


def test_image_generation():
    print("Testing image generation via ComfyUI...")
    _ensure_comfyui_reachable(probe_timeout=3.0)

    try:
        gen_timeout = max(60.0, float(os.getenv("COMFYUI_TIMEOUT", "180.0")))
    except ValueError:
        gen_timeout = 180.0

    paths = generate_image(
        prompt="D&D fantasy hero warrior, portrait, concept art",
        negative_prompt="blurry, low quality, bad anatomy, artifacts",
        width=512,
        height=512,
        steps=8,
        output_dir="data/images",
        filename_prefix="test_hero",
        timeout=gen_timeout,
    )
    assert len(paths) > 0, "No image was generated"
    assert os.path.exists(paths[0]), f"Generated file {paths[0]} does not exist"
    assert os.path.getsize(paths[0]) > 0, f"Generated file {paths[0]} is empty"
    print(f"OK! Generated file: {paths[0]}")


if __name__ == "__main__":
    test_image_generation()
