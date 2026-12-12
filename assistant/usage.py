"""Catatan pemakaian Groq: satu baris per panggilan, tanpa isi percakapan.

Lihat ringkasannya:  python assistant\\usage.py
"""
import json
import time
from pathlib import Path

LOG = Path(__file__).parent / "usage.jsonl"
# Harga versi bayar gpt-oss-120b per 1 juta token (dicek 2026-12-13 dari situs
# pihak ketiga), cuma buat perkiraan.
PRICE_IN, PRICE_OUT = 0.15, 0.60


def record(kind, model, usage=None, code=None):
    """`kind`: perintah, dikte, atau layar. Gagal nyatet nggak boleh ganggu."""
    entry = {"at": time.strftime("%Y-%m-%d %H:%M:%S"), "kind": kind, "model": model}
    if code:
        entry["error"] = code
    else:
        usage = usage or {}
        entry["in"] = usage.get("prompt_tokens", 0)
        entry["out"] = usage.get("completion_tokens", 0)
    try:
        with LOG.open("a", encoding="utf-8") as log:
            log.write(json.dumps(entry) + "\n")
    except OSError:
        pass


def load():
    try:
        lines = LOG.read_text(encoding="utf-8").splitlines()
    except OSError:
        return []
    entries = []
    for line in lines:
        try:
            entries.append(json.loads(line))
        except ValueError:
            pass  # baris kepotong
    return entries


def report(entries):
    if not entries:
        return "Belum ada pemakaian yang tercatat."
    days = {}
    for entry in entries:
        day = days.setdefault(entry["at"][:10], {
            "perintah": 0, "dikte": 0, "layar": 0, "in": 0, "out": 0, "limit": 0})
        if entry.get("error"):
            day["limit"] += entry["error"] == 429
            continue
        day[entry["kind"]] += 1
        day["in"] += entry["in"]
        day["out"] += entry["out"]
    header = f"{'tanggal':<12}{'perintah':>9}{'dikte':>7}{'layar':>7}{'token':>10}{'kena limit':>12}"
    lines = [header]
    for date, day in sorted(days.items()):
        lines.append(f"{date:<12}{day['perintah']:>9}{day['dikte']:>7}{day['layar']:>7}"
                     f"{day['in'] + day['out']:>10}{day['limit']:>12}")
    total_in = sum(day["in"] for day in days.values())
    total_out = sum(day["out"] for day in days.values())
    cost = (total_in * PRICE_IN + total_out * PRICE_OUT) / 1_000_000
    month = cost / len(days) * 30
    lines.append(f"\nTotal {len(days)} hari: {total_in + total_out} token, "
                 f"{sum(day['limit'] for day in days.values())} kali kena limit.")
    lines.append(f"Kalau pakai versi bayar, kira-kira ${month:.2f} per bulan.")
    return "\n".join(lines)


if __name__ == "__main__":
    print(report(load()))
