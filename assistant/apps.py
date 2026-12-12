"""Cari dan buka aplikasi apa pun yang ada di Start Menu.

Yang bisa dibuka cuma isi Start Menu, jadi teks suara nggak pernah dijalanin
sebagai perintah.
"""

import difflib
import json
import re
import subprocess
import time
from pathlib import Path

CACHE = Path(__file__).parent / "apps_cache.json"
CACHE_AGE_S = 24 * 3600

# Sebutan sehari-hari -> nama di Start Menu.
ALIASES = {
    "chrome": "google chrome",
    "edge": "microsoft edge",
    "kalkulator": "calculator",
    "pengaturan": "settings",
    "setting": "settings",
    "vs code": "visual studio code",
    "vscode": "visual studio code",
    "ppt": "powerpoint",
    "explorer": "file explorer",
    "file manager": "file explorer",
    "kamera": "camera",
    "foto": "photos",
    "jam": "clock",
    "wa": "whatsapp",
    "valo": "valorant",
    "cmd": "command prompt",
    # "Claude" hampir selalu kedengeran "cloud".
    "cloud": "claude",
    "cloud desktop": "claude",
    "cloud app": "claude",
    "claude desktop": "claude",
    "claude app": "claude",
}

# Entri Start Menu yang bukan aplikasi, atau yang bahaya kalau salah denger.
SKIP = re.compile(r"uninstall|documentation|read ?me|website|faqs|release notes|manuals",
                  re.IGNORECASE)


def squash(text):
    return re.sub(r"[^a-z0-9]", "", text.lower())


def scan():
    output = subprocess.run(
        ["powershell", "-NoProfile", "-Command",
         "[Console]::OutputEncoding=[Text.Encoding]::UTF8; "
         "Get-StartApps | ConvertTo-Json -Compress"],
        capture_output=True, text=True, encoding="utf-8", timeout=20,
        creationflags=subprocess.CREATE_NO_WINDOW, check=True).stdout
    found = json.loads(output)
    found = found if isinstance(found, list) else [found]
    apps = {a["Name"]: a["AppID"] for a in found if not SKIP.search(a["Name"])}
    CACHE.write_text(json.dumps(apps), encoding="utf-8")
    return apps


def installed(refresh=False):
    try:
        if not refresh and time.time() - CACHE.stat().st_mtime < CACHE_AGE_S:
            return json.loads(CACHE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        pass
    return scan()


def match(query, apps):
    """Balikin nama aplikasi yang paling cocok, atau None."""
    query = query.lower().replace("_", " ").strip()
    query = ALIASES.get(query, query)
    wanted = squash(query)
    if not wanted:
        return None
    names = {squash(name): name for name in apps}
    if wanted in names:
        return names[wanted]
    # Semua kata yang disebut ada di namanya ("riot" -> "Riot Client").
    words = set(query.split())
    partial = [n for n in apps if words <= set(re.findall(r"[a-z0-9]+", n.lower()))]
    if partial:
        return min(partial, key=len)
    close = difflib.get_close_matches(wanted, names, n=1, cutoff=0.75)
    return names[close[0]] if close else None


def open_app(query):
    apps = installed()
    name = match(query, apps)
    if not name:
        apps = installed(refresh=True)  # mungkin baru diinstall
        name = match(query, apps)
    if not name:
        return None
    subprocess.Popen(["explorer.exe", "shell:AppsFolder\\" + apps[name]])
    return name
