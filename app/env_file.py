"""Small .env writer shared by the web server and the desktop app."""
from pathlib import Path
from typing import Dict, Optional


def _key_of(line: str) -> Optional[str]:
    """The KEY of a "KEY=value" or "export KEY=value" line, or None for comments and other lines."""
    stripped = line.lstrip()
    if stripped.startswith("#") or "=" not in stripped:
        return None
    key = stripped.split("=", 1)[0].strip()
    if key.startswith("export "):
        key = key[len("export "):].strip()
    return key


def update_env_file(env_path: Path, updates: Dict[str, str]) -> None:
    """Set KEY=VALUE pairs in a .env file, keeping every other line intact.

    Every line that sets a key is rewritten, not just the first: python-dotenv lets the last
    one win, so a hand-edited .env with GEMINI_API_KEY twice used to keep the old key after
    "Save". Line breaks in a value (a pasted key with a trailing newline) are dropped, so a
    value can't spill into a line of its own.
    """
    clean = {k: str(v).replace("\r", "").replace("\n", "") for k, v in updates.items()}
    lines = env_path.read_text(encoding="utf-8").splitlines() if env_path.exists() else []
    out = []
    written = set()
    for line in lines:
        key = _key_of(line)
        if key in clean:
            if key not in written:
                out.append(f"{key}={clean[key]}")
                written.add(key)
        else:
            out.append(line)
    out.extend(f"{k}={v}" for k, v in clean.items() if k not in written)
    env_path.write_text("\n".join(out) + "\n", encoding="utf-8")
