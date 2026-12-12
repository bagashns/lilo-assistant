"""Timer, pengingat, dan sleep timer.

Daftarnya di timers.json. Satu proses kecil (`timer.py --run`) nunggu di belakang
selama masih ada yang antre. Habis laptop restart, proses itu dinyalain lagi
begitu Lilo dipakai.
"""
import ctypes
import json
import re
import subprocess
import sys
import threading
import time
from datetime import datetime, timedelta
from pathlib import Path

HERE = Path(__file__).parent
TIMERS = HERE / "timers.json"
MUTEX = "LiloTimerWorker"
LATE_LIMIT = 12 * 3600  # yang kelewat lebih lama dari ini dibuang
RING_LIMIT = 600  # pengingat di island yang didiamkan dihapus setelah ini
ISLAND_WAIT = 3  # tunggu island nampilin; kalau nggak, pakai kotak Windows
ACTIONS = ("remind", "pause", "sleep")


def load():
    try:
        return json.loads(TIMERS.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []


def save(items):
    temporary = TIMERS.with_suffix(".json.tmp")
    temporary.write_text(json.dumps(items, ensure_ascii=False, indent=1),
                         encoding="utf-8")
    temporary.replace(TIMERS)


def due_time(minutes=None, at=None, now=None):
    now = now or datetime.now()
    if at:
        found = re.fullmatch(r"(?:(\d{4}-\d{2}-\d{2})[ T])?(\d{1,2})[:.](\d{2})", str(at).strip())
        if not found:
            raise ValueError("Jamnya harus HH:MM atau YYYY-MM-DD HH:MM.")
        date, hour, minute = found.groups()
        day = datetime.strptime(date, "%Y-%m-%d") if date else now
        when = day.replace(hour=int(hour), minute=int(minute), second=0, microsecond=0)
        if when <= now:
            if date:
                raise ValueError("Waktunya sudah lewat.")
            when += timedelta(days=1)
        return when
    value = float(minutes or 0)
    if not 0 < value <= 24 * 60:
        raise ValueError("Berapa menit lagi?")
    return now + timedelta(minutes=value)


def set_timer(label="", minutes=None, at=None, action="remind"):
    if action not in ACTIONS:
        raise ValueError(f"Aksi timer '{action}' nggak dikenal.")
    when = due_time(minutes, at)
    label = " ".join(str(label).split())[:120] or {
        "remind": "Waktunya habis", "pause": "Pause video",
        "sleep": "Laptop tidur"}[action]
    save(load() + [{"id": time.time_ns() // 1_000_000, "label": label,
                    "action": action, "due": when.timestamp(),
                    "total": round(when.timestamp() - time.time())}])
    ensure_worker()
    what = {"remind": f"Pengingat '{label}'", "pause": "Pause otomatis",
            "sleep": "Laptop bakal tidur (sleep)"}[action]
    day = "" if when.date() == datetime.now().date() else f" tanggal {when:%d/%m}"
    return f"{what} jam {when:%H:%M}{day}."


def cancel_timer(label=""):
    items = load()
    needle = str(label).lower().strip()
    kept = [t for t in items if needle and needle not in t["label"].lower()]
    if len(kept) == len(items):
        return "Nggak ada timer yang cocok."
    save(kept)
    return f"{len(items) - len(kept)} timer dibatalin."


def context():
    items = sorted(load(), key=lambda t: t["due"])[:8]
    if not items:
        return ""
    return "Timer yang lagi jalan: " + "; ".join(
        f"{t['label']} jam {datetime.fromtimestamp(t['due']):%d/%m %H:%M} ({t['action']})"
        for t in items)


def ensure_worker():
    """Nyalain proses penunggu kalau ada antrean; yang dobel keluar sendiri."""
    if not load():
        return
    subprocess.Popen([sys.executable, str(HERE / "timer.py"), "--run"],
                     stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                     stderr=subprocess.DEVNULL,
                     creationflags=subprocess.CREATE_NO_WINDOW
                     | subprocess.CREATE_NEW_PROCESS_GROUP)


def take_due(now):
    """Ambil yang sudah waktunya; yang kelamaan lewat dibuang diam-diam.

    Pengingat tetap di daftar (ditandai berbunyi) biar island bisa nampilin.
    """
    due, kept = [], []
    for timer in load():
        if timer.get("ringing"):
            if now - timer["due"] <= RING_LIMIT:
                kept.append(timer)
        elif timer["due"] > now:
            kept.append(timer)
        elif now - timer["due"] <= LATE_LIMIT:
            due.append(timer)
            if timer["action"] == "remind":
                kept.append({**timer, "ringing": True, "due": now})
    if kept != load():
        save(kept)
    return due


def box(text, title, flags, timeout_ms=0):
    user32 = ctypes.windll.user32
    if timeout_ms:
        return user32.MessageBoxTimeoutW(None, text, title, flags, 0, timeout_ms)
    return user32.MessageBoxW(None, text, title, flags)


def fire(timer):
    if timer["action"] == "pause":
        ctypes.windll.user32.keybd_event(0xB3, 0, 0, 0)  # tombol play/pause
        ctypes.windll.user32.keybd_event(0xB3, 0, 2, 0)
    elif timer["action"] == "sleep":
        # 30 detik buat batalin. 0x1 OK/Cancel, 0x30 peringatan, 0x50000 di depan.
        if box("Laptop tidur dalam 30 detik. Cancel buat batal.", "Lilo",
               0x50031, 30_000) != 2:
            ctypes.windll.powrprof.SetSuspendState(False, False, False)
    else:
        ctypes.windll.user32.MessageBeep(0x40)
        if not shown_on_island(timer):
            save([t for t in load() if t.get("id") != timer.get("id")])
            box(timer["label"], "Lilo: pengingat", 0x50040)


def shown_on_island(timer):
    """Aplikasi Lilo nandain "shown" begitu pengingatnya tampil di island."""
    for _ in range(ISLAND_WAIT * 2):
        time.sleep(0.5)
        current = next((t for t in load() if t.get("id") == timer.get("id")), None)
        # Hilang atau ditunda berarti sudah dipencet di island.
        if current is None or current.get("shown") or not current.get("ringing"):
            return True
    return False


def work():
    ctypes.windll.kernel32.CreateMutexW(None, False, MUTEX)
    if ctypes.windll.kernel32.GetLastError() == 183:  # sudah ada yang nunggu
        return
    showing = []
    while load():
        for timer in take_due(time.time()):
            # Di thread sendiri, biar kotak yang belum ditutup nggak nahan yang lain.
            thread = threading.Thread(target=fire, args=(timer,))
            thread.start()
            showing.append(thread)
        time.sleep(1)
    for thread in showing:
        thread.join()


if __name__ == "__main__":
    if sys.argv[1:] == ["--run"]:
        work()
