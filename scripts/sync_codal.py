#!/usr/bin/env python3
"""
اسکریپت خودکار استخراج داده‌های بنیادی واقعی از سامانه کدال (codal.ir) و ذخیره در Supabase
- گزارش فعالیت ماهانه (ن-۳۰): فروش ماهانه (میلیارد تومان) و تولید ماهانه (هزار تن در صورت وجود)
- صورت سود و زیان فصلی (ن-۱۰): درآمد عملیاتی و سود (زیان) خالص (میلیارد تومان)

ویژگی‌ها:
- بدون نیاز به نصب پکیج خارجی (فقط کتابخانه استاندارد Python 3.9+)
- کش داخلی DNS برای جلوگیری از خطای مقطعی [Errno 8] nodename در مک
- پشتیبانی از BRSAPI_KEY برای پیدا کردن لینک گزارش‌ها بدون خوردن به محدودیت 429 جست‌وجوی کدال
- تشخیص خودکار شماره شیت «صورت سود و زیان» برای تمام صنایع (تولیدی، بانک، هلدینگ، پالایشگاه و...)
- قابلیت ادامه از آخرین نماد با --resume و توقف امن در صورت محدودیت 429 کدال

نمونه اجرا (پیشنهادی با BRSAPI_KEY برای بدون 429 بودن):
  SUPABASE_URL="https://xxx.supabase.co" \
  SUPABASE_SERVICE_ROLE_KEY="sb_secret_..." \
  BRSAPI_KEY="کلید_BrsApi_شما" \
  python3 scripts/sync_codal.py --top --supabase --resume
"""

import argparse
import gzip
import json
import os
import re
import socket
import ssl
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

USER_AGENT = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)

JALALI_MONTHS = {
    1: "فروردین",
    2: "اردیبهشت",
    3: "خرداد",
    4: "تیر",
    5: "مرداد",
    6: "شهریور",
    7: "مهر",
    8: "آبان",
    9: "آذر",
    10: "دی",
    11: "بهمن",
    12: "اسفند",
}

PERSIAN_DIGITS = str.maketrans("۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩", "01234567890123456789")
LATIN_TO_PERSIAN = str.maketrans("0123456789", "۰۱۲۳۴۵۶۷۸۹")

CORE_SYMBOLS = [
    "فولاد", "خودرو", "شستا", "فملی", "شپنا", "وبملت",
    "خساپا", "وتجارت", "شبندر", "فارس", "پارس", "کگل",
]

TOP_SYMBOLS = [
    "فولاد", "فملی", "شستا", "خودرو", "خساپا", "شپنا", "شبندر", "شتران",
    "وبملت", "وتجارت", "وبصادر", "فارس", "نوری", "پارسان", "تاپیکو", "پارس",
    "کگل", "کچاد", "کگهر", "وغدیر", "اخابر", "همراه", "ذوب", "هرمز",
    "ارفع", "شگویا", "زاگرس", "بوعلی", "رمپنا", "میدکو",
]

STATE_FILE = Path(__file__).resolve().parent / ".codal_sync_state.json"
ROWS_CACHE_FILE = Path(__file__).resolve().parent / ".codal_rows_cache.json"

# کش داخلی DNS برای جلوگیری از خطای مقطعی [Errno 8] در مک
_ORIG_GETADDRINFO = socket.getaddrinfo
_DNS_CACHE: Dict[Tuple[Any, ...], Any] = {}


def _cached_getaddrinfo(host, port, family=0, type=0, proto=0, flags=0):
    key = (host, port, family, type, proto, flags)
    try:
        res = _ORIG_GETADDRINFO(host, port, family, type, proto, flags)
        if res:
            _DNS_CACHE[key] = res
        return res
    except socket.gaierror:
        if key in _DNS_CACHE:
            return _DNS_CACHE[key]
        raise


socket.getaddrinfo = _cached_getaddrinfo


class RateLimitError(RuntimeError):
    """خطای محدودیت نرخ درخواست (HTTP 429) از سمت سامانه کدال"""


def normalize_persian(text: Any) -> str:
    if text is None:
        return ""
    s = str(text)
    s = s.replace("ي", "ی").replace("ك", "ک").replace("\u200c", " ")
    s = s.translate(PERSIAN_DIGITS)
    s = re.sub(r"\s+", " ", s).strip()
    return s


def to_persian_digits(text: str) -> str:
    return str(text).translate(LATIN_TO_PERSIAN)


def parse_number(val: Any) -> Optional[float]:
    if val is None:
        return None
    s = normalize_persian(val)
    if not s or s in {"-", "--", "—", "ندارد", "null", "None"}:
        return None

    negative = False
    if s.startswith("(") and s.endswith(")"):
        negative = True
        s = s[1:-1].strip()
    if s.endswith("-"):
        negative = True
        s = s[:-1].strip()
    if s.startswith("-"):
        negative = True
        s = s[1:].strip()

    s = s.replace(",", "").replace("٬", "").replace(" ", "").replace("٫", ".")
    match = re.search(r"\d+(?:\.\d+)?", s)
    if not match:
        return None
    try:
        num = float(match.group(0))
        return -num if negative else num
    except ValueError:
        return None


def http_get(
    url: str,
    headers: Optional[Dict[str, str]] = None,
    timeout: int = 20,
    retries: int = 2,
) -> str:
    req_headers = {
        "User-Agent": USER_AGENT,
        "Accept": "application/json, text/html, */*",
        "Accept-Language": "fa-IR,fa;q=0.9,en-US;q=0.8,en;q=0.7",
        "Accept-Encoding": "gzip",
        "Origin": "https://codal.ir",
        "Referer": "https://codal.ir/",
    }
    if headers:
        req_headers.update(headers)

    ctx = ssl.create_default_context()
    last_err: Optional[Exception] = None
    saw_429 = False

    for attempt in range(retries + 1):
        try:
            req = urllib.request.Request(url, headers=req_headers, method="GET")
            with urllib.request.urlopen(req, timeout=timeout, context=ctx) as resp:
                raw = resp.read()
                if resp.headers.get("Content-Encoding", "").lower() == "gzip":
                    raw = gzip.decompress(raw)
                return raw.decode("utf-8", errors="replace")
        except urllib.error.HTTPError as err:
            last_err = err
            if err.code == 429:
                if not saw_429:
                    saw_429 = True
                    print("    ⏳ محدودیت موقت کدال (429)؛ مکث 45 ثانیه برای رفع محدودیت...")
                    time.sleep(45)
                    continue
                raise RateLimitError(f"محدودیت نرخ درخواست کدال (HTTP 429): {url}")
            if attempt < retries and err.code >= 500:
                time.sleep(3 * (attempt + 1))
            else:
                break
        except Exception as err:
            last_err = err
            if attempt < retries:
                wait_sec = 3 * (attempt + 1)
                if "nodename" in str(err).lower() or "timed out" in str(err).lower():
                    print(f"    🌐 اختلال موقت شبکه/DNS؛ مکث {wait_sec} ثانیه و تلاش مجدد...")
                time.sleep(wait_sec)

    raise RuntimeError(f"خطا در دریافت {url}: {last_err}")


