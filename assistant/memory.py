"""Ingatan Lilo: catatan, jadwal (termasuk kalender), dan lanjutan seri YouTube.

Semuanya disimpan di memory.json di folder ini. Yang relevan ikut dikirim ke
model tiap permintaan, jadi jangan simpan kata sandi atau hal rahasia.
"""
import json
import logging
import os
import re
import time
import urllib.parse
import urllib.request
import webbrowser
import xml.etree.ElementTree as ElementTree
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).parent
MEMORY = HERE / "memory.json"
CALENDAR_CACHE = HERE / "calendar_cache.json"
CACHE_SECONDS = 15 * 60
PAST_DAYS, NEXT_DAYS = 14, 30
DAYS = ["Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu", "Minggu"]


def now():
    return datetime.now()


def load():
    data = {"facts": [], "events": [], "done": [], "series": {}}
    try:
        data.update(json.loads(MEMORY.read_text(encoding="utf-8-sig")))
    except FileNotFoundError:
        pass
    # File yang rusak sengaja bikin gagal, biar nggak ketimpa ingatan kosong.
    return data


def save(data):
    temporary = MEMORY.with_suffix(".json.tmp")
    temporary.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n",
                         encoding="utf-8")
    temporary.replace(MEMORY)


def env(name):
    path = HERE / ".env"
    if path.is_file():
        for line in path.read_text(encoding="utf-8-sig").splitlines():
            key, _, value = line.partition("=")
            if key.strip() == name and value.strip():
                return value.strip().strip("\"'")
    return os.environ.get(name)


def fetch(url, timeout=8):
    request = urllib.request.Request(url, headers={
        "User-Agent": "Mozilla/5.0 (compatible; handy-assistant/1.0)",
        "Accept-Language": "id,en;q=0.8",
        # Lewati halaman persetujuan cookie YouTube.
        "Cookie": "SOCS=CAI",
    })
    with urllib.request.urlopen(request, timeout=timeout) as response:
        return response.read().decode("utf-8", errors="replace")


# --- catatan dan jadwal -----------------------------------------------------

def remember(fact):
    data = load()
    fact = " ".join(fact.split())[:200]
    if fact and fact not in data["facts"]:
        data["facts"] = (data["facts"] + [fact])[-100:]
        save(data)
    return f"Diingat: {fact}"


def add_event(title, day):
    day = date.fromisoformat(day).isoformat()  # tanggal ngawur ditolak di sini
    title = " ".join(title.split())[:120]
    data = load()
    event = {"title": title, "date": day}
    if event not in data["events"]:
        data["events"].append(event)
        save(data)
    return f"Dicatat: {title} ({label(date.fromisoformat(day))})."


def words(text):
    return set(re.findall(r"\w+", text.lower()))


def best(query, events):
    """Kegiatan yang paling cocok dengan omongan; yang paling dekat hari ini."""
    wanted = words(query)
    scored = []
    for event in events:
        same = len(wanted & words(event["title"]))
        if same:
            distance = abs((date.fromisoformat(event["date"]) - now().date()).days)
            scored.append((-same, distance, event["date"], event))
    return min(scored, key=lambda item: item[:3])[3] if scored else None


def finish_event(title):
    data = load()
    open_ones = [e for e in all_events(data) if not is_done(data, e)]
    event = best(title, open_ones)
    if not event:
        return f"Nggak nemu kegiatan '{title}' yang belum selesai."
    data["done"] = (data["done"] + [key(event)])[-300:]
    save(data)
    today = now().date().isoformat()
    later = sorted((e for e in all_events(data)
                    if e["date"] >= today and not is_done(data, e)),
                   key=lambda e: e["date"])
    after = (f" Berikutnya: {later[0]['title']} "
             f"({label(date.fromisoformat(later[0]['date']))})." if later else "")
    return f"{event['title']} ditandai selesai.{after}"


def forget(text):
    """Hapus catatan dan kegiatan yang memuat semua kata yang disebut."""
    wanted = words(text)
    if not wanted:
        return "Mau lupain apa?"
    data = load()
    facts = [f for f in data["facts"] if not wanted <= words(f)]
    events = [e for e in data["events"] if not wanted <= words(e["title"])]
    series = {name: s for name, s in data["series"].items()
              if not wanted <= words(name)}
    gone = (len(data["facts"]) - len(facts) + len(data["events"]) - len(events)
            + len(data["series"]) - len(series))
    if not gone:
        return f"Nggak ada ingatan soal '{text}'."
    data.update(facts=facts, events=events, series=series)
    save(data)
    return f"{gone} ingatan soal '{text}' dihapus."


