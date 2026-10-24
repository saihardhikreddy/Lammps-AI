"""Small .env writer shared by the web server and the desktop app."""
from pathlib import Path
from typing import Dict


def update_env_file(env_path: Path, updates: Dict[str, str]) -> None:
    """Set KEY=VALUE pairs in a .env file, keeping every other line intact."""
    lines = env_path.read_text(encoding="utf-8").splitlines() if env_path.exists() else []
    remaining = dict(updates)
    out = []
    for line in lines:
        key = line.split("=", 1)[0].strip() if "=" in line and not line.lstrip().startswith("#") else None
        if key in remaining:
            out.append(f"{key}={remaining.pop(key)}")
        else:
            out.append(line)
    out.extend(f"{k}={v}" for k, v in remaining.items())
    env_path.write_text("\n".join(out) + "\n", encoding="utf-8")