def warm_dns(hosts: List[str]) -> None:
    for h in hosts:
        try:
            socket.getaddrinfo(h, 443)
        except Exception:
            pass


def check_codal_connectivity() -> bool:
    """بررسی اتصال به codal.ir (صفحه اصلی برای عدم مصرف سهمیه search.codal.ir)"""
    warm_dns(["codal.ir", "www.codal.ir", "search.codal.ir"])
    try:
        html = http_get("https://codal.ir/", timeout=12, retries=1)
        return len(html) > 200
    except Exception:
        return False


def discover_all_symbols(brs_key: Optional[str] = None) -> List[str]:
    """دریافت لیست تمام نمادهای فعال بورس و فرابورس از BrsApi یا کدال"""
    symbols: List[str] = []
    seen = set()

    def add_sym(raw_sym: str) -> None:
        s = normalize_persian(raw_sym).replace(" ", "")
        if not s or len(s) < 2 or len(s) > 15:
            return
        if re.search(r"\d+$", s):
            return
        if s.endswith("ح") and len(s) >= 4:
            return
        if any(s.startswith(prefix) for prefix in ("ض", "ط", "اخزا", "اراد", "افاد", "سخاب", "تسه", "گواهی")):
            return
        if s not in seen:
            seen.add(s)
            symbols.append(s)

    if brs_key:
        try:
            url = f"https://Api.BrsApi.ir/Tsetmc/AllSymbols.php?key={urllib.parse.quote(brs_key)}&type=1"
            data = json.loads(http_get(url, timeout=15, retries=1))
            if isinstance(data, list):
                for item in data:
                    name = normalize_persian(item.get("l30") or "")
                    if any(w in name for w in ("صندوق", "اوراق", "تسهیلات مسکن", "اختیار", "گواهی")):
                        continue
                    add_sym(item.get("l18") or item.get("symbol") or "")
                if len(symbols) > 100:
                    return symbols
        except Exception as err:
            print(f"  [هشدار] دریافت لیست از BrsApi ناموفق بود: {err}")

    try:
        raw = http_get("https://search.codal.ir/api/search/v1/companies", timeout=20, retries=1)
        companies = json.loads(raw)
        if isinstance(companies, list):
            for c in companies:
                title = normalize_persian(c.get("n") or c.get("Name") or "")
                if any(w in title for w in ("صندوق", "تامین مالی", "اوراق")):
                    continue
                add_sym(c.get("sy") or c.get("Symbol") or "")
            if len(symbols) > 50:
                return symbols
    except Exception as err:
        print(f"  [هشدار] دریافت لیست شرکت‌ها از کدال ناموفق بود: {err}")

    return TOP_SYMBOLS[:]


def is_codal_block_page(html: str) -> bool:
    """تشخیص صفحات محدودیت/کپچا/بلاک کدال که با کد HTTP 200 برمی‌گردند"""
    if not html or len(html) < 400:
        return True
    if "var datasource" in html or "datasource =" in html:
        return False
    low = html.lower()
    norm = normalize_persian(html)
    markers = (
        "too many requests",
        "access denied",
        "captcha",
        "بیش از حد مجاز",
        "تعداد درخواست",
        "کد امنیتی",
        "محدودیت دسترسی",
    )
    return any(m in low or m in norm for m in markers)


def extract_codal_datasource(html: str) -> Optional[Dict[str, Any]]:
    """استخراج دقیق شیء JSON از متغیر var datasource = {...} در صفحات گزارش کدال"""
    if is_codal_block_page(html):
        raise RateLimitError("صفحه محدودیت یا کپچای کدال دریافت شد.")

    idx = html.find("var datasource")
    if idx == -1:
        idx = html.find("datasource =")
    if idx == -1:
        return None

    brace_start = html.find("{", idx)
    if brace_start == -1:
        return None

    depth = 0
    in_string = False
    escape = False
    end_pos = -1

    for i in range(brace_start, len(html)):
        ch = html[i]
        if in_string:
            if escape:
                escape = False
            elif ch == "\\":
                escape = True
            elif ch == '"':
                in_string = False
            continue

        if ch == '"':
            in_string = True
        elif ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                end_pos = i
                break

    if end_pos == -1:
        return None

    blob = html[brace_start : end_pos + 1]
    try:
        return json.loads(blob)
    except json.JSONDecodeError:
        return None


def find_income_sheet_id(html: str) -> Optional[str]:
    """یافتن شماره sheetId مربوط به «صورت سود و زیان» از منوی برگه‌های صفحه کدال"""
    for m in re.finditer(r'<option[^>]*value=["\'](\d+)["\'][^>]*>(.*?)</option>', html, re.S | re.I):
        sheet_id = m.group(1)
        label = normalize_persian(re.sub(r"<[^>]+>", "", m.group(2)))
        if "سود و زیان" in label and "جامع" not in label and "انباشته" not in label:
            return sheet_id
    return None


def build_table_grids(datasource: Dict[str, Any]) -> List[Dict[str, Any]]:
    """بازسازی جدول‌های کدال به شکل سطر و ستون‌های قابل پردازش"""
    result = []
    sheets = datasource.get("sheets") or []
    for sheet in sheets:
        sheet_title = normalize_persian(sheet.get("title_Fa") or sheet.get("title") or "")
        for table in sheet.get("tables") or []:
            table_title = normalize_persian(table.get("title_Fa") or table.get("title") or "")
            cells = table.get("cells") or []
            if not cells:
                continue

            rows_map: Dict[int, List[Dict[str, Any]]] = {}
            for cell in cells:
                r_seq = int(cell.get("rowSequence") or 0)
                rows_map.setdefault(r_seq, []).append(cell)

            header_rows: List[Dict[int, str]] = []
            body_rows: List[Dict[int, str]] = []

            for r_seq in sorted(rows_map.keys()):
                row_cells = sorted(rows_map[r_seq], key=lambda c: int(c.get("columnSequence") or 0))
                row_dict: Dict[int, str] = {}
                is_header = False
                for c in row_cells:
                    col = int(c.get("columnSequence") or 0)
                    col_span = max(1, int(c.get("colSpan") or 1))
                    val = normalize_persian(c.get("value") or "")
                    group = str(c.get("cellGroupName") or "").lower()
                    if "header" in group:
                        is_header = True
                    for offset in range(col_span):
                        if offset == 0 or (col + offset) not in row_dict:
                            row_dict[col + offset] = val

                if is_header:
                    header_rows.append(row_dict)
                else:
                    body_rows.append(row_dict)

            # در برخی جداول کدال هدر بدون برچسب cellGroupName='Header' می‌آید
            if not header_rows and len(body_rows) >= 2:
                header_rows = body_rows[:2]
                body_rows = body_rows[2:]

            col_headers: Dict[int, str] = {}
            all_cols = set()
            for hr in header_rows:
                all_cols.update(hr.keys())
            for col in sorted(all_cols):
                parts = [hr.get(col, "") for hr in header_rows if hr.get(col, "")]
                dedup_parts: List[str] = []
                for p in parts:
                    if not dedup_parts or dedup_parts[-1] != p:
                        dedup_parts.append(p)
                col_headers[col] = " | ".join(dedup_parts)

            result.append({
                "sheet_title": sheet_title,
                "table_title": table_title,
                "col_headers": col_headers,
                "body_rows": body_rows,
            })
    return result


