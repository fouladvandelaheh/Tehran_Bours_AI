#!/usr/bin/env python3
"""
اسکریپت خودکار استخراج داده‌های بنیادی واقعی از سامانه کدال (codal.ir) و ذخیره در Supabase
- گزارش فعالیت ماهانه (ن-۳۰): فروش ماهانه (میلیارد تومان) و تولید ماهانه (هزار تن در صورت وجود)
- صورت سود و زیان فصلی (ن-۱۰): درآمد عملیاتی و سود (زیان) خالص (میلیارد تومان)

بدون نیاز به نصب پکیج خارجی (فقط کتابخانه استاندارد Python 3.9+).
توجه: به دلیل محدودیت IP سامانه کدال، هنگام اجرای این اسکریپت باید IP ایران فعال باشد (VPN خاموش).

نمونه اجرا:
  # تست روی نمادهای شاخص‌ساز و خروجی مستقیم به Supabase:
  SUPABASE_URL="https://xxx.supabase.co" SUPABASE_SERVICE_ROLE_KEY="xxx" \
    python3 scripts/sync_codal.py --top --supabase

  # همگام‌سازی تمام نمادهای بورس تهران (قابل توقف و ادامه با --resume):
  SUPABASE_URL="https://xxx.supabase.co" SUPABASE_SERVICE_ROLE_KEY="xxx" \
    python3 scripts/sync_codal.py --all --supabase --resume

  # یا ساخت فایل SQL آماده برای اجرا در Supabase SQL Editor:
  python3 scripts/sync_codal.py --top --sql scripts/codal_export.sql
"""

import argparse
import gzip
import json
import os
import re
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

TOP_SYMBOLS = [
    "فولاد", "فملی", "شستا", "خودرو", "خساپا", "شپنا", "شبندر", "شتران",
    "وبملت", "وتجارت", "وبصادر", "فارس", "نوری", "پارسان", "تاپیکو", "پارس",
    "کگل", "کچاد", "کگهر", "وغدیر", "اخابر", "همراه", "ذوب", "هرمز",
    "ارفع", "شگویا", "زاگرس", "بوعلی", "رمپنا", "میدکو",
]

STATE_FILE = Path(__file__).resolve().parent / ".codal_sync_state.json"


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
    retries: int = 4,
) -> str:
    req_headers = {
        "User-Agent": USER_AGENT,
        "Accept": "application/json, text/html, */*",
        "Accept-Encoding": "gzip",
        "Referer": "https://www.codal.ir/",
    }
    if headers:
        req_headers.update(headers)

    ctx = ssl.create_default_context()
    last_err: Optional[Exception] = None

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
            if attempt < retries:
                if err.code == 429:
                    wait_sec = 20 * (attempt + 1)
                    print(f"    ⏳ محدودیت موقت کدال (429)؛ مکث {wait_sec} ثانیه و تلاش مجدد...")
                    time.sleep(wait_sec)
                elif err.code >= 500:
                    time.sleep(3 * (attempt + 1))
                else:
                    break
        except Exception as err:
            last_err = err
            if attempt < retries:
                wait_sec = 4 * (attempt + 1)
                if "nodename" in str(err).lower() or "timed out" in str(err).lower():
                    print(f"    🌐 اختلال موقت شبکه/DNS؛ مکث {wait_sec} ثانیه و تلاش مجدد...")
                time.sleep(wait_sec)

    raise RuntimeError(f"خطا در دریافت {url}: {last_err}")


def check_codal_connectivity() -> bool:
    try:
        url = (
            "https://search.codal.ir/api/search/v2/q?"
            + urllib.parse.urlencode({"Symbol": "فولاد", "PageNumber": 1})
        )
        text = http_get(url, timeout=10, retries=0)
        data = json.loads(text)
        return isinstance(data, dict) and "Letters" in data
    except Exception:
        return False


