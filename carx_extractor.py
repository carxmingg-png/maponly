#!/usr/bin/env python3
"""
CarX Street - Account Data & JSON Extractor (Updated v76 / 1.25 Compatible)
- Fixed deterministic MD5 deviceId/deviceUniqueId + project="carxstreet" auth
- Fixed street-prod /sessions handshake + recursive find_compressed extractor
- Extracts full profile JSON, individual parts, or custom multi-part bundles
- Saves clean UTF-8 .json + [4-byte LE + gzip] base64 .txt backups
"""

import argparse
import base64
import gzip
import hashlib
import json
import os
import time
from datetime import datetime
import requests

# ============================================================
# CONFIGURATION
# ============================================================

USER_AGENT = "UnityPlayer/6000.0.64f1 (UnityWebRequest/1.0, libcurl/8.10.1-DEV)"
AUTH_URL = "https://carx-id-prod.carx-online.com/api/auth"
GAME_BASE_URL = "https://street-prod.carx-online.com/str/v1/client"
SESSION_URL = f"{GAME_BASE_URL}/sessions"
PROFILE_URL = f"{GAME_BASE_URL}/profiles"
GAME_VERSION = os.environ.get("GAME_VERSION", "1.24.0.1005")

SAVE_FOLDER = os.path.join(os.getcwd(), "carx_extracted")

PARTS = {
    "cars":         {"path": "cars.items",                       "alt": ["cars"],                                         "desc": "All cars in garage"},
    "maps":         {"path": "game_world_parts",                 "alt": [],                                               "desc": "Unlocked world maps"},
    "resources":    {"path": "resources",                        "alt": [],                                               "desc": "Silver (soft), gold (hard), XP"},
    "premium":      {"path": "has_premium",                      "alt": ["is_pass_owned"],                                "desc": "Street Pass status"},
    "stats":        {"path": "statistics",                       "alt": [],                                               "desc": "Player statistics"},
    "quests":       {"path": "quests",                           "alt": [],                                               "desc": "Quest progress"},
    "achievements": {"path": "achievements",                     "alt": ["favorite_achievements"],                        "desc": "Achievements"},
    "business":     {"path": "business_car_deliveries_completed","alt": [],                                               "desc": "Business progress"},
    "tuning":       {"path": "tuning",                           "alt": ["player_inventory"],                             "desc": "Tuning & armory inventory"},
    "styling":      {"path": "styling",                          "alt": ["styling_custom_paints_presets"],                "desc": "Visual styling & paints"},
    "friends":      {"path": "friends",                          "alt": [],                                               "desc": "Friend list"},
    "real_estates": {"path": "real_estates",                     "alt": [],                                               "desc": "Properties & houses"},
    "shop_packs":   {"path": "shop_owned_packs",                 "alt": [],                                               "desc": "Owned shop DLC packs"},
    "unlocks":      {"path": "unlocks",                          "alt": ["profile_customization_set"],                    "desc": "Unlocked content & style flags"},
    "battle_pass":  {"path": "battle_pass_event_rewards",        "alt": [],                                               "desc": "Battle pass rewards"},
    "locations":    {"path": "locations",                        "alt": [],                                               "desc": "All map location pins"},
    "clubs":        {"path": "clubs",                            "alt": [],                                               "desc": "All racing clubs"},
    "slots":        {"path": "real_estate_slots",                "alt": [],                                               "desc": "Garage slots"},
    "races":        {"path": "race_generators",                  "alt": [],                                               "desc": "Race generators"},
}


# ============================================================
# CRYPTO / COMPRESSION HELPERS
# ============================================================

def deterministic_device_ids(email: str):
    clean = (email or "").strip()
    dev = "android-" + hashlib.md5(clean.encode("utf-8")).hexdigest()[:16]
    uniq = "unique-" + hashlib.md5(("carx:" + clean).encode("utf-8")).hexdigest()
    return dev, uniq