def fetch_letters_via_brsapi(brs_key: str, symbol: str, max_pages: int = 3) -> List[Dict[str, Any]]:
    """دریافت لیست اطلاعیه‌های کدال از BrsApi بدون درگیر شدن با محدودیت 429 جست‌وجوی کدال"""
    out: List[Dict[str, Any]] = []
    for page in range(1, max_pages + 1):
        params = {"key": brs_key, "l18": symbol, "page": page}
        url = "https://api.brsapi.ir/Codal/v2/Announcement.php?" + urllib.parse.urlencode(params)
        raw = http_get(url, timeout=18, retries=1)
        data = json.loads(raw)
        if not data.get("successful") or not isinstance(data.get("data"), list):
            break
        batch = data["data"]
        if not batch:
            break
        for item in batch:
            out.append({
                "Title": item.get("title") or "",
                "LetterCode": normalize_persian(item.get("code") or ""),
                "Url": item.get("link") or "",
            })
        # اگر به اندازه کافی ن-۳۰ و ن-۱۰ پیدا شده، صفحه بعد لازم نیست
        m_found = sum(1 for x in out if "ماهانه" in normalize_persian(x["Title"]))
        q_found = sum(1 for x in out if "صورت" in normalize_persian(x["Title"]) and "میاندور" in normalize_persian(x["Title"]))
        if m_found >= 8 and q_found >= 6:
            break
        time.sleep(0.4)
    return out


def fetch_letters_via_codal_search(symbol: str, delay: float = 2.0) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    """دریافت لیست گزارش‌های ن-۳۰ و ن-۱۰ از search.codal.ir با حداقل تعداد درخواست"""
    def query(letter_code: str) -> List[Dict[str, Any]]:
        params = {
            "Symbol": symbol,
            "LetterCode": letter_code,
            "PageNumber": 1,
            "Audited": "true",
            "NotAudited": "true",
            "Consolidatable": "true",
            "NotConsolidatable": "true",
            "Childs": "true",
            "Mains": "true",
        }
        url = "https://search.codal.ir/api/search/v2/q?" + urllib.parse.urlencode(params)
        data = json.loads(http_get(url, timeout=18, retries=2))
        return data.get("Letters") or []

    monthly = query("ن-۳۰")
    time.sleep(delay)
    interim = query("ن-۱۰")
    return (monthly, interim)


def extract_jalali_date(text: str) -> Optional[Tuple[int, int, int]]:
    s = normalize_persian(text)
    m = re.search(r"(13\d{2}|14\d{2})[/\-](\d{1,2})[/\-](\d{1,2})", s)
    if not m:
        return None
    y, mo, d = int(m.group(1)), int(m.group(2)), int(m.group(3))
    if 1 <= mo <= 12 and 1 <= d <= 31:
        return (y, mo, d)
    return None


def detect_production_unit_and_scale(p_val: float, unit_texts: List[str], header_text: str) -> Tuple[float, str]:
    """تشخیص واحد تولید و نرمال‌سازی مقیاس برای نمایش خوانا روی نمودار"""
    joined = " ".join(unit_texts) + " " + header_text

    if "هزار تن" in joined:
        return (round(p_val, 2), "هزار تن")
    if "کیلو" in joined and "تن" not in joined:
        return (round(p_val / 1_000_000.0, 2), "هزار تن")
    if "تن" in joined:
        return (round(p_val / 1000.0, 2), "هزار تن")
    if "دستگاه" in joined:
        if p_val >= 5000:
            return (round(p_val / 1000.0, 2), "هزار دستگاه")
        return (round(p_val, 1), "دستگاه")
    if "متر مکعب" in joined or "مترمکعب" in joined:
        if "هزار" in joined:
            return (round(p_val, 2), "هزار مترمکعب")
        if p_val >= 5000:
            return (round(p_val / 1000.0, 2), "هزار مترمکعب")
        return (round(p_val, 1), "مترمکعب")
    if "بشکه" in joined:
        if p_val >= 5000:
            return (round(p_val / 1000.0, 2), "هزار بشکه")
        return (round(p_val, 1), "بشکه")
    if "لیتر" in joined:
        if p_val >= 5000:
            return (round(p_val / 1000.0, 2), "هزار لیتر")
        return (round(p_val, 1), "لیتر")
    if "عدد" in joined:
        if p_val >= 1_000_000:
            return (round(p_val / 1_000_000.0, 2), "میلیون عدد")
        if p_val >= 5000:
            return (round(p_val / 1000.0, 2), "هزار عدد")
        return (round(p_val, 1), "عدد")

    if p_val > 5000:
        return (round(p_val / 1000.0, 2), "هزار واحد")
    return (round(p_val, 2), "واحد")