def discover_all_symbols(brs_key: Optional[str] = None) -> List[str]:
    """دریافت لیست تمام نمادهای فعال بورس و فرابورس از کدال یا BrsApi"""
    symbols: List[str] = []
    seen = set()

    def add_sym(raw_sym: str) -> None:
        s = normalize_persian(raw_sym).replace(" ", "")
        if not s or len(s) < 2 or len(s) > 15:
            return
        # فیلتر کردن حق‌تقدم، اوراق، اختیار معامله و صندوق‌ها
        if re.search(r"\d+$", s):
            return
        if s.endswith("ح") and len(s) >= 4:
            return
        if any(s.startswith(prefix) for prefix in ("ض", "ط", "اخزا", "اراد", "افاد", "سخاب", "تسه", "گواهی")):
            return
        if s not in seen:
            seen.add(s)
            symbols.append(s)

    # ۱. اگر کلید BrsApi موجود باشد، لیست دقیق نمادهای تابلوی TSETMC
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

    # ۲. دریافت مستقیم لیست شرکت‌های ناشر از خود سامانه کدال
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


def extract_codal_datasource(html: str) -> Optional[Dict[str, Any]]:
    """استخراج دقیق شیء JSON از متغیر var datasource = {...} در صفحات گزارش کدال"""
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

            # ترکیب تمام سطرهای هدر برای هر ستون
            col_headers: Dict[int, str] = {}
            all_cols = set()
            for hr in header_rows:
                all_cols.update(hr.keys())
            for col in sorted(all_cols):
                parts = [hr.get(col, "") for hr in header_rows if hr.get(col, "")]
                # حذف تکرارهای پشت‌سرهم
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


def search_codal_letters(symbol: str, letter_code: str, page_limit: int = 2) -> List[Dict[str, Any]]:
    letters: List[Dict[str, Any]] = []
    for page in range(1, page_limit + 1):
        params = {
            "Symbol": symbol,
            "LetterCode": letter_code,
            "PageNumber": page,
            "Audited": "true",
            "NotAudited": "true",
            "Consolidatable": "true",
            "NotConsolidatable": "true",
            "Childs": "true",
            "Mains": "true",
        }
        url = "https://search.codal.ir/api/search/v2/q?" + urllib.parse.urlencode(params)
        data = json.loads(http_get(url, timeout=18))
        batch = data.get("Letters") or []
        if not batch:
            break
        letters.extend(batch)
        if page >= int(data.get("Page") or 1):
            break
    return letters


def extract_jalali_date(text: str) -> Optional[Tuple[int, int, int]]:
    s = normalize_persian(text)
    m = re.search(r"(13\d{2}|14\d{2})[/\-](\d{1,2})[/\-](\d{1,2})", s)
    if not m:
        return None
    y, mo, d = int(m.group(1)), int(m.group(2)), int(m.group(3))
    if 1 <= mo <= 12 and 1 <= d <= 31:
        return (y, mo, d)
    return None


