"""Fetch daily OHLC for tickers in tickers.txt into data/prices/<SYM>.json (runs in GitHub Actions)."""
import csv, datetime, io, json, os, sys, time, urllib.request

UA = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36", "Accept": "application/json, text/plain, */*", "Accept-Language": "en-US,en;q=0.9"}
OUT = "data/prices"

def get(url):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.read().decode()

def yf(sym):
    try:
        import yfinance
        h = yfinance.Ticker(sym).history(period="10y", interval="1d", auto_adjust=False)
        rows = [[i.strftime("%Y-%m-%d"), *(round(float(r[k]), 4) for k in ("Open", "High", "Low", "Close"))]
                for i, r in h.iterrows() if r["Close"] == r["Close"]]
        return rows or None
    except Exception as e:
        print(f"  yfinance {sym}: {e}", file=sys.stderr)
        return None

def nasdaq(sym):
    start = (datetime.date.today() - datetime.timedelta(days=3650)).isoformat()
    for cls in ("etf", "stocks"):
        try:
            j = json.loads(get(f"https://api.nasdaq.com/api/quote/{sym.replace('-', '.')}/historical?assetclass={cls}&fromdate={start}&limit=9999"))
            data = ((j.get("data") or {}).get("tradesTable") or {}).get("rows") or []
            num = lambda v: float(str(v).replace("$", "").replace(",", ""))
            rows = []
            for r in data:
                m, d, y = r["date"].split("/")
                rows.append([f"{y}-{m}-{d}", *(round(num(r[k]), 4) for k in ("open", "high", "low", "close"))])
            if rows:
                return sorted(rows)
        except Exception as e:
            print(f"  nasdaq {cls} {sym}: {e}", file=sys.stderr)
    return None

def yahoo(sym):
    for host in ("query1", "query2"):
        try:
            j = json.loads(get(f"https://{host}.finance.yahoo.com/v8/finance/chart/{sym}?range=10y&interval=1d"))
            r = j["chart"]["result"][0]
            q = r["indicators"]["quote"][0]
            off = r["meta"].get("gmtoffset", 0)
            rows = []
            for i, t in enumerate(r.get("timestamp") or []):
                c = q["close"][i]
                if c is None:
                    continue
                o, h, l = (q[k][i] if q[k][i] is not None else c for k in ("open", "high", "low"))
                d = datetime.datetime.fromtimestamp(t + off, datetime.timezone.utc).strftime("%Y-%m-%d")
                rows.append([d, round(o, 4), round(h, 4), round(l, 4), round(c, 4)])
            if rows:
                return rows
        except Exception as e:
            print(f"  yahoo {host} {sym}: {e}", file=sys.stderr)
    return None

def stooq(sym):
    try:
        txt = get(f"https://stooq.com/q/d/l/?s={sym.lower()}.us&i=d")
        if not txt.startswith("Date"):
            print(f"  stooq {sym}: {txt[:80]!r}", file=sys.stderr)
            return None
        rows = []
        for r in csv.DictReader(io.StringIO(txt)):
            rows.append([r["Date"], *(round(float(r[k]), 4) for k in ("Open", "High", "Low", "Close"))])
        return rows or None
    except Exception as e:
        print(f"  stooq {sym}: {e}", file=sys.stderr)
        return None

def main():
    os.makedirs(OUT, exist_ok=True)
    tickers = []
    for line in open("tickers.txt", encoding="utf-8"):
        s = line.split("#")[0].strip().upper()
        if s and s not in tickers:
            tickers.append(s)
    ok = []
    for s in tickers:
        rows = yf(s) or nasdaq(s) or yahoo(s) or stooq(s)
        if not rows:
            print(f"FAILED {s}")
            if os.path.exists(f"{OUT}/{s}.json"):
                ok.append(s)
            continue
        dedup = {}
        for r in rows:
            dedup[r[0]] = r
        rows = [dedup[k] for k in sorted(dedup)]
        with open(f"{OUT}/{s}.json", "w") as f:
            json.dump({"s": s, "u": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="minutes"), "d": rows}, f, separators=(",", ":"))
        print(f"ok {s}: {len(rows)} rows, last {rows[-1]}")
        ok.append(s)
        time.sleep(1)
    with open("data/tickers.json", "w") as f:
        json.dump(ok, f)
    if not ok:
        sys.exit("no prices fetched")

main()