def parse_monthly_report(html: str) -> Tuple[Optional[float], Optional[float], Optional[str]]:
    """استخراج (فروش ماهانه به میلیارد تومان، تولید ماهانه، واحد تولید) از گزارش ن-۳۰"""
    ds = extract_codal_datasource(html)
    if not ds:
        return (None, None, None)

    grids = build_table_grids(ds)
    best_revenue_m_rial: Optional[float] = None
    best_prod: Optional[float] = None
    best_prod_unit: Optional[str] = None
    month_names = tuple(JALALI_MONTHS.values())

    for grid in grids:
        col_headers = grid["col_headers"]
        body_rows = grid["body_rows"]
        if not body_rows:
            continue

        rev_candidates: List[Tuple[int, int]] = []
        prod_candidates: List[Tuple[int, int]] = []

        for col, h in col_headers.items():
            # تفکیک هدر بالایی (بازه زمانی) و هدر پایینی (عنوان ستون مثل تعداد تولید / مبلغ فروش)
            header_parts = [p.strip() for p in h.split("|") if p.strip()]
            leaf = header_parts[-1] if header_parts else h

            is_prev_year = any(k in h for k in ("سال قبل", "دوره مشابه", "سال گذشته", "مقایسه", "مشابه"))
            is_one_month = any(
                k in h for k in ("یک ماهه", "1 ماهه", "1ماهه", "ماه جاری", "عملکرد ماه", "طی ماه", "در ماه")
            )
            if not is_one_month and any(mn in h for mn in month_names):
                if not re.search(r"([2-9]|1[0-2])\s*ماهه", h):
                    is_one_month = True

            is_explicit_cum = any(k in h for k in ("از ابتدای سال", "تجمعی", "جمع از ابتدا"))
            is_cumulative = is_explicit_cum or (
                not is_one_month and any(k in h for k in ("دوره منتهی", "تا پایان"))
            )

            if any(k in leaf for k in ("مبلغ فروش", "مبلغ درآمد", "درآمد حاصل", "فروش کل", "جمع فروش", "مبلغ کل", "مبلغ", "درآمد")):
                if any(bad in leaf for bad in ("نرخ", "درصد", "تغییر", "میانگین", "انحراف", "بهای تمام", "تعداد", "مقدار")):
                    continue
                score = 0
                if is_one_month:
                    score += 10
                if not is_cumulative:
                    score += 5
                if not is_prev_year:
                    score += 5
                if "مبلغ فروش" in leaf or "مبلغ درآمد" in leaf or "مبلغ" == leaf:
                    score += 4
                if score >= 10:
                    rev_candidates.append((score, col))

            # بررسی عنوان خود ستون (leaf) برای تولید تا کلمه «فروش» در هدر بالایی باعث حذف ستون تولید نشود
            if any(k in leaf for k in ("تعداد تولید", "مقدار تولید", "میزان تولید", "حجم تولید", "تولید")) and not any(
                bad in leaf for bad in ("فروش", "مبلغ", "نرخ", "موجودی", "درصد", "انحراف", "ظرفیت", "بهای")
            ):
                score = 0
                if is_one_month:
                    score += 10
                if not is_cumulative:
                    score += 5
                if not is_prev_year:
                    score += 5
                if any(k in leaf for k in ("تعداد تولید", "مقدار تولید", "میزان تولید", "حجم تولید")):
                    score += 4
                if score >= 10:
                    prod_candidates.append((score, col))

        if not rev_candidates:
            continue

        rev_candidates.sort(key=lambda x: (-x[0], x[1]))
        rev_col = rev_candidates[0][1]
        prod_col = sorted(prod_candidates, key=lambda x: (-x[0], x[1]))[0][1] if prod_candidates else None

        unit_texts = []
        total_row: Optional[Dict[int, str]] = None
        grand_total_row: Optional[Dict[int, str]] = None
        for row in body_rows:
            first_cols = " ".join(row.get(c, "") for c in sorted(row.keys())[:4])
            unit_texts.append(first_cols)
            if parse_number(row.get(rev_col)) is not None:
                if "جمع کل" in first_cols or "جمع فروش کل" in first_cols or "جمع کل فروش" in first_cols:
                    grand_total_row = row
                elif any(k in first_cols for k in ("جمع فروش", "جمع درآمد", "جمع")):
                    total_row = row

        chosen_total = grand_total_row or total_row
        if not chosen_total:
            continue

        rev_val = parse_number(chosen_total.get(rev_col))
        if rev_val is not None and rev_val > 0:
            if best_revenue_m_rial is None or rev_val > best_revenue_m_rial:
                best_revenue_m_rial = rev_val

                if prod_col is not None:
                    p_val = parse_number(chosen_total.get(prod_col))
                    # در بسیاری از گزارش‌های کدال سلول «جمع» برای ستون تولید خالی است؛ جمع سطرهای محصول را حساب کن
                    if p_val is None or p_val <= 0:
                        row_prods = []
                        for r in body_rows:
                            if r is chosen_total:
                                continue
                            first_txt = " ".join(r.get(c, "") for c in sorted(r.keys())[:3])
                            if "جمع" in first_txt:
                                continue
                            v = parse_number(r.get(prod_col))
                            if v is not None and v > 0:
                                row_prods.append(v)
                        if row_prods:
                            p_val = sum(row_prods)

                    if p_val is not None and p_val > 0:
                        prod_header = col_headers.get(prod_col, "") + " " + grid.get("table_title", "")
                        best_prod, best_prod_unit = detect_production_unit_and_scale(
                            p_val, unit_texts, prod_header
                        )

    if best_revenue_m_rial is None:
        return (None, None, None)

    revenue_billion_toman = round(best_revenue_m_rial / 10000.0, 1)
    return (revenue_billion_toman, best_prod, best_prod_unit)


def parse_income_statement(html: str) -> Tuple[Optional[float], Optional[float]]:
    """استخراج (درآمد عملیاتی به میلیارد تومان، سود یا زیان خالص به میلیارد تومان) از صورت سود و زیان ن-۱۰"""
    ds = extract_codal_datasource(html)
    if not ds:
        return (None, None)

    grids = build_table_grids(ds)
    revenue_m_rial: Optional[float] = None
    net_profit_m_rial: Optional[float] = None

    for grid in grids:
        body_rows = grid["body_rows"]
        if not body_rows:
            continue

        for row in body_rows:
            sorted_cols = sorted(row.keys())
            if len(sorted_cols) < 2:
                continue

            label = ""
            first_num: Optional[float] = None
            for col in sorted_cols:
                val = row.get(col, "")
                if not val:
                    continue
                if not label and not re.fullmatch(r"[\(\)\d,\.\-\s]+", val):
                    label = val
                    continue
                if label and first_num is None:
                    num = parse_number(val)
                    if num is not None:
                        first_num = num
                        break

            if not label or first_num is None:
                continue

            if revenue_m_rial is None and any(
                k in label
                for k in (
                    "درآمدهای عملیاتی",
                    "درآمد عملیاتی",
                    "جمع درآمدهای عملیاتی",
                    "جمع درآمدهای مشاع",
                    "فروش خالص",
                    "درآمد حاصل از فروش",
                    "درآمد تسهیلات",
                    "درآمد حق بیمه",
                    "درآمد سود سهام",
                    "جمع درآمدها",
                )
            ) and "سایر" not in label and "هزینه" not in label:
                revenue_m_rial = first_num

            if net_profit_m_rial is None and any(
                k in label
                for k in (
                    "سود (زیان) خالص",
                    "سود(زیان) خالص",
                    "سود خالص",
                    "زیان خالص",
                )
            ) and "سهم" not in label and "مالیات" not in label and "عملیات متوقف" not in label:
                net_profit_m_rial = first_num

        if revenue_m_rial is not None and net_profit_m_rial is not None:
            break

    rev_bt = round(revenue_m_rial / 10000.0, 1) if revenue_m_rial is not None else None
    profit_bt = round(net_profit_m_rial / 10000.0, 1) if net_profit_m_rial is not None else None
    return (rev_bt, profit_bt)


