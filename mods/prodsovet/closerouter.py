#!/usr/bin/env python3
"""CloseRouter spending for the ProdAdvice status bar, for the whole account.

Hermes Agent can reach CloseRouter (https://closerouter.dev), a pay-per-token
router, through custom providers in ~/.hermes/config.yaml. This reads the key
of the first such provider the way Hermes does (the environment, else
~/.hermes/.env) and asks GET /v1/usage for the last 30 days by day,
GET /v1/usage grouped by api_key for D, 7D and 30D, GET /v1/keys for key
names, and GET /v1/credits for the balance. All cover the whole account,
every key.

The numbers are CloseRouter's own billing (cost is what was charged), not an
estimate. The key is sent only to https://api.closerouter.dev and never
printed: the result holds numbers and key names (or a 4-character id tail for
unnamed keys) only.

Periods are rolling and use the local time zone: D is today, 7D the last 7
days, 30D the last 30 days, today included.
"""
from datetime import date, timedelta
import json
import math
import os
from pathlib import Path
import re
import urllib.parse
import urllib.request

API = "https://api.closerouter.dev/v1"
PERIODS = (("D", 1), ("7D", 7), ("30D", 30))
FIELDS = ("cost", "prompt_tokens", "completion_tokens", "cache_read_tokens", "cache_creation_tokens", "requests")
KEY_ROW_CONTAINERS = ("by_api_key", "by_key", "api_keys", "rows")
KEY_LIST_CONTAINERS = ("keys", "api_keys", "items", "rows", "data")


def hermes_home():
    return Path(os.environ.get("HERMES_HOME") or Path.home() / ".hermes")


def providers(config_text):
    """[(name, key_env)] of the config blocks whose base_url is CloseRouter.
    A line-level read of Hermes' YAML: name, base_url and key_env are plain
    scalars at one indent inside each provider block."""
    lines = config_text.splitlines()
    found = []
    for i, line in enumerate(lines):
        if "base_url" not in line or "closerouter.dev" not in line:
            continue
        indent = len(line) - len(line.lstrip())
        fields = {}
        # The block: siblings at the same indent around base_url, up to a shallower line.
        for step in (-1, 1):
            j = i + step
            while 0 <= j < len(lines):
                text = lines[j]
                depth = len(text) - len(text.lstrip())
                if text.strip() and depth < indent:
                    break
                m = re.match(r"\s*(name|key_env)\s*:\s*(.+?)\s*$", text)
                if m and depth == indent:
                    fields.setdefault(m.group(1), m.group(2).strip("'\""))
                j += step
        if fields.get("key_env"):
            found.append((fields.get("name") or fields["key_env"], fields["key_env"]))
    return found


def env_file(path):
    values = {}
    try:
        text = Path(path).read_text(encoding="utf-8")
    except OSError:
        return values
    for line in text.splitlines():
        m = re.match(r"\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$", line)
        if m:
            values[m.group(1)] = m.group(2).strip("'\"")
    return values


def keys(home=None, environ=None):
    """[(provider name, key)] for each CloseRouter provider with a key, one per distinct key."""
    home = Path(home or hermes_home())
    environ = os.environ if environ is None else environ
    try:
        config = (home / "config.yaml").read_text(encoding="utf-8")
    except OSError:
        return []
    stored = env_file(home / ".env")
    seen, out = set(), []
    for name, env in providers(config):
        key = environ.get(env) or stored.get(env)
        if key and key not in seen:
            seen.add(key)
            out.append((name, key))
    return out


def local_zone():
    """The IANA name of the local time zone, for /usage's day boundaries."""
    if os.environ.get("TZ", "").count("/"):
        return os.environ["TZ"].lstrip(":")
    try:
        target = os.path.realpath("/etc/localtime")
        if "zoneinfo/" in target:
            return target.split("zoneinfo/", 1)[1]
    except OSError:
        pass
    try:
        return Path("/etc/timezone").read_text(encoding="utf-8").strip() or None
    except OSError:
        return None