def key(event):
    return f"{event['date']}|{event['title']}"


def is_done(data, event):
    return key(event) in data["done"]


def label(day):
    difference = (day - now().date()).days
    near = {-1: "kemarin", 0: "hari ini", 1: "besok", 2: "lusa"}.get(difference)
    name = f"{DAYS[day.weekday()]} {day.isoformat()}"
    return f"{near}, {name}" if near else name


# --- kalender (alamat iCal) -------------------------------------------------

def unfold(text):
    return re.sub(r"\r?\n[ \t]", "", text).splitlines()


def moment(params, value):
    """(tanggal, "HH:MM" atau "") dari DTSTART. Jam UTC dijadiin jam laptop."""
    if "T" not in value:
        return datetime.strptime(value[:8], "%Y%m%d").date(), ""
    stamp = datetime.strptime(value[:15], "%Y%m%dT%H%M%S")
    if value.endswith("Z"):
        stamp = stamp.replace(tzinfo=timezone.utc).astimezone()
    return stamp.date(), stamp.strftime("%H:%M")


def repeats(start, rule, first, last):
    """Tanggal-tanggal kejadian di antara first..last (harian dan mingguan)."""
    if not rule:
        return [start] if first <= start <= last else []
    parts = dict(p.split("=", 1) for p in rule.split(";") if "=" in p)
    frequency = parts.get("FREQ")
    if frequency not in ("DAILY", "WEEKLY"):
        return [start] if first <= start <= last else []
    interval = int(parts.get("INTERVAL", 1))
    until = (datetime.strptime(parts["UNTIL"][:8], "%Y%m%d").date()
             if "UNTIL" in parts else last)
    count = int(parts.get("COUNT", 0))
    codes = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"]
    weekdays = [codes.index(c[-2:]) for c in parts.get("BYDAY", "").split(",")
                if c[-2:] in codes] or [start.weekday()]
    found, seen, day = [], 0, start
    while day <= min(until, last):
        if frequency == "DAILY":
            hit = (day - start).days % interval == 0
        else:
            week = (day - timedelta(day.weekday())
                    - (start - timedelta(start.weekday()))).days // 7
            hit = day.weekday() in weekdays and week % interval == 0
        if hit:
            seen += 1
            if count and seen > count:
                break
            if day >= first:
                found.append(day)
        day += timedelta(1)
    return found


def parse_calendar(text, first, last):
    events, current = [], None
    for line in unfold(text):
        if line == "BEGIN:VEVENT":
            current = {}
        elif line == "END:VEVENT" and current is not None:
            if "DTSTART" in current and current.get("STATUS", ("", ""))[1] != "CANCELLED":
                try:
                    start, clock = moment(*current["DTSTART"])
                    title = current.get("SUMMARY", ("", ""))[1]
                    title = " ".join(title.replace("\\,", ",").replace("\\n", " ")
                                     .replace("\\;", ";").split())[:120]
                    skipped = {moment("", v)[0]
                               for v in current.get("EXDATE", ("", ""))[1].split(",") if v}
                    rule = current.get("RRULE", ("", ""))[1]
                    for day in repeats(start, rule, first, last):
                        if title and day not in skipped:
                            events.append({"title": title, "date": day.isoformat(),
                                           "time": clock})
                except ValueError as error:
                    logging.info("acara kalender dilewati: %s", error)
            current = None
        elif current is not None and ":" in line:
            head, value = line.split(":", 1)
            name, _, params = head.partition(";")
            current[name] = (params, value)
    return events