def fetch_global_codal_feed(
    pages: int = 20,
    search_delay: float = 4.5,
) -> Tuple[Dict[str, List[Dict[str, Any]]], Dict[str, List[Dict[str, Any]]]]:
    """
    دریافت دسته‌جمعی گزارش‌های ن-۳۰ و ن-۱۰ کل بازار از فید عمومی کدال (بدون فیلتر Symbol).
    هر صفحه ۲۰ گزارش از نمادهای مختلف برمی‌گرداند؛ با چند درخواست محدود صدها نماد همزمان پوشش داده می‌شوند
    و دیگر نیازی به BrsApi (خطای 402) یا هزاران درخواست تکی (خطای 429) نیست.
    """
    monthly_by_sym: Dict[str, List[Dict[str, Any]]] = {}
    interim_by_sym: Dict[str, List[Dict[str, Any]]] = {}

    def scan_code(letter_code: str, bucket: Dict[str, List[Dict[str, Any]]], label: str) -> None:
        print(f"📡 در حال دریافت لیست {label} کل بازار ({pages} صفحه با فاصله ایمن)...")
        for page in range(1, pages + 1):
            params = {
                "LetterCode": letter_code,
                "PageNumber": page,
                "Audited": "true",
                "NotAudited": "true",
                "Consolidatable": "true",
                "NotConsolidatable": "true",
                "Childs": "true",
                "Mains": "true",
                "search": "true",
            }
            url = "https://search.codal.ir/api/search/v2/q?" + urllib.parse.urlencode(params)
            try:
                data = json.loads(http_get(url, timeout=18, retries=1))
            except RateLimitError:
                print(f"   ⏸ کدال در صفحه {page} محدودیت 429 داد؛ با {len(bucket)} نماد جمع‌آوری‌شده تا اینجا ادامه می‌دهیم.")
                break
            except Exception as err:
                print(f"   ⚠️ خطا در صفحه {page}: {err}")
                break

            letters = data.get("Letters") or []
            if not letters:
                break

            for item in letters:
                sym = normalize_persian(item.get("Symbol") or "").replace(" ", "")
                if not sym or len(sym) < 2 or len(sym) > 15:
                    continue
                bucket.setdefault(sym, []).append(item)

            if page % 5 == 0 or page == pages:
                print(f"   • صفحه {page}/{pages} انجام شد ({len(bucket)} نماد تا الان)")

            if page < pages:
                time.sleep(search_delay)

    scan_code("ن-۳۰", monthly_by_sym, "گزارش‌های فعالیت ماهانه (ن-۳۰)")
    time.sleep(search_delay)
    scan_code("ن-۱۰", interim_by_sym, "صورت‌های مالی میاندوره‌ای (ن-۱۰)")

    return (monthly_by_sym, interim_by_sym)


def parse_letters_for_symbol(
    symbol: str,
    monthly_letters: List[Dict[str, Any]],
    interim_letters: List[Dict[str, Any]],
    months_limit: int = 6,
    quarters_limit: int = 4,
    delay: float = 1.0,
    debug: bool = False,
) -> Tuple[List[Dict[str, Any]], bool]:
    """استخراج ارقام نمودارهای ماهانه و فصلی از لیست اطلاعیه‌های یک نماد"""
    rows: List[Dict[str, Any]] = []
    had_partial_error = False

    if debug:
        print(f"    [DEBUG] تعداد ن-۳۰: {len(monthly_letters)} | تعداد ن-۱۰: {len(interim_letters)}")

    # ۱. استخراج گزارش‌های فعالیت ماهانه (ن-۳۰)
    by_month: Dict[Tuple[int, int], Dict[str, Any]] = {}
    for letter in monthly_letters:
        title = normalize_persian(letter.get("Title") or "")
        if "ماهانه" not in title:
            continue
        dt = extract_jalali_date(title)
        if not dt:
            continue
        key = (dt[0], dt[1])
        if key not in by_month:
            by_month[key] = letter

    selected_months = sorted(by_month.keys(), reverse=True)[:months_limit]
    selected_months.sort()

    monthly_records = []
    for idx, (year, month) in enumerate(selected_months, start=1):
        letter = by_month[(year, month)]
        rel_url = letter.get("Url") or ""
        if not rel_url:
            continue
        full_url = rel_url if rel_url.startswith("http") else f"https://codal.ir{rel_url}"
        try:
            time.sleep(delay)
            html = http_get(full_url, timeout=20, retries=2)
            rev, prod, prod_unit = parse_monthly_report(html)
            if debug:
                print(f"    [DEBUG ن-۳۰] {year}/{month:02d} -> فروش={rev}, تولید={prod} ({prod_unit})")
            if rev is not None:
                period_label = f"{JALALI_MONTHS[month]} {to_persian_digits(str(year))}"
                monthly_records.append({
                    "symbol": symbol,
                    "report_type": "monthly",
                    "period": period_label,
                    "revenue": rev,
                    "production": prod,
                    "production_unit": prod_unit,
                    "net_profit": None,
                    "sort_order": year * 100 + month,
                })
        except RateLimitError:
            raise
        except Exception as err:
            had_partial_error = True
            print(f"    [خطا در ن-۳۰ {symbol} {year}/{month:02d}]: {err}")

    rows.extend(monthly_records)

    # ۲. استخراج صورت‌های مالی میاندوره‌ای (ن-۱۰)
    by_period: Dict[Tuple[int, int, int], Dict[str, Any]] = {}
    for letter in interim_letters:
        title = normalize_persian(letter.get("Title") or "")
        if "تلفیقی" in title:
            continue
        m_len = re.search(r"دوره\s*(\d{1,2})\s*ماهه", title)
        dt = extract_jalali_date(title)
        if not m_len or not dt:
            continue
        period_months = int(m_len.group(1))
        if period_months not in (3, 6, 9, 12):
            continue
        key = (dt[0], dt[1], period_months)
        existing = by_period.get(key)
        is_audited = "حسابرسی شده" in title and "حسابرسی نشده" not in title
        if existing is None or (is_audited and not existing.get("_audited")):
            letter_copy = dict(letter)
            letter_copy["_audited"] = is_audited
            by_period[key] = letter_copy

    selected_periods = sorted(by_period.keys(), reverse=True)[: quarters_limit + 1]
    selected_periods.sort()

    raw_cum: List[Dict[str, Any]] = []
    for year, month, p_months in selected_periods:
        letter = by_period[(year, month, p_months)]
        rel_url = letter.get("Url") or ""
        if not rel_url:
            continue
        full_url = rel_url if rel_url.startswith("http") else f"https://codal.ir{rel_url}"
        sep = "&" if "?" in full_url else "?"
        income_url = f"{full_url}{sep}sheetId=1" if "sheetId=" not in full_url else full_url

        try:
            time.sleep(delay)
            html = http_get(income_url, timeout=20, retries=2)
            rev, net_profit = parse_income_statement(html)

            # اگر sheetId=1 صورت سود و زیان نبود، شماره دقیق شیت را از منوی صفحه پیدا کن
            if rev is None and net_profit is None:
                detected_sheet = find_income_sheet_id(html)
                if detected_sheet and detected_sheet != "1":
                    alt_url = re.sub(r"sheetId=\d+", f"sheetId={detected_sheet}", income_url)
                    time.sleep(delay)
                    html = http_get(alt_url, timeout=20, retries=2)
                    rev, net_profit = parse_income_statement(html)

            if debug:
                print(f"    [DEBUG ن-۱۰] {p_months}ماهه {year}/{month:02d} -> درآمد={rev}, سود={net_profit}")

            if rev is not None or net_profit is not None:
                raw_cum.append({
                    "year": year,
                    "month": month,
                    "p_months": p_months,
                    "revenue": rev,
                    "net_profit": net_profit,
                })
        except RateLimitError:
            raise
        except Exception as err:
            had_partial_error = True
            print(f"    [خطا در ن-۱۰ {symbol} {p_months}ماهه {year}/{month:02d}]: {err}")

    quarterly_records = []
    season_map = {3: "بهار", 6: "تابستان", 9: "پاییز", 12: "زمستان"}
    for i, cur in enumerate(raw_cum):
        rev = cur["revenue"]
        profit = cur["net_profit"]
        label = f"{to_persian_digits(str(cur['p_months']))}ماهه {JALALI_MONTHS[cur['month']]} {to_persian_digits(str(cur['year']))}"

        if cur["p_months"] == 3 and cur["month"] in season_map:
            label = f"{season_map[cur['month']]} {to_persian_digits(str(cur['year']))}"
        elif cur["p_months"] in (6, 9, 12) and i > 0:
            prev = raw_cum[i - 1]
            months_diff = (cur["year"] - prev["year"]) * 12 + (cur["month"] - prev["month"])
            if prev["p_months"] == cur["p_months"] - 3 and months_diff == 3:
                if rev is not None and prev["revenue"] is not None:
                    rev = round(rev - prev["revenue"], 1)
                if profit is not None and prev["net_profit"] is not None:
                    profit = round(profit - prev["net_profit"], 1)
                if cur["month"] in season_map:
                    label = f"{season_map[cur['month']]} {to_persian_digits(str(cur['year']))}"
                else:
                    q_num = cur["p_months"] // 3
                    label = f"فصل {to_persian_digits(str(q_num))} ({JALALI_MONTHS[cur['month']]} {to_persian_digits(str(cur['year']))})"

        quarterly_records.append({
            "symbol": symbol,
            "report_type": "quarterly",
            "period": label,
            "revenue": rev,
            "production": None,
            "production_unit": None,
            "net_profit": profit,
            "sort_order": cur["year"] * 10000 + cur["month"] * 100 + cur["p_months"],
        })

    for rec in quarterly_records[-quarters_limit:]:
        rows.append(rec)

    return (rows, not had_partial_error)


