"""Tutup jendela dan buka file.

Menutup cuma "minta tutup" (sama kayak klik X), jadi aplikasi tetap bisa nanya
simpan dulu. Membuka cuma dokumen dan media dari folder yang didaftarkan; program
dan skrip nggak pernah dijalankan.
"""
import ctypes
import os
import re
from ctypes import wintypes
from pathlib import Path

DOCUMENTS = {".pdf", ".doc", ".docx", ".ppt", ".pptx", ".xls", ".xlsx", ".csv",
             ".txt", ".md", ".ipynb", ".png", ".jpg", ".jpeg", ".gif", ".mp3",
             ".mp4", ".mkv", ".wav"}
KINDS = {"pdf": {".pdf"}, "ppt": {".ppt", ".pptx"}, "powerpoint": {".ppt", ".pptx"},
         "word": {".doc", ".docx"}, "excel": {".xls", ".xlsx", ".csv"}}
NOISE = {"file", "berkas", "dokumen", "yang", "tentang", "buka"}
SKIP = {"node_modules", "__pycache__", "venv", "target", "dist", "build"}
MAX_FILES = 30_000
# Nggak boleh ditutup lewat suara.
PROTECTED = {"explorer", "handy", "textinputhost", "applicationframehost"}


def windows():
    """Jendela yang kelihatan: (handle, nama proses, judul)."""
    user32, kernel32 = ctypes.windll.user32, ctypes.windll.kernel32
    found = []

    @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    def each(handle, _):
        title = ctypes.create_unicode_buffer(512)
        user32.GetWindowTextW(handle, title, 512)
        if not user32.IsWindowVisible(handle) or not title.value:
            return True
        pid = wintypes.DWORD()
        user32.GetWindowThreadProcessId(handle, ctypes.byref(pid))
        process = kernel32.OpenProcess(0x1000, False, pid)
        path = ctypes.create_unicode_buffer(1024)
        size = wintypes.DWORD(1024)
        if process:
            kernel32.QueryFullProcessImageNameW(process, 0, path, ctypes.byref(size))
            kernel32.CloseHandle(process)
        found.append((handle, Path(path.value).stem.lower(), title.value))
        return True

    user32.EnumWindows(each, 0)
    return found


def matching(name, open_windows):
    wanted = re.sub(r"\W", "", name.lower())
    if len(wanted) < 3:
        return []
    result = []
    for handle, process, title in open_windows:
        app = re.sub(r"\W", "", title.split(" - ")[-1].lower())
        if process not in PROTECTED and (wanted in re.sub(r"\W", "", process)
                                         or wanted == app):
            result.append((handle, process, title))
    return result


def close_window(name):
    found = matching(name, windows())
    if not found:
        return f"Nggak ada jendela '{name}' yang kebuka."
    for handle, _, _ in found:
        ctypes.windll.user32.PostMessageW(handle, 0x0010, 0, 0)  # WM_CLOSE
    return f"{name} ditutup."


def words(text):
    # "bab3" dan "bab 3" dianggap sama.
    return re.findall(r"[a-z]+|\d+", text.lower())


def find_files(name, folders):
    wanted = [w for w in words(name) if w not in NOISE]
    extensions = DOCUMENTS
    for word in list(wanted):
        if word in KINDS:
            extensions = KINDS[word]
            wanted.remove(word)
    if not wanted:
        return []
    found, seen = [], 0
    for root in folders:
        for folder, children, files in os.walk(root):
            children[:] = [c for c in children
                           if not c.startswith(".") and c.lower() not in SKIP]
            seen += len(files)
            for file in files:
                path = Path(folder) / file
                if path.suffix.lower() not in extensions:
                    continue
                # Nama folder ikut dicocokin: "bab 3" di folder "machine learning".
                have = words(path.stem)
                around = words(str(path.parent.relative_to(Path(root).parent)))
                # Angka (bab, minggu) harus ada di nama filenya, bukan di nama folder.
                if all(w in have or (w in around and not w.isdigit()) for w in wanted):
                    score = sum(w in have for w in wanted)
                    found.append((score, path.stat().st_mtime, path))
            if seen > MAX_FILES:
                break
    found.sort(key=lambda item: item[:2], reverse=True)
    return list(dict.fromkeys(path for _, _, path in found))


def open_file(name, folders):
    found = find_files(name, folders)
    if not found:
        return f"File '{name}' nggak ketemu di folder yang terdaftar."
    os.startfile(found[0])
    message = f"Membuka {found[0].name}."
    if len(found) > 1:
        message += " Ada juga: " + ", ".join(p.name for p in found[1:4]) + "."
    return message