def calendar_events():
    url = env("CALENDAR_URL")
    if not url:
        return []
    try:
        cached = json.loads(CALENDAR_CACHE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        cached = {}
    if time.time() - cached.get("at", 0) < CACHE_SECONDS:
        return cached["events"]
    today = now().date()
    try:
        text = fetch(url.replace("webcal://", "https://", 1))
        events = parse_calendar(text, today - timedelta(PAST_DAYS),
                                today + timedelta(NEXT_DAYS))
    except (OSError, ValueError) as error:
        # Alamatnya rahasia, jadi jangan ikut dicatat.
        logging.error("kalender nggak kebaca: %s", type(error).__name__)
        return cached.get("events", [])
    CALENDAR_CACHE.write_text(json.dumps({"at": time.time(), "events": events}),
                              encoding="utf-8")
    return events


def all_events(data):
    seen, result = set(), []
    for event in data["events"] + calendar_events():
        if key(event) not in seen:
            seen.add(key(event))
            result.append(event)
    return result


def context():
    """Waktu sekarang plus ingatan yang masih relevan, buat model."""
    today = now()
    lines = [f"Sekarang {DAYS[today.weekday()]}, {today:%Y-%m-%d %H:%M}."]
    try:
        data = load()
        events = all_events(data)
    except (OSError, ValueError) as error:
        logging.error("memory: %s", error)
        return lines[0]
    first = (today.date() - timedelta(PAST_DAYS)).isoformat()
    last = (today.date() + timedelta(NEXT_DAYS)).isoformat()
    shown = sorted((e for e in events if first <= e["date"] <= last),
                   key=lambda e: (e["date"], e.get("time", "")))[:60]
    if shown:
        lines.append("Jadwal pengguna:")
        for event in shown:
            status = ("SELESAI" if is_done(data, event)
                      else "sudah lewat, belum ditandai selesai"
                      if event["date"] < today.date().isoformat() else "belum")
            clock = f" {event['time']}" if event.get("time") else ""
            lines.append(f"- {label(date.fromisoformat(event['date']))}{clock}: "
                         f"{event['title']} [{status}]")
    if data["facts"]:
        lines.append("Catatan tentang pengguna:")
        lines += [f"- {fact}" for fact in data["facts"][-40:]]
    for name, series in data["series"].items():
        lines.append(f"Seri yang diikuti: {name}; terakhir dibuka: {series['title']}")
    return "\n".join(lines)


# --- lanjutan seri YouTube --------------------------------------------------

def find_channels(channel):
    """Kandidat ID channel: handle yang sama persis, lalu hasil pencarian."""
    found = []
    handle = re.sub(r"[^\w.-]", "", channel.lstrip("@"))
    try:
        page = fetch("https://www.youtube.com/@" + urllib.parse.quote(handle))
        found += re.findall(r'"externalId":"(UC[\w-]{22})"', page)[:1]
    except OSError:
        pass
    # Nama yang mirip banyak, jadi ambil beberapa hasil pencarian channel juga.
    try:
        page = fetch("https://www.youtube.com/results?sp=EgIQAg%253D%253D&search_query="
                     + urllib.parse.quote_plus(channel))
        found += re.findall(r'"channelRenderer":\{"channelId":"(UC[\w-]{22})"', page)
    except OSError:
        if not found:
            raise
    return list(dict.fromkeys(found))[:6]


def videos(channel_id):
    """Video terbaru channel (feed publik, sekitar 15), dari yang paling lama."""
    feed = ElementTree.fromstring(fetch(
        "https://www.youtube.com/feeds/videos.xml?channel_id=" + channel_id))
    space = {"a": "http://www.w3.org/2005/Atom",
             "yt": "http://www.youtube.com/xml/schemas/2015"}
    found = [{"title": entry.findtext("a:title", "", space),
              "published": entry.findtext("a:published", "", space),
              "id": entry.findtext("yt:videoId", "", space)}
             for entry in feed.findall("a:entry", space)]
    return sorted(found, key=lambda video: video["published"])


def matches(title, keyword):
    def plain(text):
        return words(re.sub(r"\bgta\s*vi\b", "gta 6",
                            re.sub(r"\bgta6\b", "gta 6", text.lower())))
    return plain(keyword) <= plain(title)


def series_name(channel, keyword):
    return f"{keyword.lower().strip()} dari {channel.lower().strip()}"


def show(video):
    webbrowser.open("https://www.youtube.com/watch?v=" + video["id"])


def number(title):
    found = re.search(r"#\s*(\d+)", title)
    return int(found.group(1)) if found else None


def search(query):
    """Hasil pencarian YouTube: judul, id video, dan id channel pemiliknya."""
    page = fetch("https://www.youtube.com/results?search_query="
                 + urllib.parse.quote_plus(query))
    found = re.search(r"var ytInitialData = (\{.*?\});</script>", page, re.DOTALL)
    if not found:
        return []
    results, pending = [], [json.loads(found.group(1))]
    while pending:
        node = pending.pop(0)
        if isinstance(node, list):
            pending = node + pending
        elif isinstance(node, dict):
            video = node.get("videoRenderer")
            if video:
                try:
                    owner = video["ownerText"]["runs"][0]["navigationEndpoint"]
                    results.append({
                        "id": video["videoId"],
                        "title": "".join(r["text"] for r in video["title"]["runs"]),
                        "channel_id": owner["browseEndpoint"]["browseId"]})
                except (KeyError, IndexError):
                    pass
            else:
                pending = list(node.values()) + pending
    return results


def from_search(channel, channel_id, keyword, extra, wanted):
    """Video channel itu yang lolos `wanted`, dicari di luar feed terbaru."""
    for video in search(f"{channel} {keyword} {extra}"):
        if (video["channel_id"] == channel_id and matches(video["title"], keyword)
                and wanted(video["title"])):
            return video
    return None


def next_episode(channel, keyword, episode=""):
    data = load()
    name = series_name(channel, keyword)
    series = data["series"].get(name)
    candidates = [series["channel_id"]] if series else find_channels(channel)
    if not candidates:
        return f"Channel '{channel}' nggak ketemu."
    # Channel pertama yang memang punya video seri itu.
    channel_id, recent = candidates[0], []
    for candidate in candidates:
        recent = [v for v in videos(candidate) if matches(v["title"], keyword)]
        if recent:
            channel_id = candidate
            break

    def numbered(n):
        for video in recent:
            if number(video["title"]) == n:
                return video
        return from_search(channel, channel_id, keyword, f"#{n}",
                           lambda title: number(title) == n)

    def final():
        def ending(title):
            return "final" in words(title)
        for video in recent:
            if ending(video["title"]):
                return video
        return from_search(channel, channel_id, keyword, "final", ending)

    asked = re.sub(r"\D", "", str(episode))
    last = number(series["title"]) if series else None
    note = ""
    if asked:
        video = numbered(int(asked))
        if not video:
            return f"Episode {asked} dari '{keyword}' nggak ketemu di {channel}."
    elif series and last is not None:
        video = numbered(last + 1) or final()
        if not video or video["id"] == series["id"]:
            return f"Belum ada episode baru setelah '{series['title']}'."
    elif series:
        # Seri tanpa nomor (atau sudah di episode final): ikut tanggal unggah.
        newer = [v for v in recent
                 if series.get("published") and v["published"] > series["published"]]
        if not newer:
            return f"Belum ada episode baru setelah '{series['title']}'."
        video = newer[0]
    else:
        video = numbered(1)
        if not video:
            if not recent:
                return f"Belum nemu video '{keyword}' dari {channel}."
            video = recent[0]
            note = " (paling awal yang ketemu; bisa minta 'mulai dari episode ...')"
    data["series"][name] = dict(video, channel_id=channel_id)
    save(data)
    show(video)
    return f"Membuka: {video['title']}{note}"


def replay_episode(channel, keyword):
    series = load()["series"].get(series_name(channel, keyword))
    if not series:
        return "Belum ada episode yang pernah dibuka buat seri itu."
    show(series)
    return f"Membuka lagi: {series['title']}"


def tool(name, description, optional=(), **params):
    return {"type": "function", "function": {
        "name": name,
        "description": description,
        "parameters": {
            "type": "object",
            "properties": {p: {"type": "string", "description": d}
                           for p, d in params.items()},
            "required": [p for p in params if p not in optional],
        },
    }}


ACTIONS = {f.__name__: f for f in (
    remember, add_event, finish_event, forget, next_episode, replay_episode)}

TOOLS = [
    tool("remember", "Simpan satu fakta atau preferensi yang pengguna minta "
         "diingat.", fact="Kalimat singkat"),
    tool("add_event", "Catat jadwal, ujian, tugas, atau rencana pengguna di "
         "tanggal tertentu. Satu panggilan per kegiatan.",
         title="Nama kegiatan", day="Tanggal YYYY-MM-DD"),
    tool("finish_event", "Tandai kegiatan sudah selesai, waktu pengguna bilang "
         "sudah kelar.", title="Nama kegiatannya"),
    tool("forget", "Hapus ingatan kalau pengguna minta dilupakan.",
         text="Kata kuncinya"),
    tool("next_episode", "Buka episode berikutnya dari seri video di sebuah "
         "channel YouTube; Lilo ingat sampai mana.",
         optional=("episode",),
         channel="Nama channel", keyword="Judul seri, misalnya GTA 6",
         episode="Nomor episode, HANYA kalau pengguna menyebutnya"),
    tool("replay_episode", "Buka lagi episode yang terakhir dibuka (pengguna "
         "ketiduran atau mau ulang).",
         channel="Nama channel", keyword="Judul seri"),
]