def fetch_symbol_financials(
    symbol: str,
    months_limit: int = 6,
    quarters_limit: int = 4,
    delay: float = 1.8,
    search_delay: float = 4.0,
    brs_key: Optional[str] = None,
    debug: bool = False,
) -> Tuple[List[Dict[str, Any]], bool]:
    """
    بازگرداندن (لیست ردیف‌های استخراج‌شده، آیا کل فرآیند بدون خطای شبکه کامل شد؟)
    """
    if brs_key:
        all_letters = fetch_letters_via_brsapi(brs_key, symbol, max_pages=2)
        monthly_letters = [
            x for x in all_letters
            if x.get("LetterCode") in ("ن-30", "ن-۳۰") or "گزارش فعالیت ماهانه" in normalize_persian(x.get("Title"))
        ]
        interim_letters = [
            x for x in all_letters
            if x.get("LetterCode") in ("ن-10", "ن-۱۰") or "اطلاعات و صورت" in normalize_persian(x.get("Title"))
        ]
    else:
        monthly_letters, interim_letters = fetch_letters_via_codal_search(symbol, delay=search_delay)

    return parse_letters_for_symbol(
        symbol=symbol,
        monthly_letters=monthly_letters,
        interim_letters=interim_letters,
        months_limit=months_limit,
        quarters_limit=quarters_limit,
        delay=delay,
        debug=debug,
    )


def check_supabase_access(supabase_url: str, supabase_key: str) -> Tuple[bool, str]:
    base = urllib.parse.urlsplit(supabase_url.strip())
    origin = f"{base.scheme}://{base.netloc}"
    warm_dns([base.netloc])
    headers: Dict[str, str] = {"apikey": supabase_key}
    if not supabase_key.startswith("sb_"):
        headers["Authorization"] = f"Bearer {supabase_key}"

    test_url = f"{origin}/rest/v1/financial_reports?select=symbol&limit=1"
    try:
        req = urllib.request.Request(test_url, headers=headers, method="GET")
        with urllib.request.urlopen(req, timeout=15):
            return (True, "")
    except urllib.error.HTTPError as err:
        body = err.read().decode("utf-8", errors="replace")
        return (False, f"HTTP {err.code}: {body}")
    except Exception as err:
        return (False, str(err))


def upload_to_supabase(
    supabase_url: str,
    supabase_key: str,
    symbol: str,
    rows: List[Dict[str, Any]],
) -> None:
    if not rows:
        return

    base = urllib.parse.urlsplit(supabase_url.strip())
    origin = f"{base.scheme}://{base.netloc}"
    is_new_sb_key = supabase_key.startswith("sb_")
    base_auth_headers: Dict[str, str] = {"apikey": supabase_key}
    if not is_new_sb_key:
        base_auth_headers["Authorization"] = f"Bearer {supabase_key}"

    headers = dict(base_auth_headers)
    headers["Content-Type"] = "application/json"
    headers["Prefer"] = "resolution=merge-duplicates,return=minimal"

    def send_upsert(row_list: List[Dict[str, Any]]) -> None:
        payload = json.dumps(row_list, ensure_ascii=False).encode("utf-8")
        req = urllib.request.Request(upsert_url, data=payload, headers=headers, method="POST")
        with urllib.request.urlopen(req, timeout=20):
            return

    upsert_url = f"{origin}/rest/v1/financial_reports?on_conflict=symbol,report_type,period"
    active_rows = rows

    try:
        send_upsert(active_rows)
        return
    except urllib.error.HTTPError as err:
        err_body = err.read().decode("utf-8", errors="replace")
        # سازگاری خودکار در صورتی که ستون production_unit هنوز در جدول Supabase اضافه نشده باشد
        if err.code == 400 and "production_unit" in err_body:
            active_rows = [{k: v for k, v in r.items() if k != "production_unit"} for r in rows]
            try:
                send_upsert(active_rows)
                return
            except urllib.error.HTTPError as err2:
                err = err2
                err_body = err2.read().decode("utf-8", errors="replace")

        if err.code == 400 and "on_conflict" in err_body:
            del_url = f"{origin}/rest/v1/financial_reports?symbol=eq.{urllib.parse.quote(symbol)}"
            del_req = urllib.request.Request(
                del_url,
                headers=base_auth_headers,
                method="DELETE",
            )
            with urllib.request.urlopen(del_req, timeout=20):
                pass
            ins_url = f"{origin}/rest/v1/financial_reports"
            ins_headers = dict(headers)
            ins_headers["Prefer"] = "return=minimal"
            ins_payload = json.dumps(active_rows, ensure_ascii=False).encode("utf-8")
            ins_req = urllib.request.Request(ins_url, data=ins_payload, headers=ins_headers, method="POST")
            with urllib.request.urlopen(ins_req, timeout=20):
                return
        raise RuntimeError(f"خطای Supabase ({err.code}): {err_body}")


def sql_literal(val: Any) -> str:
    if val is None:
        return "NULL"
    if isinstance(val, (int, float)):
        return str(val)
    escaped = str(val).replace("'", "''")
    return f"'{escaped}'"