def parse_monthly_report(html: str) -> Tuple[Optional[float], Optional[float]]:
    """
    استخراج (فروش ماهانه به میلیارد تومان، تولید ماهانه به هزار تن در صورت وجود) از گزارش ن-۳۰
    """
    ds = extract_codal_datasource(html)
    if not ds:
        return (None, None)

    grids = build_table_grids(ds)
    best_revenue_m_rial: Optional[float] = None
    best_prod: Optional[float] = None

    for grid in grids:
        col_headers = grid["col_headers"]
        body_rows = grid["body_rows"]
        if not body_rows:
            continue

        # پیدا کردن ستون مبلغ فروش یک‌ماهه و ستون مقدار تولید یک‌ماهه
        rev_candidates: List[Tuple[int, int]] = []
        prod_candidates: List[Tuple[int, int]] = []

        for col, h in col_headers.items():
            # رد کردن ستون‌های دوره مشابه سال قبل، تجمعی از ابتدای سال یا اصلاحات
            is_prev_year = any(k in h for k in ("سال قبل", "دوره مشابه", "سال گذشته", "مقایسه"))
            is_cumulative = any(k in h for k in ("از ابتدای سال", "تجمعی", "جمع از ابتدا", "دوره منتهی"))
            is_one_month = any(k in h for k in ("یک ماهه", "1 ماهه", "ماه جاری", "عملکرد ماه", "طی ماه", "در ماه"))

            if any(k in h for k in ("مبلغ فروش", "مبلغ درآمد", "درآمد حاصل", "فروش کل", "جمع فروش", "درآمد")):
                if "نرخ" in h or "درصد" in h or "تغییر" in h or "میانگین" in h:
                    continue
                score = 0
                if is_one_month:
                    score += 10
                if not is_cumulative:
                    score += 5
                if not is_prev_year:
                    score += 5
                if "مبلغ فروش" in h or "مبلغ درآمد" in h:
                    score += 3
                if score >= 10:
                    rev_candidates.append((score, col))

            if any(k in h for k in ("تعداد تولید", "مقدار تولید", "تولید")) and not any(
                k in h for k in ("فروش", "مبلغ", "نرخ", "موجودی", "درصد", "انحراف")
            ):
                score = 0
                if is_one_month:
                    score += 10
                if not is_cumulative:
                    score += 5
                if not is_prev_year:
                    score += 5
                if score >= 10:
                    prod_candidates.append((score, col))

        if not rev_candidates:
            continue

        rev_candidates.sort(key=lambda x: (-x[0], x[1]))
        rev_col = rev_candidates[0][1]
        prod_col = sorted(prod_candidates, key=lambda x: (-x[0], x[1]))[0][1] if prod_candidates else None

        # تشخیص واحد تولید از متن ردیف‌ها (تن، کیلوگرم، هزار تن)
        unit_texts = []
        total_row: Optional[Dict[int, str]] = None
        for row in body_rows:
            first_cols = " ".join(row.get(c, "") for c in sorted(row.keys())[:3])
            unit_texts.append(first_cols)
            if any(k in first_cols for k in ("جمع کل", "جمع فروش", "جمع درآمد", "جمع")):
                # ترجیح سطر «جمع کل» یا آخرین سطر «جمع» که مقدار فروش دارد
                if parse_number(row.get(rev_col)) is not None:
                    total_row = row

        if not total_row:
            continue

        rev_val = parse_number(total_row.get(rev_col))
        if rev_val is not None and rev_val > 0:
            if best_revenue_m_rial is None or rev_val > best_revenue_m_rial:
                best_revenue_m_rial = rev_val

                if prod_col is not None:
                    p_val = parse_number(total_row.get(prod_col))
                    if p_val is not None and p_val > 0:
                        joined_units = " ".join(unit_texts)
                        if "هزار تن" in joined_units:
                            best_prod = round(p_val, 2)
                        elif "کیلو" in joined_units and "تن" not in joined_units:
                            best_prod = round(p_val / 1_000_000.0, 2)
                        elif "تن" in joined_units:
                            best_prod = round(p_val / 1000.0, 2)
                        else:
                            # اگر واحد غیر وزنی (مثلاً دستگاه یا عدد) بود و عدد منطقی باشد
                            best_prod = round(p_val / 1000.0, 2) if p_val > 5000 else round(p_val, 2)

    if best_revenue_m_rial is None:
        return (None, None)

    # تبدیل میلیون ریال (واحد استاندارد کدال) به میلیارد تومان (تقسیم بر ۱۰٬۰۰۰)
    revenue_billion_toman = round(best_revenue_m_rial / 10000.0, 1)
    return (revenue_billion_toman, best_prod)


def parse_income_statement(html: str) -> Tuple[Optional[float], Optional[float]]:
    """
    استخراج (درآمد عملیاتی به میلیارد تومان، سود یا زیان خالص به میلیارد تومان) از صورت سود و زیان ن-۱۰
    """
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

        # در صورت سود و زیان کدال، ستون اول عنوان شرح است و اولین ستون عددی مربوط به دوره جاری است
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
                    "درآمد حق بیمه",
                    "درآمد سود سهام",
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