def get(path, key, params=None, timeout=15):
    url = API + path + ("?" + urllib.parse.urlencode(params, doseq=True) if params else "")
    req = urllib.request.Request(url, headers={"Authorization": "Bearer " + key, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.load(r)


def periods(by_day, today):
    """{"D": {...}, "7D": {...}, "30D": {...}} summed from /usage by_day rows."""
    out = {}
    for name, days in PERIODS:
        first = (today - timedelta(days=days - 1)).isoformat()
        sums = dict.fromkeys(FIELDS, 0)
        for row in by_day:
            day = str(row.get("date", ""))[:10]
            if first <= day <= today.isoformat():
                for f in FIELDS:
                    value = row.get(f)
                    if isinstance(value, (int, float)) and not isinstance(value, bool):
                        sums[f] += value
        sums["cost"] = round(sums["cost"], 6)
        out[name] = sums
    return out


def _finite_cost(value):
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    val = float(value)
    return val if math.isfinite(val) else None


def _is_key_usage_list(val):
    return isinstance(val, list) and (not val or any(isinstance(r, dict) and "api_key_id" in r for r in val))


def api_key_rows(payload):
    """Find the list of per-key usage rows (dicts with api_key_id), or None if unrecognized."""
    data = payload.get("data") if isinstance(payload, dict) else None
    if isinstance(data, list):
        return data if _is_key_usage_list(data) else None
    if not isinstance(data, dict):
        return None
    for name in KEY_ROW_CONTAINERS:
        val = data.get(name)
        if _is_key_usage_list(val):
            return val
    for val in data.values():
        if isinstance(val, list) and any(isinstance(r, dict) and "api_key_id" in r for r in val):
            return val
    return None


def _key_list(payload):
    if isinstance(payload, list):
        return payload
    if not isinstance(payload, dict):
        return []
    data = payload.get("data")
    if isinstance(data, list):
        return data
    if isinstance(data, dict):
        for name in KEY_LIST_CONTAINERS:
            val = data.get(name)
            if isinstance(val, list):
                return val
        for val in data.values():
            if isinstance(val, list) and any(isinstance(r, dict) and "id" in r for r in val):
                return val
    for name in KEY_LIST_CONTAINERS:
        val = payload.get(name)
        if isinstance(val, list):
            return val
    return []


def key_labels(payload):
    """{str(id): display_name} from /keys response (name, else label, else title)."""
    out = {}
    for item in _key_list(payload):
        if not isinstance(item, dict):
            continue
        raw_id = item.get("id")
        if raw_id is None or isinstance(raw_id, bool) or str(raw_id) == "":
            continue
        kid = str(raw_id)
        for field in ("name", "label", "title"):
            val = item.get(field)
            if isinstance(val, str) and val.strip():
                out[kid] = val.strip()
                break
    return out


def usage_by_key(key, today, zone=None, fetch=get):
    """[{"name": str, "D": cost, "7D": cost, "30D": cost}] sorted by 30D desc, or None."""
    totals = {}
    for period_name, days in PERIODS:
        params = {
            "start_date": (today - timedelta(days=days - 1)).isoformat(),
            "end_date": today.isoformat(),
            "group_by": "api_key",
        }
        if zone:
            params["timezone"] = zone
        rows = api_key_rows(fetch("/usage", key, params))
        if rows is None:
            return None
        for row in rows:
            if not isinstance(row, dict):
                continue
            raw_id = row.get("api_key_id")
            if raw_id is None or isinstance(raw_id, bool) or str(raw_id) == "":
                continue
            cost = _finite_cost(row.get("cost"))
            if cost is None:
                continue
            kid = str(raw_id)
            bucket = totals.setdefault(kid, {"D": 0.0, "7D": 0.0, "30D": 0.0})
            bucket[period_name] += cost

    nonzero = [
        (kid, {p: round(vals[p], 6) for p, _ in PERIODS})
        for kid, vals in totals.items()
        if round(vals["30D"], 6) > 0
    ]
    if not nonzero:
        return []

    try:
        labels = key_labels(fetch("/keys", key))
    except Exception:
        labels = {}

    out = [
        {"name": labels.get(kid) or ("…" + kid[-4:]), **costs}
        for kid, costs in nonzero
    ]
    out.sort(key=lambda item: (-item["30D"], item["name"].lower(), item["name"]))
    return out


def usage(home=None, environ=None, fetch=get, today=None):
    found = keys(home, environ)
    if not found:
        raise FileNotFoundError("No CloseRouter provider with a key in Hermes' config")
    today = today or date.today()
    key = found[0][1]
    params = {"start_date": (today - timedelta(days=29)).isoformat(), "end_date": today.isoformat(), "group_by": "day"}
    zone = local_zone()
    if zone:
        params["timezone"] = zone
    data = fetch("/usage", key, params).get("data", {})
    credits = fetch("/credits", key).get("data", {})
    result = {"balance": credits.get("total_credits"), **periods(data.get("by_day") or [], today)}
    try:
        per_key = usage_by_key(key, today, zone=zone, fetch=fetch)
    except Exception:
        per_key = None
    if per_key is not None:
        result["keys"] = per_key
    return result


if __name__ == "__main__":
    print(json.dumps(usage(), ensure_ascii=False))