def write_sql_file(sql_path: Path, all_rows: List[Dict[str, Any]], chunk_size: int = 500) -> int:
    # حذف ردیف‌های تکراری احتمالی با کلید یکسان برای جلوگیری از خطای ON CONFLICT در PostgreSQL
    dedup_map: Dict[Tuple[str, str, str], Dict[str, Any]] = {}
    for r in all_rows:
        dedup_map[(r["symbol"], r["report_type"], r["period"])] = r
    clean_rows = sorted(
        dedup_map.values(),
        key=lambda r: (r["symbol"], r["report_type"], int(r.get("sort_order") or 0)),
    )
    if not clean_rows:
        return 0

    blocks = [
        "-- فایل تولیدشده خودکار توسط scripts/sync_codal.py از داده‌های رسمی سامانه کدال\n"
        f"-- تعداد کل ردیف‌ها: {len(clean_rows)}\n"
        "ALTER TABLE public.financial_reports ADD COLUMN IF NOT EXISTS production_unit TEXT;"
    ]

    for start in range(0, len(clean_rows), chunk_size):
        batch = clean_rows[start : start + chunk_size]
        values = [
            f"  ({sql_literal(r['symbol'])}, {sql_literal(r['report_type'])}, "
            f"{sql_literal(r['period'])}, {sql_literal(r['revenue'])}, "
            f"{sql_literal(r['production'])}, {sql_literal(r.get('production_unit'))}, "
            f"{sql_literal(r['net_profit'])}, {int(r['sort_order'])})"
            for r in batch
        ]
        blocks.append(
            "INSERT INTO public.financial_reports (symbol, report_type, period, revenue, production, production_unit, net_profit, sort_order) VALUES\n"
            + ",\n".join(values)
            + "\nON CONFLICT (symbol, report_type, period) DO UPDATE SET\n"
            + "  revenue = EXCLUDED.revenue,\n"
            + "  production = EXCLUDED.production,\n"
            + "  production_unit = EXCLUDED.production_unit,\n"
            + "  net_profit = EXCLUDED.net_profit,\n"
            + "  sort_order = EXCLUDED.sort_order;"
        )

    sql_path.parent.mkdir(parents=True, exist_ok=True)
    sql_path.write_text("\n\n".join(blocks) + "\n", encoding="utf-8")
    return len(clean_rows)