def fetch_symbol_financials(
    symbol: str,
    months_limit: int = 6,
    quarters_limit: int = 4,
    delay: float = 1.5,
) -> List[Dict[str, Any]]:
    rows: List[Dict[str, Any]] = []

    # ۱. استخراج گزارش‌های فعالیت ماهانه (ن-۳۰) — صفحه ۱ شامل ۲۰ اطلاعیه آخر است
    monthly_letters = search_codal_letters(symbol, "ن-۳۰", page_limit=1)
    by_month: Dict[Tuple[int, int], Dict[str, Any]] = {}

    for letter in monthly_letters:
        title = normalize_persian(letter.get("Title") or "")
        if "ماهانه" not in title:
            continue
        dt = extract_jalali_date(title)
        if not dt:
            continue
        key = (dt[0], dt[1])
        # اولین گزارش پیدا شده جدیدترین نسخه (از جمله اصلاحیه) است
        if key not in by_month:
            by_month[key] = letter

    selected_months = sorted(by_month.keys(), reverse=True)[:months_limit]
    selected_months.sort()  # مرتب‌سازی زمانی صعودی برای رسم نمودار

    monthly_records = []
    for idx, (year, month) in enumerate(selected_months, start=1):
        letter = by_month[(year, month)]
        rel_url = letter.get("Url") or ""
        if not rel_url:
            continue
        full_url = rel_url if rel_url.startswith("http") else f"https://codal.ir{rel_url}"
        try:
            time.sleep(delay)
            html = http_get(full_url, timeout=20)
            rev, prod = parse_monthly_report(html)
            if rev is not None:
                period_label = f"{JALALI_MONTHS[month]} {to_persian_digits(str(year))}"
                monthly_records.append({
                    "symbol": symbol,
                    "report_type": "monthly",
                    "period": period_label,
                    "revenue": rev,
                    "production": prod,
                    "net_profit": None,
                    "sort_order": idx,
                })
        except Exception as err:
            print(f"    [خطا در ن-۳۰ {symbol} {year}/{month:02d}]: {err}")

    rows.extend(monthly_records)

    # ۲. استخراج صورت‌های مالی میاندوره‌ای (ن-۱۰)
    time.sleep(delay)
    interim_letters = search_codal_letters(symbol, "ن-۱۰", page_limit=1)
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
        # اولویت با نسخه حسابرسی‌شده برای همان دوره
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
        # sheetId=1 در کدال مربوط به صورت سود و زیان است
        sep = "&" if "?" in full_url else "?"
        income_url = f"{full_url}{sep}sheetId=1" if "sheetId=" not in full_url else full_url

        try:
            time.sleep(delay)
            html = http_get(income_url, timeout=20)
            rev, net_profit = parse_income_statement(html)
            if rev is not None or net_profit is not None:
                raw_cum.append({
                    "year": year,
                    "month": month,
                    "p_months": p_months,
                    "revenue": rev,
                    "net_profit": net_profit,
                })
        except Exception as err:
            print(f"    [خطا در ن-۱۰ {symbol} {p_months}ماهه {year}/{month:02d}]: {err}")

    # محاسبه ارقام فصلی مستقل در صورت وجود دوره تجمعی قبلی در همان سال مالی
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
            # بررسی اینکه دوره قبلی دقیقاً ۳ ماه قبل از دوره فعلی در همان سال مالی باشد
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
            "net_profit": profit,
        })

    # حفظ آخرین N فصل با sort_order مرتب
    for idx, rec in enumerate(quarterly_records[-quarters_limit:], start=101):
        rec["sort_order"] = idx
        rows.append(rec)

    return rows