def find_compressed(obj, depth=0):
    """Recursively locate base64 compressed_data and decompress ([int32LE+gzip] or plain gzip)."""
    if depth > 8 or obj is None:
        return None
    if isinstance(obj, str) and len(obj) > 50:
        try:
            raw = base64.b64decode(obj.strip())
            if len(raw) >= 2 and raw[0] == 0x1F and raw[1] == 0x8B:
                return gzip.decompress(raw), obj.strip()
            if len(raw) > 4:
                return gzip.decompress(raw[4:]), obj.strip()
        except Exception:
            return None
        return None
    if isinstance(obj, list):
        for item in obj:
            res = find_compressed(item, depth + 1)
            if res is not None:
                return res
    elif isinstance(obj, dict):
        for k in obj:
            res = find_compressed(obj[k], depth + 1)
            if res is not None:
                return res
    return None


def decompress_profile(compressed_string: str) -> dict:
    raw = base64.b64decode(compressed_string.strip())
    if len(raw) >= 2 and raw[0] == 0x1F and raw[1] == 0x8B:
        return json.loads(gzip.decompress(raw).decode("utf-8"))
    return json.loads(gzip.decompress(raw[4:]).decode("utf-8"))


def compress_data(data) -> str:
    json_bytes = json.dumps(data, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    length_header = len(json_bytes).to_bytes(4, "little")
    gz = gzip.compress(json_bytes)
    return base64.b64encode(length_header + gz).decode("ascii")


def calculate_level_from_exp(exp: int) -> int:
    if exp <= 0:
        return 1
    if exp >= 93060:
        return 50
    return max(1, min(50, int((exp / 37.224) ** 0.5)))


# ============================================================
# MODERN CARX API (Auth -> Session -> Profile Download)
# ============================================================

def login(email: str, password: str, auth_url: str | None = None):
    target_auth = (auth_url or AUTH_URL).rstrip("/")
    dev_id, uniq_id = deterministic_device_ids(email)
    payload = {
        "project": "carxstreet",
        "username": email.strip(),
        "password": password,
        "deviceId": dev_id,
        "deviceUniqueId": uniq_id,
    }
    try:
        r = requests.post(
            f"{target_auth}/login",
            data=payload,
            headers={
                "User-Agent": USER_AGENT,
                "Accept": "application/json",
                "Content-Type": "application/x-www-form-urlencoded",
            },
            timeout=20,
        )
        d = r.json()
        if r.status_code == 200 and isinstance(d, dict) and d.get("d"):
            inner = d["d"]
            token = inner.get("token")
            carx_id = inner.get("carxId") or inner.get("carx_id") or inner.get("id") or inner.get("userId") or "Unknown"
            return token, str(carx_id), dev_id, uniq_id
        err = (d.get("e") or {}).get("message") if isinstance(d, dict) else f"HTTP {r.status_code}"
        print(f"  [ERROR] Login failed: {err}")
        return None, None, dev_id, uniq_id
    except Exception as e:
        print(f"  [ERROR] Login network error: {e}")
        return None, None, dev_id, uniq_id


def create_session(token: str, device_id: str, session_url: str | None = None) -> str | None:
    target_session = session_url or SESSION_URL
    headers = {
        "User-Agent": USER_AGENT,
        "Content-Type": "application/json",
        "Authorization": f"Bearer {token.replace('Bearer ', '').strip()}",
        "X-DEVICE-MODEL": "SM-S928B",
        "X-OS-VERSION": "34",
        "X-GAME-VERSION": GAME_VERSION,
        "X-DEVICE-ID": device_id,
    }
    try:
        r = requests.post(target_session, headers=headers, json={}, timeout=20)
        d = r.json() if r.text else {}
        sid = ((d.get("d") or {}).get("session")) if isinstance(d, dict) else ""
        if isinstance(sid, dict):
            sid = sid.get("id", "")
        return str(sid) if sid else None
    except Exception as e:
        print(f"  [WARN] Session handshake failed: {e}")
        return None


def download_profile(token: str, device_id: str, sid: str | None = None, profile_url: str | None = None, session_url: str | None = None):
    target_profile = profile_url or PROFILE_URL
    clean = token.replace("Bearer ", "").strip()
    active_sid = sid or create_session(clean, device_id, session_url=session_url)
    if not active_sid:
        print("  [ERROR] Could not mint CarX session (account may be restricted or offline).")
        return None, None

    headers = {
        "User-Agent": USER_AGENT,
        "Accept": "application/json",
        "Content-Type": "application/json",
        "Authorization": f"Bearer {clean}",
        "X-SESSION-ID": active_sid,
        "X-CARX-TIME": str(int(time.time() * 1000)),
        "X-DEVICE-MODEL": "SM-S928B",
        "X-OS-VERSION": "34",
        "X-GAME-VERSION": GAME_VERSION,
        "X-DEVICE-ID": device_id,
    }
    try:
        r = requests.get(target_profile, headers=headers, timeout=30)
        if r.status_code != 200:
            print(f"  [ERROR] Profile fetch failed: HTTP {r.status_code}")
            return None, None
        json_data = r.json()
        found = find_compressed(json_data)
        if not found:
            print("  [ERROR] No compressed_data found in CarX response.")
            return None, None
        raw_bytes, raw_b64 = found
        profile = json.loads(raw_bytes.decode("utf-8"))
        return profile, raw_b64
    except Exception as e:
        print(f"  [ERROR] Download failed: {e}")
        return None, None


# ============================================================
# EXTRACT HELPERS & SUMMARIES
# ============================================================

def get_part_data(profile: dict, part_name: str):
    cfg = PARTS[part_name]
    paths = [cfg["path"]] + cfg.get("alt", [])
    for p in paths:
        cur = profile
        ok = True
        for k in p.split("."):
            if isinstance(cur, dict) and k in cur:
                cur = cur[k]
            else:
                ok = False
                break
        if ok and cur is not None:
            return cur
    return None


def resolve_nickname_and_id(profile: dict, email: str = "", fallback_id: str = "") -> tuple[str, str]:
    nick = (
        ((profile.get("profile") or {}).get("nickname") if isinstance(profile.get("profile"), dict) else None)
        or ((profile.get("profile") or {}).get("name") if isinstance(profile.get("profile"), dict) else None)
        or profile.get("nickname")
        or (email.split("@")[0] if email else "player")
    )
    cid = str(profile.get("account_id") or profile.get("player_id") or profile.get("carx_id") or fallback_id or "unknown")
    return str(nick), cid


def show_account_summary(profile: dict, email: str = "", carx_id: str = ""):
    nick, cid = resolve_nickname_and_id(profile, email, carx_id)
    cars = (profile.get("cars") or {}).get("items", {})
    models = sorted({c.get("__desc_id", "?") for c in cars.values() if isinstance(c, dict)}) if isinstance(cars, dict) else []
    res = profile.get("resources") or {}
    soft = (res.get("soft") or {}).get("amount") if isinstance(res.get("soft"), dict) else res.get("cash")
    hard = (res.get("hard") or {}).get("amount") if isinstance(res.get("hard"), dict) else res.get("gold")
    exp = (res.get("experience") or {}).get("amount") if isinstance(res.get("experience"), dict) else res.get("exp")
    lvl = calculate_level_from_exp(int(exp)) if exp is not None else "?"
    maps = profile.get("game_world_parts") or {}
    unlocked_maps = [k for k, v in maps.items() if isinstance(v, dict) and v.get("unlocked") is not False]
    has_sp = bool(
        profile.get("has_premium")
        or profile.get("is_pass_owned")
        or ((profile.get("battle_pass_event_rewards") or {}).get("keys") or [])
    )

    print("\n  ACCOUNT SUMMARY:")
    print("  " + "=" * 54)
    print(f"  Nickname   : {nick}")
    print(f"  CarX ID    : {cid}")
    print(f"  PDV / Ver  : {profile.get('data_version', '?')}")
    print(f"  Cars       : {len(cars) if isinstance(cars, dict) else 0} ({len(models)} unique)")
    print(f"  Silver     : {int(soft):,}" if soft is not None else "  Silver     : N/A")
    print(f"  Gold       : {int(hard):,}" if hard is not None else "  Gold       : N/A")
    print(f"  EXP / Lv   : {int(exp):,} (Lv.{lvl})" if exp is not None else "  EXP / Lv   : N/A")
    print(f"  Maps       : {len(unlocked_maps)} unlocked ({', '.join(sorted(unlocked_maps)) or 'none'})")
    print(f"  Estates    : {len(profile.get('real_estates') or {})}")
    print(f"  Clubs      : {len(profile.get('clubs') or {})}")
    print(f"  StreetPass : {'Active' if has_sp else 'Inactive'}")
    print(f"  Fields     : {len(profile)}")
    print("  " + "=" * 54)


# ============================================================
# SAVE FUNCTIONS (UTF-8 Safe)
# ============================================================

def ensure_folders():
    os.makedirs(SAVE_FOLDER, exist_ok=True)
    os.makedirs(os.path.join(SAVE_FOLDER, "full_account"), exist_ok=True)
    os.makedirs(os.path.join(SAVE_FOLDER, "bundles"), exist_ok=True)
    for part in PARTS:
        os.makedirs(os.path.join(SAVE_FOLDER, part), exist_ok=True)


def save_json(data, filepath: str):
    with open(filepath, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2, ensure_ascii=False)
    print(f"  [OK] JSON      : {filepath} ({os.path.getsize(filepath):,} bytes)")


def save_compressed_text(raw_or_data, filepath: str, already_b64: bool = False):
    text = raw_or_data if already_b64 else compress_data(raw_or_data)
    with open(filepath, "w", encoding="utf-8") as f:
        f.write(text)
    print(f"  [OK] Compressed: {filepath} ({os.path.getsize(filepath):,} bytes)")


def fetch_profile_for_account(email: str, password: str):
    print(f"\n  [1/3] Logging into CarX ID ({email})...")
    token, carx_id, dev_id, _ = login(email, password)
    if not token:
        return None, None, None
    print(f"  [2/3] Minting session & downloading live save (CarX ID: {carx_id})...")
    profile, raw_b64 = download_profile(token, dev_id)
    if not profile:
        return None, None, None
    print("  [3/3] Decompressed cleanly!")
    return profile, raw_b64, carx_id


def extract_whole_account(email: str, password: str):
    ensure_folders()
    profile, raw_b64, carx_id = fetch_profile_for_account(email, password)
    if not profile:
        return None
    show_account_summary(profile, email, carx_id or "")
    nick, _ = resolve_nickname_and_id(profile, email, carx_id or "")
    safe_nick = "".join(c if c.isalnum() or c in "-_" else "_" for c in nick)
    ts = datetime.now().strftime("%Y%m%d_%H%M%S")
    folder = os.path.join(SAVE_FOLDER, "full_account")
    save_json(profile, os.path.join(folder, f"{safe_nick}_{ts}.json"))
    save_compressed_text(raw_b64, os.path.join(folder, f"{safe_nick}_{ts}.txt"), already_b64=True)
    return profile


def extract_parts(email: str, password: str, part_list: list[str], bundle: bool = False):
    ensure_folders()
    profile, _, carx_id = fetch_profile_for_account(email, password)
    if not profile:
        return
    nick, resolved_id = resolve_nickname_and_id(profile, email, carx_id or "")
    safe_nick = "".join(c if c.isalnum() or c in "-_" else "_" for c in nick)
    ts = datetime.now().strftime("%Y%m%d_%H%M%S")

    if bundle:
        bundled = {}
        for part in part_list:
            val = get_part_data(profile, part)
            if val is not None:
                bundled[part] = val
        out_obj = {
            "extracted_at": datetime.now().isoformat(),
            "source_account": email,
            "source_nickname": nick,
            "source_carx_id": resolved_id,
            "selected_parts": list(bundled.keys()),
            "parts": bundled,
        }
        save_json(out_obj, os.path.join(SAVE_FOLDER, "bundles", f"bundle_{len(bundled)}parts_{safe_nick}_{ts}.json"))
        save_compressed_text(bundled, os.path.join(SAVE_FOLDER, "bundles", f"bundle_{len(bundled)}parts_{safe_nick}_{ts}.txt"))
        return

    for part in part_list:
        data = get_part_data(profile, part)
        if data is None:
            print(f"  [SKIP] {part}: no data")
            continue
        folder = os.path.join(SAVE_FOLDER, part)
        payload = {
            "part_type": part,
            "extracted_at": datetime.now().isoformat(),
            "source_account": email,
            "source_nickname": nick,
            "source_carx_id": resolved_id,
            "data": data,
        }
        save_json(payload, os.path.join(folder, f"{part}_{safe_nick}_{ts}.json"))
        save_compressed_text(data, os.path.join(folder, f"{part}_{safe_nick}_{ts}.txt"))


def main():
    parser = argparse.ArgumentParser(description="CarX Street JSON & Save Extractor")
    parser.add_argument("--email", help="CarX account email")
    parser.add_argument("--password", help="CarX account password")
    parser.add_argument("--full", action="store_true", help="Extract whole account")
    parser.add_argument("--parts", help="Comma-separated part names (e.g. cars,maps,clubs)")
    parser.add_argument("--bundle", action="store_true", help="Save --parts combined in one JSON bundle")
    args = parser.parse_args()

    if args.email and args.password:
        if args.parts:
            chosen = [p.strip() for p in args.parts.split(",") if p.strip() in PARTS]
            extract_parts(args.email, args.password, chosen or list(PARTS.keys()), bundle=args.bundle)
        else:
            extract_whole_account(args.email, args.password)
        return

    ensure_folders()
    while True:
        print("\n" + "=" * 60)
        print("  CarX Street - Account Data & JSON Extractor")
        print(f"  Save Dir: {SAVE_FOLDER}")
        print("=" * 60)
        print("  [1] Extract WHOLE account (.json + .txt)")
        print("  [2] Extract ONE or MULTIPLE parts (individual files)")
        print("  [3] Extract MULTIPLE parts into ONE bundle (.json + .txt)")
        print("  [4] Extract ALL 19 parts separately")
        print("  [0] Exit")
        choice = input("\n  Choice: ").strip()

        if choice == "0":
            break
        elif choice == "1":
            em = input("  Email: ").strip()
            pw = input("  Password: ").strip()
            if em and pw:
                extract_whole_account(em, pw)
        elif choice in ("2", "3"):
            names = list(PARTS.keys())
            for i, k in enumerate(names, 1):
                print(f"    [{i:2}] {k:14} - {PARTS[k]['desc']}")
            raw_nums = input("\n  Enter part numbers (e.g. 1,2,3): ").strip()
            try:
                idxs = [int(x.strip()) - 1 for x in raw_nums.split(",") if x.strip()]
                selected = [names[i] for i in idxs if 0 <= i < len(names)]
            except ValueError:
                selected = []
            if not selected:
                print("  [ERROR] No valid parts selected.")
                continue
            em = input("  Email: ").strip()
            pw = input("  Password: ").strip()
            if em and pw:
                extract_parts(em, pw, selected, bundle=(choice == "3"))
        elif choice == "4":
            em = input("  Email: ").strip()
            pw = input("  Password: ").strip()
            if em and pw:
                extract_parts(em, pw, list(PARTS.keys()), bundle=False)


if __name__ == "__main__":
    main()