def load_rows_cache() -> Dict[str, List[Dict[str, Any]]]:
    if ROWS_CACHE_FILE.exists():
        try:
            data = json.loads(ROWS_CACHE_FILE.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                return data
        except Exception:
            pass
    return {}


def save_rows_cache(cache: Dict[str, List[Dict[str, Any]]]) -> None:
    ROWS_CACHE_FILE.write_text(json.dumps(cache, ensure_ascii=False), encoding="utf-8")


def flatten_rows_cache(cache: Dict[str, List[Dict[str, Any]]]) -> List[Dict[str, Any]]:
    out: List[Dict[str, Any]] = []
    for sym_rows in cache.values():
        if isinstance(sym_rows, list):
            out.extend(sym_rows)
    return out


def load_env_file(path: Optional[str]) -> None:
    if not path:
        return
    p = Path(path)
    if not p.exists():
        return
    for line in p.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


def load_state() -> Dict[str, Any]:
    if STATE_FILE.exists():
        try:
            return json.loads(STATE_FILE.read_text(encoding="utf-8"))
        except Exception:
            pass
    return {"completed": []}


def save_state(state: Dict[str, Any]) -> None:
    STATE_FILE.write_text(json.dumps(state, ensure_ascii=False, indent=2), encoding="utf-8")


def main() -> int:
    parser = argparse.ArgumentParser(
        description="همگام‌سازی خودکار نمودارهای بنیادی تمام نمادها از سامانه کدال به Supabase"
    )
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--core", action="store_true", help="(پیشنهادی) ۱۲ نماد شاخص‌ساز اصلی سایت با ۶ ماه و ۴ فصل کامل")
    mode.add_argument("--top", action="store_true", help="همگام‌سازی ۳۰ نماد شاخص‌ساز و پرمعامله (۶ ماه و ۴ فصل کامل)")
    mode.add_argument("--feed", action="store_true", help="اسکن دسته‌جمعی کل بازار از فید کدال")
    mode.add_argument("--all", action="store_true", help="همگام‌سازی تمام نمادهای فعال بورس و فرابورس")
    mode.add_argument("--symbols", type=str, help="لیست دلخواه نمادها جداشده با کاما (مثلاً: فولاد,خودرو,شستا)")

    parser.add_argument("--supabase", action="store_true", help="ذخیره مستقیم در جدول financial_reports سوپابیس")
    parser.add_argument("--sql", type=str, help="مسیر ذخیره خروجی به صورت فایل SQL آماده")
    parser.add_argument("--pages", type=int, default=15, help="تعداد صفحات فید کدال در حالت --feed (هر صفحه ۲۰ گزارش، پیش‌فرض: 15)")
    parser.add_argument("--months", type=int, default=6, help="تعداد ماه‌های گزارش فعالیت ماهانه (پیش‌فرض: 6)")
    parser.add_argument("--quarters", type=int, default=4, help="تعداد فصل‌های صورت سود و زیان (پیش‌فرض: 4)")
    parser.add_argument("--delay", type=float, default=1.8, help="مکث بین خواندن صفحات گزارش به ثانیه (پیش‌فرض: 1.8)")
    parser.add_argument("--search-delay", type=float, default=4.0, help="مکث بین درخواست‌های جست‌وجوی کدال به ثانیه (پیش‌فرض: 4.0)")
    parser.add_argument("--use-brsapi", action="store_true", help="استفاده از BRSAPI_KEY (فقط برای پلن‌های اشتراکی BrsApi)")
    parser.add_argument("--resume", action="store_true", help="ادامه از آخرین نماد همگام‌سازی‌شده")
    parser.add_argument("--reset-state", action="store_true", help="پاک کردن حافظه resume و شروع مجدد")
    parser.add_argument("--debug", action="store_true", help="نمایش جزئیات استخراج هر گزارش")
    parser.add_argument("--env-file", type=str, default=".env", help="مسیر فایل .env اختیاری")

    args = parser.parse_args()
    load_env_file(args.env_file)

    if args.reset_state:
        if STATE_FILE.exists():
            STATE_FILE.unlink()
        if ROWS_CACHE_FILE.exists():
            ROWS_CACHE_FILE.unlink()
        print("🧹 حافظه resume و کش محلی پاک شد.")

    if not args.supabase and not args.sql:
        print("❌ لطفاً حداقل یکی از گزینه‌های --supabase یا --sql <file.sql> را مشخص کنید.")
        return 1

    supabase_url = os.environ.get("SUPABASE_URL", "").strip()
    supabase_key = (
        os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
        or os.environ.get("SUPABASE_ANON_KEY", "").strip()
    )
    brs_key = os.environ.get("BRSAPI_KEY", "").strip() if args.use_brsapi else None

    if args.supabase and (not supabase_url or not supabase_key):
        print("❌ برای آپلود مستقیم به Supabase باید متغیرهای SUPABASE_URL و SUPABASE_SERVICE_ROLE_KEY (یا SUPABASE_ANON_KEY) تنظیم شوند.")
        return 1

    if args.supabase:
        print("🔐 در حال بررسی دسترسی به جدول financial_reports در Supabase...")
        ok_supa, supa_err = check_supabase_access(supabase_url, supabase_key)
        if not ok_supa:
            print(f"❌ خطای دسترسی Supabase: {supa_err}")
            if "42501" in supa_err or "permission denied" in supa_err:
                print("💡 این سه خط را یک‌بار در Supabase SQL Editor اجرا کنید و دوباره تلاش کنید:")
                print("   GRANT SELECT, INSERT, UPDATE, DELETE ON public.financial_reports TO service_role;")
                print("   GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO service_role;")
                print("   GRANT SELECT ON public.financial_reports TO anon;")
            return 3
        print("✅ دسترسی Supabase تایید شد.")

    print("🔍 در حال بررسی اتصال به سامانه کدال (codal.ir)...")
    if not check_codal_connectivity():
        print("⚠️ اتصال به codal.ir برقرار نشد!")
        print("   لطفاً VPN را موقتاً خاموش کنید (IP ایران فعال باشد) و دوباره اسکریپت را اجرا کنید.")
        return 2

    print("✅ اتصال به کدال برقرار است.")

    rows_cache: Dict[str, List[Dict[str, Any]]] = load_rows_cache() if args.resume else {}
    state = load_state() if args.resume else {"completed": []}
    done_set = set(state.get("completed") or [])
    sql_path = Path(args.sql) if args.sql else None
    success_count = 0

    def flush_sql(silent: bool = False) -> None:
        if not sql_path:
            return
        total_rows = write_sql_file(sql_path, flatten_rows_cache(rows_cache))
        if not silent and total_rows > 0:
            print(f"💾 فایل SQL با {total_rows} ردیف ({len(rows_cache)} نماد) در {sql_path} ذخیره شد.")

    # حالت --feed: دریافت دسته‌جمعی گزارش‌های کل بازار بدون نیاز به BrsApi
    if args.feed:
        monthly_map, interim_map = fetch_global_codal_feed(pages=args.pages, search_delay=args.search_delay)
        all_syms = sorted(set(monthly_map.keys()) | set(interim_map.keys()))
        top_set = set(TOP_SYMBOLS)
        ordered_syms = [s for s in TOP_SYMBOLS if s in all_syms] + [s for s in all_syms if s not in top_set]
        queue = [s for s in ordered_syms if s not in done_set] if args.resume else ordered_syms

        print(f"🚀 شروع استخراج داده‌های {len(queue)} نماد کشف‌شده از فید کدال (کل بازار: {len(ordered_syms)})...")
        for i, sym in enumerate(queue, start=1):
            print(f"[{i}/{len(queue)}] نماد «{sym}» ...")
            try:
                rows, is_clean = parse_letters_for_symbol(
                    symbol=sym,
                    monthly_letters=monthly_map.get(sym, []),
                    interim_letters=interim_map.get(sym, []),
                    months_limit=args.months,
                    quarters_limit=args.quarters,
                    delay=args.delay,
                    debug=args.debug,
                )
                m_cnt = sum(1 for r in rows if r["report_type"] == "monthly")
                q_cnt = sum(1 for r in rows if r["report_type"] == "quarterly")
                if rows:
                    if args.supabase:
                        upload_to_supabase(supabase_url, supabase_key, sym, rows)
                    rows_cache[sym] = rows
                    save_rows_cache(rows_cache)
                    success_count += 1
                    status_msg = "ذخیره موفق در Supabase" if args.supabase else "استخراج موفق"
                    print(f"   ✅ {status_msg}: {m_cnt} ماهانه + {q_cnt} فصلی")
                    if sql_path and success_count % 5 == 0:
                        flush_sql(silent=True)
                else:
                    print("   ℹ️ گزارش قابل رسم در نمودار یافت نشد.")

                if args.resume and is_clean:
                    done_set.add(sym)
                    state["completed"] = sorted(done_set)
                    save_state(state)
            except RateLimitError:
                print("\n⏸ محدودیت موقت 429 از کدال؛ تمام داده‌های تا اینجا در فایل ذخیره شدند. می‌توانید بعداً با --resume ادامه دهید.")
                break
            except KeyboardInterrupt:
                print("\n⏸ عملیات متوقف شد؛ تمام داده‌های تا اینجا در فایل ذخیره شدند. برای ادامه دوباره با --resume اجرا کنید.")
                break
            except Exception as err:
                print(f"   ❌ خطا برای «{sym}»: {err}")

        flush_sql(silent=False)
        print(f"\n🎉 پایان عملیات! داده‌های بنیادی {success_count} نماد جدید پردازش شد (مجموع در کش: {len(rows_cache)} نماد).")
        return 0

    if args.core:
        symbols = CORE_SYMBOLS[:]
    elif args.top:
        symbols = TOP_SYMBOLS[:]
    elif args.symbols:
        symbols = [normalize_persian(s).replace(" ", "") for s in args.symbols.split(",") if s.strip()]
    else:
        print("📋 در حال دریافت لیست کامل نمادهای بورس تهران...")
        symbols = discover_all_symbols(brs_key=brs_key)

    queue = [s for s in symbols if s not in done_set]

    print(f"🚀 شروع استخراج داده‌های بنیادی برای {len(queue)} نماد (کل لیست: {len(symbols)})...")

    for i, sym in enumerate(queue, start=1):
        print(f"[{i}/{len(queue)}] نماد «{sym}» ...")
        try:
            rows, is_clean = fetch_symbol_financials(
                sym,
                months_limit=args.months,
                quarters_limit=args.quarters,
                delay=args.delay,
                search_delay=args.search_delay,
                brs_key=brs_key,
                debug=args.debug,
            )
            m_cnt = sum(1 for r in rows if r["report_type"] == "monthly")
            q_cnt = sum(1 for r in rows if r["report_type"] == "quarterly")

            if rows:
                if args.supabase:
                    upload_to_supabase(supabase_url, supabase_key, sym, rows)
                rows_cache[sym] = rows
                save_rows_cache(rows_cache)
                success_count += 1
                status_msg = "ذخیره موفق در Supabase" if args.supabase else "استخراج موفق"
                print(f"   ✅ {status_msg}: {m_cnt} ماهانه + {q_cnt} فصلی")
                if sql_path:
                    flush_sql(silent=True)
            else:
                print("   ℹ️ گزارش ن-۳۰ یا ن-۱۰ قابل استخراج یافت نشد.")

            if args.resume and is_clean:
                done_set.add(sym)
                state["completed"] = sorted(done_set)
                save_state(state)

            if i < len(queue):
                time.sleep(args.search_delay)
        except RateLimitError:
            print("\n⏸ سامانه کدال موقتاً محدودیت 429 اعمال کرد؛ تمام داده‌های تا اینجا در فایل ذخیره شدند.")
            print("💡 کافی است چند دقیقه صبر کنید (یا IP را عوض کنید) و همان دستور را با --resume ادامه دهید.")
            break
        except KeyboardInterrupt:
            print("\n⏸ عملیات متوقف شد؛ تمام داده‌های تا اینجا در فایل ذخیره شدند. برای ادامه با --resume اجرا کنید.")
            break
        except Exception as err:
            print(f"   ❌ خطا برای «{sym}»: {err}")

    flush_sql(silent=False)
    print(f"\n🎉 پایان عملیات! داده‌های بنیادی {success_count} نماد جدید پردازش شد (مجموع در کش: {len(rows_cache)} نماد).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