def check_supabase_access(supabase_url: str, supabase_key: str) -> Tuple[bool, str]:
    base = urllib.parse.urlsplit(supabase_url.strip())
    origin = f"{base.scheme}://{base.netloc}"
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

    payload = json.dumps(rows, ensure_ascii=False).encode("utf-8")
    upsert_url = f"{origin}/rest/v1/financial_reports?on_conflict=symbol,report_type,period"

    try:
        req = urllib.request.Request(upsert_url, data=payload, headers=headers, method="POST")
        with urllib.request.urlopen(req, timeout=20):
            return
    except urllib.error.HTTPError as err:
        err_body = err.read().decode("utf-8", errors="replace")
        # اگر کلید یکتا هنوز روی جدول ساخته نشده باشد، جایگزینی امن برای همان نماد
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
            ins_req = urllib.request.Request(ins_url, data=payload, headers=ins_headers, method="POST")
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


def write_sql_file(sql_path: Path, all_rows: List[Dict[str, Any]]) -> None:
    lines = [
        "-- فایل تولیدشده خودکار توسط scripts/sync_codal.py از داده‌های رسمی سامانه کدال",
        "INSERT INTO public.financial_reports (symbol, report_type, period, revenue, production, net_profit, sort_order) VALUES",
    ]
    values = []
    for r in all_rows:
        values.append(
            f"  ({sql_literal(r['symbol'])}, {sql_literal(r['report_type'])}, "
            f"{sql_literal(r['period'])}, {sql_literal(r['revenue'])}, "
            f"{sql_literal(r['production'])}, {sql_literal(r['net_profit'])}, {int(r['sort_order'])})"
        )
    lines.append(",\n".join(values))
    lines.append(
        "ON CONFLICT (symbol, report_type, period) DO UPDATE SET\n"
        "  revenue = EXCLUDED.revenue,\n"
        "  production = EXCLUDED.production,\n"
        "  net_profit = EXCLUDED.net_profit,\n"
        "  sort_order = EXCLUDED.sort_order;"
    )
    sql_path.parent.mkdir(parents=True, exist_ok=True)
    sql_path.write_text("\n".join(lines) + "\n", encoding="utf-8")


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
    mode.add_argument("--top", action="store_true", help="همگام‌سازی ۳۰ نماد شاخص‌ساز و پرمعامله")
    mode.add_argument("--all", action="store_true", help="همگام‌سازی تمام نمادهای فعال بورس و فرابورس")
    mode.add_argument("--symbols", type=str, help="لیست دلخواه نمادها جداشده با کاما (مثلاً: فولاد,خودرو,شستا)")

    parser.add_argument("--supabase", action="store_true", help="ذخیره مستقیم در جدول financial_reports سوپابیس")
    parser.add_argument("--sql", type=str, help="مسیر ذخیره خروجی به صورت فایل SQL آماده")
    parser.add_argument("--months", type=int, default=6, help="تعداد ماه‌های گزارش فعالیت ماهانه (پیش‌فرض: 6)")
    parser.add_argument("--quarters", type=int, default=4, help="تعداد فصل‌های صورت سود و زیان (پیش‌فرض: 4)")
    parser.add_argument("--delay", type=float, default=1.5, help="مکث بین درخواست‌ها به ثانیه برای جلوگیری از بلاک کدال (پیش‌فرض: 1.5)")
    parser.add_argument("--resume", action="store_true", help="ادامه از آخرین نماد همگام‌سازی‌شده")
    parser.add_argument("--env-file", type=str, default=".env", help="مسیر فایل .env اختیاری")

    args = parser.parse_args()
    load_env_file(args.env_file)

    if not args.supabase and not args.sql:
        print("❌ لطفاً حداقل یکی از گزینه‌های --supabase یا --sql <file.sql> را مشخص کنید.")
        return 1

    supabase_url = os.environ.get("SUPABASE_URL", "").strip()
    supabase_key = (
        os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
        or os.environ.get("SUPABASE_ANON_KEY", "").strip()
    )
    brs_key = os.environ.get("BRSAPI_KEY", "").strip() or None

    if args.supabase and (not supabase_url or not supabase_key):
        print("❌ برای آپلود مستقیم به Supabase باید متغیرهای SUPABASE_URL و SUPABASE_SERVICE_ROLE_KEY (یا SUPABASE_ANON_KEY) تنظیم شوند.")
        return 1

    if args.supabase:
        print("🔐 در حال بررسی دسترسی به جدول financial_reports در Supabase...")
        ok_supa, supa_err = check_supabase_access(supabase_url, supabase_key)
        if not ok_supa:
            print(f"❌ خطای دسترسی Supabase: {supa_err}")
            if "42501" in supa_err or "permission denied" in supa_err:
                print("💡 این دو خط را یک‌بار در Supabase SQL Editor اجرا کنید و دوباره تلاش کنید:")
                print("   GRANT SELECT, INSERT, UPDATE, DELETE ON public.financial_reports TO service_role;")
                print("   GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO service_role;")
            return 3
        print("✅ دسترسی Supabase تایید شد.")

    print("🔍 در حال بررسی اتصال به سامانه کدال (codal.ir)...")
    if not check_codal_connectivity():
        print("⚠️ اتصال به search.codal.ir برقرار نشد!")
        print("   لطفاً VPN را موقتاً خاموش کنید (IP ایران فعال باشد) و دوباره اسکریپت را اجرا کنید.")
        return 2

    print("✅ اتصال به کدال برقرار است.")

    if args.top:
        symbols = TOP_SYMBOLS[:]
    elif args.symbols:
        symbols = [normalize_persian(s).replace(" ", "") for s in args.symbols.split(",") if s.strip()]
    else:
        print("📋 در حال دریافت لیست کامل نمادهای بورس تهران...")
        symbols = discover_all_symbols(brs_key=brs_key)

    state = load_state() if args.resume else {"completed": []}
    done_set = set(state.get("completed") or [])
    queue = [s for s in symbols if s not in done_set]

    print(f"🚀 شروع استخراج داده‌های بنیادی برای {len(queue)} نماد (کل لیست: {len(symbols)})...")

    exported_rows: List[Dict[str, Any]] = []
    success_count = 0

    for i, sym in enumerate(queue, start=1):
        print(f"[{i}/{len(queue)}] نماد «{sym}» ...")
        try:
            rows = fetch_symbol_financials(
                sym,
                months_limit=args.months,
                quarters_limit=args.quarters,
                delay=args.delay,
            )
            m_cnt = sum(1 for r in rows if r["report_type"] == "monthly")
            q_cnt = sum(1 for r in rows if r["report_type"] == "quarterly")

            if rows:
                if args.supabase:
                    upload_to_supabase(supabase_url, supabase_key, sym, rows)
                exported_rows.extend(rows)
                success_count += 1
                print(f"   ✅ استخراج موفق: {m_cnt} ماهانه + {q_cnt} فصلی")
            else:
                print("   ℹ️ گزارش ن-۳۰ یا ن-۱۰ قابل استخراج یافت نشد.")

            if args.resume:
                done_set.add(sym)
                state["completed"] = sorted(done_set)
                save_state(state)
            if i < len(queue):
                time.sleep(args.delay)
        except KeyboardInterrupt:
            print("\n⏸ عملیات توسط کاربر متوقف شد. برای ادامه از همین نقطه با --resume اجرا کنید.")
            break
        except Exception as err:
            print(f"   ❌ خطا برای «{sym}»: {err}")

    if args.sql and exported_rows:
        sql_path = Path(args.sql)
        write_sql_file(sql_path, exported_rows)
        print(f"💾 فایل SQL با {len(exported_rows)} ردیف در {sql_path} ذخیره شد.")

    print(f"\n🎉 پایان عملیات! داده‌های بنیادی {success_count} نماد با موفقیت پردازش شد.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
