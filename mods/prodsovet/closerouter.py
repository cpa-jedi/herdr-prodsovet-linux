#!/usr/bin/env python3
"""CloseRouter spending for the ProdAdvice status bar, for the whole account.

Hermes Agent can reach CloseRouter (https://closerouter.dev), a pay-per-token
router, through custom providers in ~/.hermes/config.yaml. This reads the key
of the first such provider the way Hermes does (the environment, else
~/.hermes/.env) and asks GET /v1/usage for the last 30 days by day and
GET /v1/credits for the balance. Both cover the whole account, every key.

The numbers are CloseRouter's own billing (cost is what was charged), not an
estimate. The key is sent only to https://api.closerouter.dev and never
printed: the result holds numbers only.

Periods are rolling and use the local time zone: D is today, 7D the last 7
days, 30D the last 30 days, today included.
"""
from datetime import date, timedelta
import json
import os
from pathlib import Path
import re
import urllib.parse
import urllib.request

API = "https://api.closerouter.dev/v1"
PERIODS = (("D", 1), ("7D", 7), ("30D", 30))
FIELDS = ("cost", "prompt_tokens", "completion_tokens", "cache_read_tokens", "cache_creation_tokens", "requests")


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
    return {"balance": credits.get("total_credits"), **periods(data.get("by_day") or [], today)}


if __name__ == "__main__":
    print(json.dumps(usage(), ensure_ascii=False))
