const LRM = '\u200E'; // برای نمایش صحیح علامت + و - کنار اعداد در متن راست‌به‌چپ تلگرام

// دکمه‌های شیشه‌ای پیش‌فرض (برای /start و نمادهای شاخص)
const DEFAULT_QUICK_SYMBOLS = [
  { symbol: 'فولاد', emoji: '⛏️' },
  { symbol: 'خودرو', emoji: '🚗' },
  { symbol: 'شستا', emoji: '🏢' },
  { symbol: 'فملی', emoji: '🟠' },
  { symbol: 'شپنا', emoji: '⛽' },
  { symbol: 'وبملت', emoji: '🏦' },
];

const FLAGSHIP_SYMBOLS = [
  ...DEFAULT_QUICK_SYMBOLS,
  { symbol: 'خساپا', emoji: '🚗' },
  { symbol: 'وتجارت', emoji: '🏦' },
  { symbol: 'عیار', emoji: '💰' },
];

// مقایسه‌های محبوب آماده برای راهنمای مقایسه
const POPULAR_COMPARISONS = [
  ['فولاد', 'فملی'],
  ['خودرو', 'خساپا'],
  ['شپنا', 'شبندر'],
  ['وبملت', 'وتجارت'],
  ['عیار', 'طلا'],
  ['اهرم', 'شتاب'],
];

// گروه‌های صنایع نزدیک برای زمانی که یک صنعت کمتر از ۳ نماد هم‌گروه داشته باشد
const RELATED_SECTOR_GROUPS = [
  ['مخابرات', 'اطلاعات و ارتباطات', 'رایانه'],
  ['فلزات اساسی', 'کانه', 'زغال سنگ', 'سایر معادن'],
  ['نفتی', 'محصولات شیمیایی', 'استخراج نفت'],
  ['بانک', 'بیمه', 'سرمایه', 'واسطه', 'مالی', 'چندرشته', 'چند رشته'],
  ['سیمان', 'انبوه', 'ساختمان', 'کاشی', 'غیرفلزی'],
  ['خودرو', 'ماشین', 'لاستیک و پلاستیک', 'محصولات فلزی', 'برقی'],
  ['غذایی', 'قند و شکر', 'زراعت'],
  ['دارویی', 'بهداشتی'],
  ['چوب', 'کاغذ', 'چاپ', 'منسوجات'],
  ['هتل', 'حمل'],
];

function normalizePersian(str) {
  return String(str || '')
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[أإآ]/g, 'ا')
    .replace(/[ۀة]/g, 'ه')
    .replace(/[\u200c\s]+/g, '')
    .trim();
}

function normalizeSector(str) {
  return String(str || '')
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[أإآ]/g, 'ا')
    .replace(/[ۀة]/g, 'ه')
    .replace(/[\u200c]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function toArabicVariant(str) {
  return String(str || '')
    .replace(/ی/g, 'ي')
    .replace(/ک/g, 'ك')
    .trim();
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function toNum(val, fallback = 0) {
  if (val === null || val === undefined || val === '') return fallback;
  const n = Number(String(val).replace(/,/g, '').trim());
  return Number.isFinite(n) ? n : fallback;
}

function toNullableNum(val) {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(String(val).replace(/,/g, '').trim());
  return Number.isFinite(n) ? n : null;
}

function getSymbolCode(item) {
  return String(item?.l18 || item?.symbol || '').trim();
}

function getCompanyName(item) {
  return String(item?.l30 || item?.name || '')
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .trim();
}

function getSectorId(item) {
  const id = item?.cs_id ?? item?.csecval ?? item?.sector_id ?? item?.sector_code;
  const s = id === null || id === undefined ? '' : String(id).trim();
  if (!s || s === '0') return '';
  return s;
}

function getSectorName(item) {
  const name = item?.cs ?? item?.sector_name ?? item?.sector ?? item?.group_name ?? '';
  return String(name).replace(/ي/g, 'ی').replace(/ك/g, 'ک').trim();
}

function isFundItem(item) {
  const isin = String(item?.isin || '').toUpperCase();
  const name = normalizeSector(item?.l30 || item?.name || '');
  const sector = normalizeSector(getSectorName(item));
  return isin.startsWith('IRT') || name.includes('صندوق') || sector.includes('صندوق');
}

function getFundSubtype(item) {
  const name = normalizeSector(item?.l30 || item?.name || '');
  if (/(طلا|سکه|شمش)/.test(name)) return 'gold';
  if (/(اهرمی|اهرم)/.test(name)) return 'leveraged';
  if (/(درآمد ثابت|درآمدثابت)/.test(name)) return 'fixed_income';
  if (/شاخصی/.test(name)) return 'index';
  if (/مختلط/.test(name)) return 'mixed';
  if (/(سهامی|در سهام)/.test(name)) return 'equity';
  return '';
}

function getSectorEmoji(sectorName, isFund = false) {
  const s = normalizeSector(sectorName);
  if (isFund || s.includes('صندوق')) return '💰';
  if (s.includes('خودرو')) return '🚗';
  if (s.includes('بانک')) return '🏦';
  if (s.includes('نفت') || s.includes('پالایش')) return '⛽';
  if (s.includes('شیمیایی') || s.includes('پتروشیمی')) return '🧪';
  if (s.includes('فلز') || s.includes('کانه') || s.includes('معدن') || s.includes('زغال')) return '⛏️';
  if (s.includes('دارو')) return '💊';
  if (s.includes('سیمان') || s.includes('ساختمان') || s.includes('انبوه') || s.includes('کاشی')) return '🏗️';
  if (s.includes('غذایی') || s.includes('قند') || s.includes('زراعت')) return '🌾';
  if (s.includes('مخابرات') || s.includes('ارتباطات') || s.includes('رایانه')) return '📡';
  if (s.includes('بیمه')) return '🛡️';
  if (s.includes('سرمایه گذاری') || s.includes('مالی') || s.includes('چندرشته') || s.includes('چند رشته')) return '🏢';
  if (s.includes('برق') || s.includes('نیروگاه') || s.includes('اب گرم')) return '⚡';
  if (s.includes('ماشین') || s.includes('محصولات فلزی')) return '⚙️';
  if (s.includes('حمل')) return '🚚';
  return '📊';
}

function isDerivativeOrDebt(item) {
  const isin = String(item?.isin || '').toUpperCase();
  const name = normalizeSector(item?.l30 || item?.name || '');
  return (
    isin.startsWith('IRB') ||
    isin.startsWith('IRO9') ||
    isin.startsWith('IROF') ||
    /(اختیار|تسهیلات مسکن|اسناد خزانه|اوراق|مرابحه|گواهی سپرده|سلف|تبعی)/.test(name)
  );
}

function isExcludedCandidate(
  item,
  targetIsFund,
  targetEndsWithDigit,
  targetIsDerivativeOrDebt,
  allNormSymbols
) {
  const rawSym = getSymbolCode(item);
  if (!rawSym) return true;
  if (Buffer.byteLength(rawSym, 'utf8') > 64) return true;

  const normSym = normalizePersian(rawSym);
  const isin = String(item?.isin || '').toUpperCase();
  const name = normalizeSector(item?.l30 || item?.name || '');

  // حذف حق تقدم‌ها
  if (
    isin.startsWith('IRR') ||
    name.includes('حق تقدم') ||
    /^ح\./.test(name) ||
    rawSym.includes('ح.') ||
    (rawSym.endsWith('ح') && normSym.length > 2 && allNormSymbols.has(normSym.slice(0, -1)))
  ) {
    return true;
  }

  // حذف نمادهای بلوکی/عمده/اوراق با رقم انتهایی مگر اینکه خود نماد هدف رقم انتهایی داشته باشد
  if (!targetEndsWithDigit && /[0-9۰-۹]$/.test(rawSym)) {
    return true;
  }

  // حذف اختیار معامله، اوراق، تسهیلات مسکن و گواهی‌ها
  if (!targetIsDerivativeOrDebt && isDerivativeOrDebt(item)) {
    return true;
  }

  // اگر نماد پرسیده‌شده سهم عادی است، صندوق‌ها را قاطی آن نکن
  if (!targetIsFund && isFundItem(item)) {
    return true;
  }

  return false;
}

function getPeerScore(item) {
  const tval = Math.max(0, toNum(item?.tval ?? item?.value));
  const tvol = Math.max(0, toNum(item?.tvol ?? item?.volume));
  const tno = Math.max(0, toNum(item?.tno ?? item?.count));
  const mvRaw = Math.max(0, toNum(item?.mv ?? item?.market_value));
  const z = Math.max(0, toNum(item?.z));
  const price = Math.max(0, toNum(item?.pc) || toNum(item?.pl) || toNum(item?.py));
  const mv = mvRaw > 0 ? mvRaw : z * price;

  return (
    Math.log10(tval + 1) * 0.6 +
    Math.log10(mv + 1) * 0.4 +
    Math.log10(tvol + 1) * 0.05 +
    Math.log10(tno + 1) * 0.05
  );
}

function findRelatedSectorKeywords(sectorName) {
  const norm = normalizeSector(sectorName);
  if (!norm) return [];
  const matchedGroup = RELATED_SECTOR_GROUPS.find((group) =>
    group.some((kw) => norm.includes(kw))
  );
  return matchedGroup || [];
}

function formatInt(num) {
  if (num === null || num === undefined || !Number.isFinite(num)) return '—';
  return Math.round(num).toLocaleString('en-US');
}

function formatFixed(num, digits = 2) {
  if (num === null || num === undefined || !Number.isFinite(num)) return '—';
  return Number(num).toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function formatPercent(pct) {
  if (pct === null || pct === undefined || !Number.isFinite(pct)) return '—';
  const sign = pct > 0 ? '+' : '';
  const icon = pct > 0.05 ? '🟢' : pct < -0.05 ? '🔴' : '⚪';
  return `${icon} ${LRM}${sign}${pct.toFixed(2)}%`;
}

function formatPercentCompact(pct) {
  if (pct === null || pct === undefined || !Number.isFinite(pct)) return '—';
  const sign = pct > 0 ? '+' : '';
  return `${LRM}${sign}${pct.toFixed(2)}%`;
}

function formatVolume(vol) {
  if (!Number.isFinite(vol) || vol <= 0) return '0';
  if (vol >= 1e9) return `${(vol / 1e9).toFixed(2)}B`;
  if (vol >= 1e6) return `${(vol / 1e6).toFixed(1)}M`;
  if (vol >= 1e3) return `${(vol / 1e3).toFixed(1)}K`;
  return formatInt(vol);
}

function formatRialsToToman(rials) {
  if (!Number.isFinite(rials) || rials <= 0) return '0';
  const bToman = rials / 1e10;
  if (bToman >= 1000) return `${formatFixed(bToman / 1000, 2)} همت`;
  if (bToman >= 1) return `${formatFixed(bToman, 1)} میلیارد تومان`;
  const mToman = rials / 1e7;
  if (mToman >= 1) return `${formatFixed(mToman, 0)} میلیون تومان`;
  return `${formatInt(rials / 10)} تومان`;
}

function formatSignedBToman(bToman) {
  if (bToman === null || bToman === undefined || !Number.isFinite(bToman)) return '—';
  const abs = Math.abs(bToman);
  const sign = bToman > 0 ? '+' : bToman < 0 ? '-' : '';
  if (abs >= 1000) return `${LRM}${sign}${formatFixed(abs / 1000, 2)} همت`;
  if (abs >= 0.1) return `${LRM}${sign}${formatFixed(abs, 1)} میلیارد ت`;
  const mToman = abs * 1000;
  if (mToman >= 1) return `${LRM}${sign}${formatFixed(mToman, 0)} میلیون ت`;
  return '0';
}

function makeCompareCallback(sym1, sym2) {
  const cb = `cmp:${sym1}|${sym2}`;
  return Buffer.byteLength(cb, 'utf8') <= 64 ? cb : null;
}

function makeActionCallback(action, sym) {
  const cb = `act:${action}:${sym}`;
  return Buffer.byteLength(cb, 'utf8') <= 64 ? cb : null;
}

// محاسبه دقیق کلیه شاخص‌های قیمتی و تابلوخوانی در کد
function computeStockMetrics(item) {
  const symbol = getSymbolCode(item);
  const name = getCompanyName(item);
  const sector = getSectorName(item);
  const isFund = isFundItem(item);

  const pl = toNum(item?.pl ?? item?.last_price);
  const pc = toNum(item?.pc ?? item?.close_price);
  const pf = toNum(item?.pf ?? item?.open_price);
  const py = toNum(item?.py ?? item?.yesterday_price);
  const pmin = toNum(item?.pmin ?? item?.min_price);
  const pmax = toNum(item?.pmax ?? item?.max_price);

  const rawPlp = toNullableNum(item?.plp);
  const rawPcp = toNullableNum(item?.pcp);
  const plp = rawPlp !== null ? rawPlp : py > 0 && pl > 0 ? ((pl - py) / py) * 100 : null;
  const pcp = rawPcp !== null ? rawPcp : py > 0 && pc > 0 ? ((pc - py) / py) * 100 : null;

  const tvol = Math.max(0, toNum(item?.tvol ?? item?.volume));
  const tval = Math.max(0, toNum(item?.tval ?? item?.value));
  const tno = Math.max(0, toNum(item?.tno ?? item?.count));

  const mvRaw = Math.max(0, toNum(item?.mv ?? item?.market_value));
  const z = Math.max(0, toNum(item?.z));
  const refClose = pc || pl || py;
  const mv = mvRaw > 0 ? mvRaw : z * refClose;

  const eps = toNullableNum(item?.eps);
  const peRaw = toNullableNum(item?.pe);
  const pe = peRaw !== null ? peRaw : eps && eps > 0 && refClose > 0 ? refClose / eps : null;

  const buyIVol = Math.max(
    0,
    toNum(item?.Buy_I_Volume ?? item?.buy_i_volume ?? item?.buy_i_vol ?? item?.bvol_i ?? item?.b_i_vol)
  );
  const buyNVol = Math.max(
    0,
    toNum(item?.Buy_N_Volume ?? item?.buy_n_volume ?? item?.buy_n_vol ?? item?.bvol_n ?? item?.b_n_vol)
  );
  const sellIVol = Math.max(
    0,
    toNum(item?.Sell_I_Volume ?? item?.sell_i_volume ?? item?.sell_i_vol ?? item?.svol_i ?? item?.s_i_vol)
  );
  const sellNVol = Math.max(
    0,
    toNum(item?.Sell_N_Volume ?? item?.sell_n_volume ?? item?.sell_n_vol ?? item?.svol_n ?? item?.s_n_vol)
  );
  const buyICount = Math.max(
    0,
    toNum(item?.Buy_CountI ?? item?.buy_count_i ?? item?.buy_i_count ?? item?.bcount_i ?? item?.b_i_count)
  );
  const buyNCount = Math.max(
    0,
    toNum(item?.Buy_CountN ?? item?.buy_count_n ?? item?.buy_n_count ?? item?.bcount_n ?? item?.b_n_count)
  );
  const sellICount = Math.max(
    0,
    toNum(item?.Sell_CountI ?? item?.sell_count_i ?? item?.sell_i_count ?? item?.scount_i ?? item?.s_i_count)
  );
  const sellNCount = Math.max(
    0,
    toNum(item?.Sell_CountN ?? item?.sell_count_n ?? item?.sell_n_count ?? item?.scount_n ?? item?.s_n_count)
  );

  const avgPrice = tvol > 0 && tval > 0 ? tval / tvol : refClose;
  const hasClientData = buyIVol > 0 || sellIVol > 0 || buyNVol > 0 || sellNVol > 0;

  const buyPerCapitaMToman =
    buyICount > 0 && avgPrice > 0 ? (buyIVol * avgPrice) / buyICount / 1e7 : null;
  const sellPerCapitaMToman =
    sellICount > 0 && avgPrice > 0 ? (sellIVol * avgPrice) / sellICount / 1e7 : null;
  const buyerPower =
    buyPerCapitaMToman !== null && sellPerCapitaMToman !== null && sellPerCapitaMToman > 0
      ? buyPerCapitaMToman / sellPerCapitaMToman
      : null;

  const netIndividualMoneyRials = hasClientData && avgPrice > 0 ? (buyIVol - sellIVol) * avgPrice : null;
  const netIndividualMoneyBToman =
    netIndividualMoneyRials !== null ? netIndividualMoneyRials / 1e10 : null;

  const totalBuyVol = buyIVol + buyNVol;
  const totalSellVol = sellIVol + sellNVol;
  const buyIPct = totalBuyVol > 0 ? (buyIVol / totalBuyVol) * 100 : null;
  const sellIPct = totalSellVol > 0 ? (sellIVol / totalSellVol) * 100 : null;

  return {
    symbol,
    name,
    sector,
    isFund,
    pl,
    pc,
    pf,
    py,
    pmin,
    pmax,
    plp,
    pcp,
    tvol,
    tval,
    tvalBToman: tval / 1e10,
    tno,
    mv,
    eps,
    pe,
    avgPrice,
    buyIVol,
    buyNVol,
    sellIVol,
    sellNVol,
    buyICount,
    buyNCount,
    sellICount,
    sellNCount,
    hasClientData,
    buyPerCapitaMToman,
    sellPerCapitaMToman,
    buyerPower,
    netIndividualMoneyRials,
    netIndividualMoneyBToman,
    buyIPct,
    sellIPct,
  };
}

function buildMetricsSummaryForAi(m) {
  return {
    symbol: m.symbol,
    name: m.name,
    sector: m.sector,
    lastPriceRial: m.pl,
    lastChangePct: m.plp !== null ? Number(m.plp.toFixed(2)) : null,
    closePriceRial: m.pc,
    closeChangePct: m.pcp !== null ? Number(m.pcp.toFixed(2)) : null,
    dayLowRial: m.pmin,
    dayHighRial: m.pmax,
    volumeShares: m.tvol,
    tradeValueBillionToman: Number(m.tvalBToman.toFixed(2)),
    tradeCount: m.tno,
    marketCapText: formatRialsToToman(m.mv),
    eps: m.eps,
    pe: m.pe !== null ? Number(m.pe.toFixed(2)) : null,
    individualBuyPerCapitaMillionToman:
      m.buyPerCapitaMToman !== null ? Number(m.buyPerCapitaMToman.toFixed(1)) : null,
    individualSellPerCapitaMillionToman:
      m.sellPerCapitaMToman !== null ? Number(m.sellPerCapitaMToman.toFixed(1)) : null,
    buyerPowerRatio: m.buyerPower !== null ? Number(m.buyerPower.toFixed(2)) : null,
    netIndividualMoneyBillionToman:
      m.netIndividualMoneyBToman !== null ? Number(m.netIndividualMoneyBToman.toFixed(2)) : null,
    individualBuySharePct: m.buyIPct !== null ? Number(m.buyIPct.toFixed(1)) : null,
    individualSellSharePct: m.sellIPct !== null ? Number(m.sellIPct.toFixed(1)) : null,
  };
}

function formatStockCard(m) {
  const emoji = getSectorEmoji(m.sector, m.isFund);
  const lines = [];

  lines.push(`${emoji} <b>${escapeHtml(m.symbol)}</b> (${escapeHtml(m.name)})`);
  if (m.sector) lines.push(`🏭 صنعت: ${escapeHtml(m.sector)}`);

  lines.push('');
  lines.push('💰 <b>قیمت‌ها (ریال):</b>');
  lines.push(`• آخرین معامله: <b>${formatInt(m.pl)}</b> (${formatPercent(m.plp)})`);
  lines.push(`• قیمت پایانی: <b>${formatInt(m.pc)}</b> (${formatPercent(m.pcp)})`);
  if (m.pmin > 0 && m.pmax > 0) {
    lines.push(`• بازه روز: ${formatInt(m.pmin)} تا ${formatInt(m.pmax)}`);
  }

  lines.push('');
  lines.push('📈 <b>تابلوخوانی دقیق امروز:</b>');
  lines.push(`• حجم و ارزش: ${formatVolume(m.tvol)} سهم | <b>${formatRialsToToman(m.tval)}</b>`);

  if (m.buyPerCapitaMToman !== null || m.sellPerCapitaMToman !== null) {
    const buyStr = m.buyPerCapitaMToman !== null ? formatFixed(m.buyPerCapitaMToman, 1) : '—';
    const sellStr = m.sellPerCapitaMToman !== null ? formatFixed(m.sellPerCapitaMToman, 1) : '—';
    lines.push(`• سرانه خرید / فروش حقیقی: <b>${buyStr}</b> / <b>${sellStr}</b> میلیون ت`);
  }

  if (m.buyerPower !== null) {
    const bpIcon = m.buyerPower >= 1.15 ? '🟢' : m.buyerPower <= 0.85 ? '🔴' : '⚪';
    lines.push(`• قدرت خریدار حقیقی: <b>${formatFixed(m.buyerPower, 2)}</b> ${bpIcon}`);
  }

  if (m.netIndividualMoneyBToman !== null) {
    const flowLabel =
      m.netIndividualMoneyBToman > 0.05
        ? 'ورود پول 🟢'
        : m.netIndividualMoneyBToman < -0.05
        ? 'خروج پول 🔴'
        : 'متعادل ⚪';
    lines.push(
      `• برآیند پول حقیقی: <b>${formatSignedBToman(m.netIndividualMoneyBToman)}</b> (${flowLabel})`
    );
  }

  if (m.buyIPct !== null && m.sellIPct !== null) {
    lines.push(
      `• سهم حقیقی (خرید / فروش): ${formatFixed(m.buyIPct, 0)}% / ${formatFixed(m.sellIPct, 0)}%`
    );
  }

  const extra = [];
  if (m.mv > 0) extra.push(`ارزش بازار: ${formatRialsToToman(m.mv)}`);
  if (m.pe !== null && m.pe > 0) extra.push(`P/E: ${formatFixed(m.pe, 1)}`);
  if (extra.length > 0) lines.push(`• ${extra.join(' | ')}`);

  return lines.join('\n');
}

function formatComparisonCard(m1, m2) {
  const s1 = escapeHtml(m1.symbol);
  const s2 = escapeHtml(m2.symbol);
  const lines = [];

  lines.push(`⚔️ <b>مقایسه لحظه‌ای ${s1} و ${s2}</b>`);
  if (m1.sector && m2.sector && normalizeSector(m1.sector) === normalizeSector(m2.sector)) {
    lines.push(`🏭 صنعت مشترک: ${escapeHtml(m1.sector)}`);
  } else {
    if (m1.sector) lines.push(`• ${s1}: ${escapeHtml(m1.sector)}`);
    if (m2.sector) lines.push(`• ${s2}: ${escapeHtml(m2.sector)}`);
  }

  lines.push('');
  lines.push('💰 <b>آخرین معامله (ریال):</b>');
  lines.push(`• ${s1}: <b>${formatInt(m1.pl)}</b> (${formatPercent(m1.plp)})`);
  lines.push(`• ${s2}: <b>${formatInt(m2.pl)}</b> (${formatPercent(m2.plp)})`);

  lines.push('');
  lines.push('📊 <b>ارزش معاملات امروز:</b>');
  lines.push(`• ${s1}: <b>${formatRialsToToman(m1.tval)}</b> (${formatVolume(m1.tvol)} سهم)`);
  lines.push(`• ${s2}: <b>${formatRialsToToman(m2.tval)}</b> (${formatVolume(m2.tvol)} سهم)`);

  lines.push('');
  lines.push('🧠 <b>تابلوخوانی و جریان پول حقیقی:</b>');
  const bp1 = m1.buyerPower !== null ? formatFixed(m1.buyerPower, 2) : '—';
  const bp2 = m2.buyerPower !== null ? formatFixed(m2.buyerPower, 2) : '—';
  const cap1 = m1.buyPerCapitaMToman !== null ? `${formatFixed(m1.buyPerCapitaMToman, 1)}م` : '—';
  const cap2 = m2.buyPerCapitaMToman !== null ? `${formatFixed(m2.buyPerCapitaMToman, 1)}م` : '—';
  lines.push(
    `• ${s1}: قدرت <b>${bp1}</b> | سرانه خ ${cap1} | پول <b>${formatSignedBToman(m1.netIndividualMoneyBToman)}</b>`
  );
  lines.push(
    `• ${s2}: قدرت <b>${bp2}</b> | سرانه خ ${cap2} | پول <b>${formatSignedBToman(m2.netIndividualMoneyBToman)}</b>`
  );

  lines.push('');
  lines.push('🏢 <b>ارزش بازار و P/E:</b>');
  const pe1 = m1.pe !== null && m1.pe > 0 ? formatFixed(m1.pe, 1) : '—';
  const pe2 = m2.pe !== null && m2.pe > 0 ? formatFixed(m2.pe, 1) : '—';
  lines.push(`• ${s1}: ${formatRialsToToman(m1.mv)} | P/E: <b>${pe1}</b>`);
  lines.push(`• ${s2}: ${formatRialsToToman(m2.mv)} | P/E: <b>${pe2}</b>`);

  return lines.join('\n');
}

function formatCodalMessage(symbol, companyName, list) {
  const safeSym = escapeHtml(symbol);
  const safeName = companyName ? ` (${escapeHtml(companyName)})` : '';
  const searchLink = `https://codal.ir/ReportList.aspx?search&Symbol=${encodeURIComponent(symbol)}`;

  const lines = [`📰 <b>آخرین اطلاعیه‌های کدال ${safeSym}</b>${safeName}`, ''];

  if (!list || list.length === 0) {
    lines.push('اطلاعیه جدیدی از سرویس کدال دریافت نشد.');
    lines.push(`🔗 <a href="${searchLink}">مشاهده مستقیم صفحه کدال ${safeSym}</a>`);
    return lines.join('\n');
  }

  list.forEach((item, idx) => {
    const datePart = [item.date, item.time].filter(Boolean).join(' ');
    const titleSafe = escapeHtml(item.title || 'اطلاعیه کدال');
    const titleHtml =
      item.link && /^https?:\/\//i.test(item.link)
        ? `<a href="${escapeHtml(item.link)}">${titleSafe}</a>`
        : titleSafe;
    lines.push(`${idx + 1}. ${titleHtml}`);
    if (datePart) lines.push(`   🕒 <i>${escapeHtml(datePart)}</i>`);
  });

  lines.push('');
  lines.push(`🔗 <a href="${searchLink}">مشاهده همه اطلاعیه‌ها در کدال</a>`);
  return lines.join('\n');
}

function formatFinancialsMessage(symbol, companyName, data) {
  const safeSym = escapeHtml(symbol);
  const safeName = companyName ? ` (${escapeHtml(companyName)})` : '';
  const searchLink = `https://codal.ir/ReportList.aspx?search&Symbol=${encodeURIComponent(symbol)}`;

  const lines = [`📑 <b>گزارش بنیادی و مالی ${safeSym}</b>${safeName}`, ''];

  if (!data?.configured) {
    lines.push('اتصال به دیتابیس گزارش‌های مالی (Supabase) فعال نیست.');
    lines.push(`🔗 <a href="${searchLink}">مشاهده صورت‌های مالی در کدال</a>`);
    return lines.join('\n');
  }

  const monthly = (data.monthly || []).slice(-4);
  const quarterly = (data.quarterly || []).slice(-4);

  if (monthly.length === 0 && quarterly.length === 0) {
    lines.push(`برای نماد <b>${safeSym}</b> هنوز گزارش مالی در دیتابیس ثبت نشده است.`);
    lines.push(`🔗 <a href="${searchLink}">مشاهده مستقیم گزارش‌ها در کدال</a>`);
    return lines.join('\n');
  }

  if (monthly.length > 0) {
    lines.push('📆 <b>فروش ماهانه (میلیارد تومان):</b>');
    monthly.forEach((r) => {
      const rev = r.revenue !== null ? `<b>${formatFixed(r.revenue, 1)}</b>` : '—';
      const prod =
        r.production !== null && r.production > 0
          ? ` | تولید: ${formatFixed(r.production, 1)} هزار تن`
          : '';
      lines.push(`• ${escapeHtml(r.period)}: ${rev}${prod}`);
    });

    if (monthly.length >= 2) {
      const prev = monthly[monthly.length - 2].revenue;
      const curr = monthly[monthly.length - 1].revenue;
      if (prev && prev > 0 && curr !== null) {
        const mom = ((curr - prev) / prev) * 100;
        lines.push(`📈 تغییر ماه آخر نسبت به ماه قبل: <b>${formatPercent(mom)}</b>`);
      }
    }
  }

  if (quarterly.length > 0) {
    if (monthly.length > 0) lines.push('');
    lines.push('📊 <b>عملکرد فصلی (میلیارد تومان):</b>');
    quarterly.forEach((r) => {
      const parts = [];
      if (r.revenue !== null) parts.push(`درآمد: <b>${formatFixed(r.revenue, 1)}</b>`);
      if (r.net_profit !== null) parts.push(`سود خالص: <b>${formatFixed(r.net_profit, 1)}</b>`);
      if (r.revenue && r.revenue > 0 && r.net_profit !== null) {
        const margin = (r.net_profit / r.revenue) * 100;
        parts.push(`حاشیه: ${formatFixed(margin, 0)}%`);
      }
      lines.push(`• ${escapeHtml(r.period)}: ${parts.join(' | ') || '—'}`);
    });
  }

  lines.push('');
  lines.push('⚠️ <i>اعداد برگرفته از گزارش‌های ثبت‌شده کدال در دیتابیس پروژه است.</i>');
  return lines.join('\n');
}

// محاسبه شاخص‌های تکنیکال واقعی (RSI 14، SMA20/50، حمایت/مقاومت، بازدهی و نسبت حجم)
function computeTechnicalIndicators(rows, currentMetrics = null) {
  if (!Array.isArray(rows) || rows.length < 5) return null;

  const closes = rows.map((r) => r.close).filter((v) => Number.isFinite(v) && v > 0);
  if (closes.length < 5) return null;

  const latestRow = rows[rows.length - 1];
  const lastPrice = (currentMetrics && (currentMetrics.pl || currentMetrics.pc)) || latestRow.close;

  function calcReturn(daysBack) {
    if (closes.length <= daysBack) return null;
    const base = closes[closes.length - 1 - daysBack];
    if (!base || base <= 0) return null;
    return ((lastPrice - base) / base) * 100;
  }

  function calcSma(period) {
    if (closes.length < period) return null;
    const slice = closes.slice(-period);
    const sum = slice.reduce((a, b) => a + b, 0);
    return sum / period;
  }

  // RSI 14 با هموارسازی استاندارد Wilder
  let rsi14 = null;
  if (closes.length >= 15) {
    const period = 14;
    let gainSum = 0;
    let lossSum = 0;
    for (let i = 1; i <= period; i++) {
      const diff = closes[i] - closes[i - 1];
      if (diff >= 0) gainSum += diff;
      else lossSum += -diff;
    }
    let avgGain = gainSum / period;
    let avgLoss = lossSum / period;

    for (let i = period + 1; i < closes.length; i++) {
      const diff = closes[i] - closes[i - 1];
      const gain = diff > 0 ? diff : 0;
      const loss = diff < 0 ? -diff : 0;
      avgGain = (avgGain * (period - 1) + gain) / period;
      avgLoss = (avgLoss * (period - 1) + loss) / period;
    }

    if (avgLoss === 0) rsi14 = avgGain === 0 ? 50 : 100;
    else {
      const rs = avgGain / avgLoss;
      rsi14 = 100 - 100 / (1 + rs);
    }
  }

  const sma20 = calcSma(20);
  const sma50 = calcSma(50);

  const recent30 = rows.slice(-30);
  const support30 = Math.min(...recent30.map((r) => r.low || r.close));
  const resistance30 = Math.max(...recent30.map((r) => r.high || r.close));
  const distToSupportPct = support30 > 0 ? ((lastPrice - support30) / support30) * 100 : null;
  const distToResistancePct =
    lastPrice > 0 && resistance30 > 0 ? ((resistance30 - lastPrice) / lastPrice) * 100 : null;

  // میانگین حجم ۲۰ روز معاملاتی اخیر
  const volRows = rows.slice(-20).map((r) => r.volume).filter((v) => Number.isFinite(v) && v > 0);
  const avgVol20 = volRows.length > 0 ? volRows.reduce((a, b) => a + b, 0) / volRows.length : null;
  const todayVol = (currentMetrics && currentMetrics.tvol) || latestRow.volume || 0;
  const volRatio = avgVol20 && avgVol20 > 0 && todayVol > 0 ? todayVol / avgVol20 : null;

  let trend = 'رنج و متعادل ↔️';
  if (sma20 && sma50) {
    if (lastPrice > sma20 && sma20 > sma50) trend = 'صعودی 📈';
    else if (lastPrice < sma20 && sma20 < sma50) trend = 'نزولی 📉';
    else if (lastPrice > sma20) trend = 'متمایل به صعود ↗️';
    else if (lastPrice < sma20) trend = 'متمایل به نزول ↘️';
  } else if (sma20) {
    trend = lastPrice >= sma20 ? 'بالای میانگین ۲۰ روزه ↗️' : 'زیر میانگین ۲۰ روزه ↘️';
  }

  return {
    daysCount: rows.length,
    lastPrice,
    ret7: calcReturn(7),
    ret30: calcReturn(Math.min(30, closes.length - 1)),
    ret60: closes.length > 60 ? calcReturn(60) : null,
    rsi14,
    sma20,
    sma50,
    support30,
    resistance30,
    distToSupportPct,
    distToResistancePct,
    avgVol20,
    volRatio,
    trend,
  };
}

function formatTechnicalMessage(symbol, companyName, tech, aiNote = null) {
  const safeSym = escapeHtml(symbol);
  const safeName = companyName ? ` (${escapeHtml(companyName)})` : '';
  const lines = [`📈 <b>تحلیل تکنیکال ${safeSym}</b>${safeName}`, ''];

  if (!tech) {
    lines.push('سابقه قیمتی کافی برای محاسبه اندیکاتورهای تکنیکال این نماد در دسترس نیست.');
    return lines.join('\n');
  }

  lines.push(`🧭 <b>روند کلی:</b> ${tech.trend}`);
  lines.push(`💰 <b>قیمت فعلی:</b> <b>${formatInt(tech.lastPrice)}</b> ریال`);

  lines.push('');
  lines.push('⏱️ <b>بازدهی دوره‌ای:</b>');
  const rets = [];
  if (tech.ret7 !== null) rets.push(`۷ روز: ${formatPercent(tech.ret7)}`);
  if (tech.ret30 !== null) rets.push(`۳۰ روز: ${formatPercent(tech.ret30)}`);
  if (tech.ret60 !== null) rets.push(`۶۰ روز: ${formatPercent(tech.ret60)}`);
  lines.push(`• ${rets.join(' | ') || '—'}`);

  lines.push('');
  lines.push('📐 <b>اندیکاتورها و میانگین‌ها:</b>');
  if (tech.rsi14 !== null) {
    const rsiTag =
      tech.rsi14 >= 70
        ? 'اشباع خرید 🔴'
        : tech.rsi14 <= 30
        ? 'اشباع فروش 🟢'
        : 'محدوده تعادل ⚪';
    lines.push(`• RSI (14): <b>${formatFixed(tech.rsi14, 1)}</b> (${rsiTag})`);
  }
  if (tech.sma20 !== null) {
    const pos20 = tech.lastPrice >= tech.sma20 ? 'بالای میانگین 🟢' : 'زیر میانگین 🔴';
    lines.push(`• میانگین ۲۰ روزه (SMA20): <b>${formatInt(tech.sma20)}</b> (${pos20})`);
  }
  if (tech.sma50 !== null) {
    const pos50 = tech.lastPrice >= tech.sma50 ? 'بالای میانگین 🟢' : 'زیر میانگین 🔴';
    lines.push(`• میانگین ۵۰ روزه (SMA50): <b>${formatInt(tech.sma50)}</b> (${pos50})`);
  }

  lines.push('');
  lines.push('🧱 <b>حمایت و مقاومت ۳۰ روزه:</b>');
  const supDist =
    tech.distToSupportPct !== null ? ` (فاصله: ${formatFixed(tech.distToSupportPct, 1)}%)` : '';
  const resDist =
    tech.distToResistancePct !== null ? ` (فاصله: ${formatFixed(tech.distToResistancePct, 1)}%)` : '';
  lines.push(`• حمایت: <b>${formatInt(tech.support30)}</b> ریال${supDist}`);
  lines.push(`• مقاومت: <b>${formatInt(tech.resistance30)}</b> ریال${resDist}`);

  if (tech.volRatio !== null) {
    const volTag = tech.volRatio >= 1.8 ? '🔥 حجم بالا/مشکوک' : tech.volRatio >= 1.2 ? '🟢 بالاتر از میانگین' : '⚪ عادی';
    lines.push(
      `• حجم امروز به میانگین ۲۰ روزه: <b>${formatFixed(tech.volRatio, 2)} برابر</b> (${volTag})`
    );
  }

  if (aiNote) {
    lines.push('');
    lines.push(`🤖 <b>تفسیر تکنیکال:</b>\n${escapeHtml(aiNote)}`);
  }

  lines.push('');
  lines.push('⚠️ <i>این تحلیل صرفاً آموزشی است و سیگنال خرید یا فروش محسوب نمی‌شود.</i>');
  return lines.join('\n');
}

// ساخت URL نمودار تصویری تمیز برای ارسال مستقیم با sendPhoto در تلگرام (QuickChart)
function buildPriceChartUrl(rows, maxDays = 30) {
  if (!Array.isArray(rows) || rows.length < 3) return null;
  const fullCloses = rows.map((r) => r.close);
  const slice = rows.slice(-maxDays);
  const startIdx = rows.length - slice.length;

  const labels = slice.map((r) => {
    const parts = String(r.date || '').split('/');
    return parts.length === 3 ? `${parts[1]}/${parts[2]}` : String(r.date || '').slice(-5);
  });
  const prices = slice.map((r) => Math.round(r.close));
  const isUp = prices[prices.length - 1] >= prices[0];
  const lineColor = isUp ? '#34d399' : '#f87171';
  const fillColor = isUp ? 'rgba(52,211,153,0.18)' : 'rgba(248,113,113,0.18)';

  const datasets = [
    {
      label: 'Close (Rial)',
      data: prices,
      borderColor: lineColor,
      backgroundColor: fillColor,
      fill: true,
      borderWidth: 2.5,
      pointRadius: 2,
      tension: 0.25,
    },
  ];

  // افزودن خط SMA20 در صورت وجود دیتای کافی
  if (rows.length >= 20) {
    const smaData = slice.map((_, idx) => {
      const globalIdx = startIdx + idx;
      if (globalIdx < 19) return null;
      let sum = 0;
      for (let k = globalIdx - 19; k <= globalIdx; k++) sum += fullCloses[k];
      return Math.round(sum / 20);
    });
    if (smaData.some((v) => v !== null)) {
      datasets.push({
        label: 'SMA 20',
        data: smaData,
        borderColor: '#fbbf24',
        borderWidth: 1.8,
        borderDash: [5, 4],
        fill: false,
        pointRadius: 0,
        tension: 0.2,
      });
    }
  }

  const chartConfig = {
    type: 'line',
    data: { labels, datasets },
    options: {
      legend: { labels: { fontColor: '#e2e8f0', fontSize: 12 } },
      scales: {
        xAxes: [{ ticks: { fontColor: '#94a3b8', maxTicksLimit: 8 }, gridLines: { color: 'rgba(148,163,184,0.1)' } }],
        yAxes: [{ ticks: { fontColor: '#cbd5e1' }, gridLines: { color: 'rgba(148,163,184,0.14)' } }],
      },
    },
  };

  return (
    'https://quickchart.io/chart?width=800&height=420&backgroundColor=%230f172a&c=' +
    encodeURIComponent(JSON.stringify(chartConfig))
  );
}

// ساخت URL نمودار فروش ماهانه در صورت نبود تاریخچه قیمت
function buildMonthlySalesChartUrl(monthlyRows) {
  if (!Array.isArray(monthlyRows) || monthlyRows.length < 2) return null;
  const slice = monthlyRows.slice(-8);
  const labels = slice.map((_, idx) => `M${idx + 1}`);
  const values = slice.map((r) => (r.revenue !== null ? Number(r.revenue.toFixed(1)) : 0));

  const chartConfig = {
    type: 'bar',
    data: {
      labels,
      datasets: [
        {
          label: 'Monthly Sales (B Toman)',
          data: values,
          backgroundColor: 'rgba(52,211,153,0.8)',
          borderRadius: 4,
        },
      ],
    },
    options: {
      legend: { labels: { fontColor: '#e2e8f0' } },
      scales: {
        xAxes: [{ ticks: { fontColor: '#94a3b8' }, gridLines: { display: false } }],
        yAxes: [{ ticks: { fontColor: '#cbd5e1' }, gridLines: { color: 'rgba(148,163,184,0.14)' } }],
      },
    },
  };

  return (
    'https://quickchart.io/chart?width=800&height=420&backgroundColor=%230f172a&c=' +
    encodeURIComponent(JSON.stringify(chartConfig))
  );
}

function buildKeyboardRowsFromItems(items) {
  if (!items || items.length === 0) return [];
  const rowSize = items.length === 4 ? 2 : 3;
  const rows = [];
  for (let i = 0; i < items.length; i += rowSize) {
    rows.push(
      items.slice(i, i + rowSize).map((b) => ({
        text: `${b.emoji} ${b.symbol}`,
        callback_data: b.symbol,
      }))
    );
  }
  return rows;
}

// کیبورد دائمی پایین صفحه برای حذف کامل سردرگمی کاربر
function buildPersistentMainKeyboard() {
  return {
    keyboard: [
      [{ text: '🔥 نبض بازار' }, { text: '🔍 فیلترهای آماده' }],
      [{ text: '⭐ دیده‌بان من' }, { text: '⚔️ مقایسه دو سهم' }],
      [{ text: '📊 نمادهای شاخص' }, { text: '📖 راهنمای امکانات' }],
    ],
    resize_keyboard: true,
    is_persistent: true,
    input_field_placeholder: 'نام نماد یا شرکت را بنویسید (مثلاً: فولاد)',
  };
}

function buildDefaultQuickButtons(excludeNormSymbol = '', includeNavRow = true) {
  const filtered = DEFAULT_QUICK_SYMBOLS.filter(
    (item) => normalizePersian(item.symbol) !== excludeNormSymbol
  );
  const rows = buildKeyboardRowsFromItems(filtered);
  if (includeNavRow) {
    rows.push([
      { text: '🔥 نبض بازار', callback_data: 'cmd:market' },
      { text: '🔍 فیلترهای آماده', callback_data: 'cmd:filters' },
    ]);
    rows.push([
      { text: '⭐ دیده‌بان من', callback_data: 'cmd:watch' },
      { text: '📖 راهنمای امکانات', callback_data: 'cmd:help' },
    ]);
  }
  return rows.length > 0 ? { inline_keyboard: rows } : null;
}

function buildStockActionRows(symbol, isWatched = false) {
  const row1 = [];
  const refCb = makeActionCallback('ref', symbol);
  const techCb = makeActionCallback('tech', symbol);
  const chartCb = makeActionCallback('chart', symbol);
  if (refCb) row1.push({ text: '🔄 بروزرسانی', callback_data: refCb });
  if (techCb) row1.push({ text: '📈 تکنیکال', callback_data: techCb });
  if (chartCb) row1.push({ text: '📉 نمودار', callback_data: chartCb });

  const row2 = [];
  const codalCb = makeActionCallback('codal', symbol);
  const fundCb = makeActionCallback('fund', symbol);
  const watchCb = makeActionCallback('watch', symbol);
  if (codalCb) row2.push({ text: '📰 کدال', callback_data: codalCb });
  if (fundCb) row2.push({ text: '📑 بنیادی', callback_data: fundCb });
  if (watchCb) {
    row2.push({
      text: isWatched ? '✅ در دیده‌بان' : '⭐ دیده‌بان',
      callback_data: watchCb,
    });
  }

  const out = [];
  if (row1.length > 0) out.push(row1);
  if (row2.length > 0) out.push(row2);
  return out;
}

function buildRelatedButtons(
  stockData,
  allSymbols,
  maxCount = 6,
  extraExcludeNorms = [],
  siteBaseUrl = '',
  isWatched = false
) {
  const targetSym = getSymbolCode(stockData);
  const targetNorm = normalizePersian(targetSym);
  const targetSectorId = getSectorId(stockData);
  const targetSectorName = getSectorName(stockData);
  const targetSectorNorm = normalizeSector(targetSectorName);
  const targetIsFund = isFundItem(stockData);
  const targetFundSubtype = targetIsFund ? getFundSubtype(stockData) : '';
  const targetEndsWithDigit = /[0-9۰-۹]$/.test(targetSym);
  const targetIsDerivativeOrDebt = isDerivativeOrDebt(stockData);

  if (!Array.isArray(allSymbols) || allSymbols.length === 0) {
    return {
      items: [],
      replyMarkup: buildDefaultQuickButtons(targetNorm),
      sectorName: targetSectorName,
      isRelated: false,
      usedRelatedExpansion: false,
    };
  }

  const allNormSymbols = new Set(
    allSymbols.map((item) => normalizePersian(getSymbolCode(item))).filter(Boolean)
  );

  const exactCandidates = [];
  const seenExact = new Set([targetNorm, ...extraExcludeNorms]);

  for (const item of allSymbols) {
    const sym = getSymbolCode(item);
    const norm = normalizePersian(sym);
    if (!norm || seenExact.has(norm)) continue;

    const itemSectorId = getSectorId(item);
    const itemSectorNorm = normalizeSector(getSectorName(item));
    const sameSector =
      (targetSectorId && itemSectorId && targetSectorId === itemSectorId) ||
      (targetSectorNorm && itemSectorNorm && targetSectorNorm === itemSectorNorm);

    if (!sameSector) continue;
    if (
      isExcludedCandidate(
        item,
        targetIsFund,
        targetEndsWithDigit,
        targetIsDerivativeOrDebt,
        allNormSymbols
      )
    ) {
      continue;
    }

    seenExact.add(norm);
    const subtypeMatch =
      targetFundSubtype && getFundSubtype(item) === targetFundSubtype ? 1 : 0;

    exactCandidates.push({
      symbol: sym,
      emoji: getSectorEmoji(getSectorName(item) || targetSectorName, isFundItem(item)),
      subtypeMatch,
      score: getPeerScore(item),
    });
  }

  exactCandidates.sort((a, b) => {
    if (b.subtypeMatch !== a.subtypeMatch) return b.subtypeMatch - a.subtypeMatch;
    return b.score - a.score;
  });

  const selected = exactCandidates.slice(0, maxCount);
  let usedRelatedExpansion = false;

  if (selected.length < 3 && targetSectorNorm) {
    const relatedKeywords = findRelatedSectorKeywords(targetSectorName);
    if (relatedKeywords.length > 0) {
      const relatedCandidates = [];
      for (const item of allSymbols) {
        const sym = getSymbolCode(item);
        const norm = normalizePersian(sym);
        if (!norm || seenExact.has(norm)) continue;

        const itemSectorName = getSectorName(item);
        const itemSectorNorm = normalizeSector(itemSectorName);
        if (!itemSectorNorm) continue;
        if (!relatedKeywords.some((kw) => itemSectorNorm.includes(kw))) continue;
        if (
          isExcludedCandidate(
            item,
            targetIsFund,
            targetEndsWithDigit,
            targetIsDerivativeOrDebt,
            allNormSymbols
          )
        ) {
          continue;
        }

        seenExact.add(norm);
        relatedCandidates.push({
          symbol: sym,
          emoji: getSectorEmoji(itemSectorName, isFundItem(item)),
          score: getPeerScore(item),
        });
      }

      relatedCandidates.sort((a, b) => b.score - a.score);
      const needed = maxCount - selected.length;
      if (relatedCandidates.length > 0 && needed > 0) {
        selected.push(...relatedCandidates.slice(0, needed));
        usedRelatedExpansion = true;
      }
    }
  }

  const rows = [...buildStockActionRows(targetSym, isWatched)];

  if (selected.length === 0) {
    const defaultMarkup = buildDefaultQuickButtons(targetNorm, false);
    if (defaultMarkup?.inline_keyboard) rows.push(...defaultMarkup.inline_keyboard);
    const utilRow = [
      { text: '🔥 نبض بازار', callback_data: 'cmd:market' },
      { text: '🏠 منو', callback_data: 'cmd:help' },
    ];
    rows.push(utilRow);
    if (siteBaseUrl) {
      rows.push([{ text: '🌐 مشاهده نمودار کامل در سایت', url: siteBaseUrl }]);
    }
    return {
      items: [],
      replyMarkup: { inline_keyboard: rows },
      sectorName: targetSectorName,
      isRelated: false,
      usedRelatedExpansion: false,
    };
  }

  rows.push(...buildKeyboardRowsFromItems(selected));

  const utilityRow = [];
  const topPeer = selected[0]?.symbol;
  if (topPeer) {
    const cmpCb = makeCompareCallback(targetSym, topPeer);
    if (cmpCb) utilityRow.push({ text: `⚔️ مقایسه با ${topPeer}`, callback_data: cmpCb });
  }
  utilityRow.push({ text: '🔥 نبض بازار', callback_data: 'cmd:market' });
  utilityRow.push({ text: '🏠 منو', callback_data: 'cmd:help' });
  rows.push(utilityRow);

  if (siteBaseUrl) {
    rows.push([{ text: '🌐 مشاهده نمودار کامل در سایت', url: siteBaseUrl }]);
  }

  return {
    items: selected,
    replyMarkup: { inline_keyboard: rows },
    sectorName: targetSectorName,
    isRelated: true,
    usedRelatedExpansion,
  };
}

// گزارش لحظه‌ای نبض بازار
function buildMarketPulse(allSymbols) {
  if (!Array.isArray(allSymbols) || allSymbols.length === 0) {
    return {
      text: '❌ در حال حاضر دریافت اطلاعات کل بازار امکان‌پذیر نیست. لطفاً چند لحظه بعد دوباره امتحان کنید.',
      replyMarkup: buildDefaultQuickButtons(),
    };
  }

  const allNormSymbols = new Set(
    allSymbols.map((item) => normalizePersian(getSymbolCode(item))).filter(Boolean)
  );

  const equities = [];
  let greenCount = 0;
  let redCount = 0;
  let totalValueRials = 0;
  let totalNetIndividualRials = 0;
  const sectorMap = new Map();

  for (const item of allSymbols) {
    if (isExcludedCandidate(item, false, false, false, allNormSymbols)) continue;
    const m = computeStockMetrics(item);
    if (!m.symbol) continue;

    if (m.tval > 0 || m.tvol > 0) {
      equities.push(m);
      totalValueRials += m.tval;
      if (m.netIndividualMoneyRials !== null) totalNetIndividualRials += m.netIndividualMoneyRials;
      const chg = m.plp !== null ? m.plp : m.pcp;
      if (chg !== null) {
        if (chg > 0.05) greenCount++;
        else if (chg < -0.05) redCount++;
      }

      if (m.sector) {
        const sKey = normalizeSector(m.sector);
        let entry = sectorMap.get(sKey);
        if (!entry) {
          entry = { name: m.sector, tval: 0, netRials: 0, count: 0 };
          sectorMap.set(sKey, entry);
        }
        entry.tval += m.tval;
        if (m.netIndividualMoneyRials !== null) entry.netRials += m.netIndividualMoneyRials;
        entry.count++;
      }
    }
  }

  if (equities.length === 0) {
    return {
      text: '🔥 <b>نبض بازار بورس تهران</b>\n\nدر این لحظه معامله فعالی روی تابلوی سهام ثبت نشده است (احتمالاً بازار بسته یا پیش از آغاز معاملات است). می‌توانید نام هر نمادی را بفرستید تا آخرین آمار آن را ببینید.',
      replyMarkup: buildDefaultQuickButtons(),
    };
  }

  const topByValue = [...equities].sort((a, b) => b.tval - a.tval).slice(0, 5);
  const topInflow = equities
    .filter((m) => m.netIndividualMoneyBToman !== null && m.netIndividualMoneyBToman > 0)
    .sort((a, b) => b.netIndividualMoneyBToman - a.netIndividualMoneyBToman)
    .slice(0, 5);
  const topOutflow = equities
    .filter((m) => m.netIndividualMoneyBToman !== null && m.netIndividualMoneyBToman < 0)
    .sort((a, b) => a.netIndividualMoneyBToman - b.netIndividualMoneyBToman)
    .slice(0, 5);
  const topSectors = Array.from(sectorMap.values())
    .sort((a, b) => b.tval - a.tval)
    .slice(0, 4);

  const totalNetBToman = totalNetIndividualRials / 1e10;
  const netEmoji = totalNetBToman > 0.5 ? '🟢' : totalNetBToman < -0.5 ? '🔴' : '⚪';

  const lines = [];
  lines.push('🔥 <b>نبض لحظه‌ای بازار سهام</b>');
  lines.push(
    `📊 نمادهای فعال: <b>${equities.length}</b> (🟢 ${greenCount} مثبت | 🔴 ${redCount} منفی)`
  );
  lines.push(`💵 ارزش معاملات سهام: <b>${formatRialsToToman(totalValueRials)}</b>`);
  lines.push(`🌊 برآیند پول حقیقی کل: <b>${formatSignedBToman(totalNetBToman)}</b> ${netEmoji}`);

  if (topByValue.length > 0) {
    lines.push('');
    lines.push('💰 <b>بیشترین ارزش معاملات:</b>');
    topByValue.forEach((m, idx) => {
      lines.push(
        `${idx + 1}. <b>${escapeHtml(m.symbol)}</b> (${formatPercentCompact(m.plp ?? m.pcp)}) — ${formatRialsToToman(m.tval)}`
      );
    });
  }

  if (topInflow.length > 0) {
    lines.push('');
    lines.push('🟢 <b>بیشترین ورود پول حقیقی:</b>');
    topInflow.forEach((m, idx) => {
      lines.push(
        `${idx + 1}. <b>${escapeHtml(m.symbol)}</b> (${formatPercentCompact(m.plp ?? m.pcp)}) — <b>${formatSignedBToman(m.netIndividualMoneyBToman)}</b>`
      );
    });
  }

  if (topOutflow.length > 0) {
    lines.push('');
    lines.push('🔴 <b>بیشترین خروج پول حقیقی:</b>');
    topOutflow.forEach((m, idx) => {
      lines.push(
        `${idx + 1}. <b>${escapeHtml(m.symbol)}</b> (${formatPercentCompact(m.plp ?? m.pcp)}) — <b>${formatSignedBToman(m.netIndividualMoneyBToman)}</b>`
      );
    });
  }

  if (topSectors.length > 0) {
    lines.push('');
    lines.push('🏭 <b>پرمعامله‌ترین صنایع امروز:</b>');
    topSectors.forEach((sec, idx) => {
      const secNetBToman = sec.netRials / 1e10;
      const shortName = sec.name.length > 28 ? `${sec.name.slice(0, 27)}…` : sec.name;
      lines.push(
        `${idx + 1}. <b>${escapeHtml(shortName)}</b> — ${formatRialsToToman(sec.tval)} (پول: ${formatSignedBToman(secNetBToman)})`
      );
    });
  }

  lines.push('');
  lines.push('👇 برای تحلیل دقیق هر نماد داغ امروز، روی آن بزنید:');

  const hotItems = [];
  const seenHot = new Set();
  const hotPool = [...topInflow.slice(0, 3), ...topByValue];
  for (const m of hotPool) {
    const norm = normalizePersian(m.symbol);
    if (!norm || seenHot.has(norm)) continue;
    seenHot.add(norm);
    hotItems.push({ symbol: m.symbol, emoji: getSectorEmoji(m.sector, m.isFund) });
    if (hotItems.length >= 6) break;
  }

  const rows = buildKeyboardRowsFromItems(hotItems);
  rows.push([
    { text: '🔄 بروزرسانی نبض بازار', callback_data: 'cmd:refresh_market' },
    { text: '🔍 فیلترهای آماده', callback_data: 'cmd:filters' },
  ]);

  return {
    text: lines.join('\n'),
    replyMarkup: { inline_keyboard: rows },
  };
}

// منوی فیلترهای آماده تابلوخوانی
function buildFiltersMenu() {
  return {
    text:
      '🔍 <b>فیلترهای آماده تابلوخوانی لحظه‌ای</b>\n\n' +
      'یکی از فیلترهای زیر را انتخاب کنید تا همین الان از کل بازار استخراج شود:',
    replyMarkup: {
      inline_keyboard: [
        [
          { text: '💪 قدرت خریدار بالا', callback_data: 'flt:power' },
          { text: '🌊 بیشترین ورود پول', callback_data: 'flt:inflow' },
        ],
        [
          { text: '💎 کمترین P/E پرمعامله', callback_data: 'flt:lowpe' },
          { text: '🚀 بیشترین رشد امروز', callback_data: 'flt:gainers' },
        ],
        [
          { text: '🪙 صندوق‌های طلا', callback_data: 'flt:gold' },
          { text: '⚡ صندوق‌های اهرمی', callback_data: 'flt:leveraged' },
        ],
        [
          { text: '🔥 نبض بازار', callback_data: 'cmd:market' },
          { text: '🏠 منوی اصلی', callback_data: 'cmd:help' },
        ],
      ],
    },
  };
}

// اجرای یکی از ۶ فیلتر آماده روی دیتای کل بازار
function runMarketFilter(filterType, allSymbols) {
  if (!Array.isArray(allSymbols) || allSymbols.length === 0) {
    return {
      text: '❌ اطلاعات کل بازار در دسترس نیست. لطفاً کمی بعد دوباره امتحان کنید.',
      replyMarkup: buildFiltersMenu().replyMarkup,
    };
  }

  const allNormSymbols = new Set(
    allSymbols.map((item) => normalizePersian(getSymbolCode(item))).filter(Boolean)
  );

  const isFundFilter = filterType === 'gold' || filterType === 'leveraged';
  const pool = [];

  for (const item of allSymbols) {
    if (isFundFilter) {
      if (!isFundItem(item)) continue;
      if (isExcludedCandidate(item, true, false, false, allNormSymbols)) continue;
      const subtype = getFundSubtype(item);
      if (subtype !== filterType) continue;
      const m = computeStockMetrics(item);
      if (m.symbol) pool.push(m);
    } else {
      if (isExcludedCandidate(item, false, false, false, allNormSymbols)) continue;
      const m = computeStockMetrics(item);
      if (m.symbol && (m.tval > 0 || m.tvol > 0)) pool.push(m);
    }
  }

  let title = '';
  let results = [];
  let rowFormatter = null;

  if (filterType === 'power') {
    title = '💪 فیلتر قدرت خریدار حقیقی بالا (سهام پرمعامله)';
    const liquid = pool.filter(
      (m) => m.buyerPower !== null && m.buyerPower >= 1.5 && m.tvalBToman >= 1
    );
    const base = liquid.length >= 3 ? liquid : pool.filter((m) => m.buyerPower !== null && m.tval > 0);
    results = [...base]
      .sort((a, b) => (b.buyerPower || 0) - (a.buyerPower || 0))
      .slice(0, 8);
    rowFormatter = (m) =>
      `قدرت <b>${formatFixed(m.buyerPower, 2)}</b> | ${formatPercentCompact(m.plp ?? m.pcp)} | پول ${formatSignedBToman(m.netIndividualMoneyBToman)}`;
  } else if (filterType === 'inflow') {
    title = '🌊 فیلتر بیشترین ورود پول حقیقی امروز';
    results = pool
      .filter((m) => m.netIndividualMoneyBToman !== null && m.netIndividualMoneyBToman > 0)
      .sort((a, b) => b.netIndividualMoneyBToman - a.netIndividualMoneyBToman)
      .slice(0, 8);
    rowFormatter = (m) =>
      `پول <b>${formatSignedBToman(m.netIndividualMoneyBToman)}</b> | ${formatPercentCompact(m.plp ?? m.pcp)} | ارزش ${formatRialsToToman(m.tval)}`;
  } else if (filterType === 'lowpe') {
    title = '💎 فیلتر کمترین P/E در بین سهام پرمعامله';
    const withPe = pool.filter((m) => m.pe !== null && m.pe > 0.5 && m.pe <= 15 && m.tvalBToman >= 1);
    const base = withPe.length >= 3 ? withPe : pool.filter((m) => m.pe !== null && m.pe > 0.5 && m.pe <= 20);
    results = [...base].sort((a, b) => a.pe - b.pe).slice(0, 8);
    rowFormatter = (m) =>
      `P/E: <b>${formatFixed(m.pe, 1)}</b> | ${formatPercentCompact(m.plp ?? m.pcp)} | ارزش ${formatRialsToToman(m.tval)}`;
  } else if (filterType === 'gainers') {
    title = '🚀 فیلتر بیشترین رشد قیمت امروز';
    const liquid = pool.filter((m) => (m.plp ?? m.pcp) !== null && m.tvalBToman >= 0.5);
    const base = liquid.length >= 3 ? liquid : pool.filter((m) => (m.plp ?? m.pcp) !== null);
    results = [...base]
      .sort((a, b) => (b.plp ?? b.pcp ?? -99) - (a.plp ?? a.pcp ?? -99))
      .slice(0, 8);
    rowFormatter = (m) =>
      `${formatPercent(m.plp ?? m.pcp)} | ارزش ${formatRialsToToman(m.tval)} | پول ${formatSignedBToman(m.netIndividualMoneyBToman)}`;
  } else if (filterType === 'gold') {
    title = '🪙 مقایسه لحظه‌ای صندوق‌های طلا';
    results = [...pool].sort((a, b) => b.tval - a.tval).slice(0, 8);
    rowFormatter = (m) =>
      `${formatInt(m.pl)} ر (${formatPercentCompact(m.plp ?? m.pcp)}) | ارزش ${formatRialsToToman(m.tval)}`;
  } else if (filterType === 'leveraged') {
    title = '⚡ مقایسه لحظه‌ای صندوق‌های اهرمی';
    results = [...pool].sort((a, b) => b.tval - a.tval).slice(0, 8);
    rowFormatter = (m) =>
      `${formatInt(m.pl)} ر (${formatPercentCompact(m.plp ?? m.pcp)}) | پول ${formatSignedBToman(m.netIndividualMoneyBToman)}`;
  } else {
    return buildFiltersMenu();
  }

  const lines = [`<b>${title}</b>`, ''];
  if (results.length === 0) {
    lines.push('در این لحظه نمادی مطابق شرط این فیلتر در تابلو ثبت نشده است.');
  } else {
    results.forEach((m, idx) => {
      lines.push(`${idx + 1}. <b>${escapeHtml(m.symbol)}</b> — ${rowFormatter(m)}`);
    });
    lines.push('');
    lines.push('👇 برای تحلیل کامل هر نماد، روی دکمه آن بزنید:');
  }

  const btnItems = results.slice(0, 6).map((m) => ({
    symbol: m.symbol,
    emoji: getSectorEmoji(m.sector, m.isFund),
  }));
  const rows = buildKeyboardRowsFromItems(btnItems);
  rows.push([
    { text: '🔄 بروزرسانی فیلتر', callback_data: `flt:${filterType}:ref` },
    { text: '🔙 همه فیلترها', callback_data: 'cmd:filters' },
  ]);

  return {
    text: lines.join('\n'),
    replyMarkup: { inline_keyboard: rows },
  };
}

// نمایش دیده‌بان شخصی کاربر
function buildWatchlistMessage(watchedSymbols, allSymbols, isMemoryFallback = false) {
  if (!Array.isArray(watchedSymbols) || watchedSymbols.length === 0) {
    return {
      text:
        '⭐ <b>دیده‌بان شخصی شما خالی است</b>\n\n' +
        'برای اضافه کردن هر سهم به دیده‌بان، کافیست نام نماد را بفرستید و زیر تحلیل آن روی دکمه <b>«⭐ دیده‌بان»</b> بزنید.\n' +
        'یا مستقیم بنویسید: <code>/watch add فولاد</code>',
      replyMarkup: buildDefaultQuickButtons(),
    };
  }

  const matched = [];
  let sumChg = 0;
  let chgCount = 0;
  let sumNetBToman = 0;
  let hasNet = false;

  for (const rawSym of watchedSymbols) {
    const item = findSymbolExact(rawSym, allSymbols);
    if (item) {
      const m = computeStockMetrics(item);
      matched.push({ sym: m.symbol, metrics: m });
      const chg = m.plp ?? m.pcp;
      if (chg !== null) {
        sumChg += chg;
        chgCount++;
      }
      if (m.netIndividualMoneyBToman !== null) {
        sumNetBToman += m.netIndividualMoneyBToman;
        hasNet = true;
      }
    } else {
      matched.push({ sym: rawSym, metrics: null });
    }
  }

  const lines = [`⭐ <b>دیده‌بان شخصی شما (${matched.length} نماد)</b>`, ''];

  matched.forEach((entry, idx) => {
    const m = entry.metrics;
    if (!m) {
      lines.push(`${idx + 1}. <b>${escapeHtml(entry.sym)}</b> — داده لحظه‌ای در دسترس نیست`);
      return;
    }
    const chg = m.plp ?? m.pcp;
    const netStr =
      m.netIndividualMoneyBToman !== null
        ? ` | پول ${formatSignedBToman(m.netIndividualMoneyBToman)}`
        : '';
    lines.push(
      `${idx + 1}. <b>${escapeHtml(m.symbol)}</b>: ${formatInt(m.pl)} ر (${formatPercent(chg)})${netStr}`
    );
  });

  if (chgCount > 0) {
    const avgChg = sumChg / chgCount;
    lines.push('');
    lines.push(
      `📊 میانگین بازدهی دیده‌بان: <b>${formatPercent(avgChg)}</b>` +
        (hasNet ? ` | برآیند پول: <b>${formatSignedBToman(sumNetBToman)}</b>` : '')
    );
  }

  if (isMemoryFallback) {
    lines.push('');
    lines.push(
      'ℹ️ <i>برای ذخیره دائمی دیده‌بان، جدول <code>telegram_watchlist</code> را در Supabase اجرا کنید.</i>'
    );
  }

  lines.push('');
  lines.push('👇 برای تحلیل یا حذف از دیده‌بان، روی هر نماد بزنید:');

  const btnItems = matched.slice(0, 9).map((e) => ({
    symbol: e.sym,
    emoji: e.metrics ? getSectorEmoji(e.metrics.sector, e.metrics.isFund) : '📊',
  }));
  const rows = buildKeyboardRowsFromItems(btnItems);
  rows.push([
    { text: '🔄 بروزرسانی دیده‌بان', callback_data: 'cmd:refresh_watch' },
    { text: '🔥 نبض بازار', callback_data: 'cmd:market' },
  ]);

  return {
    text: lines.join('\n'),
    replyMarkup: { inline_keyboard: rows },
  };
}

// حذف پیشوندهای محاوره‌ای فارسی (مثل "قیمت فولاد" یا "تحلیل خودرو")
function stripConversationalPrefix(rawText) {
  return String(rawText || '')
    .trim()
    .replace(
      /^(?:قیمت|تحلیل|وضعیت|نماد|سهم|سهام|تابلو|تابلوخوانی|چارت|نمودار|اخبار|کدال|اطلاعات)\s+/i,
      ''
    )
    .trim();
}

function findSymbolExact(rawQuery, allSymbols) {
  if (!Array.isArray(allSymbols) || !rawQuery) return null;
  const target = normalizePersian(rawQuery);
  if (!target) return null;
  return (
    allSymbols.find((item) => normalizePersian(item.l18 || item.symbol) === target) || null
  );
}

// فاصله ویرایشی Levenshtein برای اصلاح غلط‌های املایی کوتاه
function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  if (Math.abs(a.length - b.length) > 2) return 3;

  const prev = new Array(b.length + 1);
  const curr = new Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;

  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

// جست‌وجوی هوشمند روی نماد (l18) و نام شرکت (l30) + تطابق جزئی و فازی
function searchSymbolsSmart(rawQuery, allSymbols, maxResults = 6) {
  if (!Array.isArray(allSymbols) || !rawQuery) return [];
  const cleaned = stripConversationalPrefix(rawQuery);
  const qNorm = normalizePersian(cleaned);
  const qWords = normalizeSector(cleaned)
    .split(/\s+/)
    .filter((w) => w.length >= 2);
  if (!qNorm || qNorm.length < 2) return [];

  const allNormSymbols = new Set(
    allSymbols.map((item) => normalizePersian(getSymbolCode(item))).filter(Boolean)
  );
  const queryHasDigit = /[0-9۰-۹]$/.test(cleaned);

  const scored = [];
  const seen = new Set();

  for (const item of allSymbols) {
    const sym = getSymbolCode(item);
    const normSym = normalizePersian(sym);
    if (!normSym || seen.has(normSym)) continue;

    // اجازه نمایش سهام عادی و صندوق‌ها، اما حذف حق‌تقدم، بلوکی و اوراق
    if (isExcludedCandidate(item, true, queryHasDigit, false, allNormSymbols)) continue;

    const compNorm = normalizeSector(getCompanyName(item));
    const compCompact = normalizePersian(compNorm);

    let matchScore = 0;

    if (normSym === qNorm) {
      matchScore = 1000;
    } else if (normSym.startsWith(qNorm)) {
      matchScore = 500 - (normSym.length - qNorm.length) * 5;
    } else if (normSym.includes(qNorm)) {
      matchScore = 320;
    } else if (compCompact && compCompact.includes(qNorm)) {
      matchScore = 360;
    } else if (qWords.length > 0 && compNorm && qWords.every((w) => compNorm.includes(w))) {
      matchScore = 340 + qWords.length * 20;
    } else if (qNorm.length >= 3 && Math.abs(normSym.length - qNorm.length) <= 2) {
      const dist = levenshtein(qNorm, normSym);
      const maxAllowed = qNorm.length >= 5 ? 2 : 1;
      if (dist <= maxAllowed) {
        matchScore = dist === 1 ? 260 : 180;
      }
    }

    if (matchScore > 0) {
      seen.add(normSym);
      // اولویت بیشتر برای سهام و صندوق‌های پرمعامله‌تر
      const popBoost = Math.min(40, getPeerScore(item) * 2.5);
      scored.push({ item, score: matchScore + popBoost });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, maxResults).map((s) => s.item);
}

// تشخیص درخواست مقایسه دو نماد
function parseComparisonQuery(rawText, allSymbols) {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('cmp:')) {
    const parts = trimmed.slice(4).split('|').map((s) => s.trim()).filter(Boolean);
    if (parts.length === 2) {
      return {
        explicit: true,
        raw1: parts[0],
        raw2: parts[1],
        stock1: findSymbolExact(parts[0], allSymbols),
        stock2: findSymbolExact(parts[1], allSymbols),
      };
    }
    return { explicit: true, invalid: true };
  }

  let explicit = false;
  let body = trimmed;

  if (/^\/(compare|cmp)(?:@\S+)?(?:\s+|$)/i.test(body)) {
    explicit = true;
    body = body.replace(/^\/(compare|cmp)(?:@\S+)?\s*/i, '').trim();
  } else if (/^مقایسه(?:\s+|$)/.test(body)) {
    explicit = true;
    body = body.replace(/^مقایسه\s*/, '').trim();
  }

  if (explicit && !body) return { explicit: true, missingArgs: true };

  if (!explicit && findSymbolExact(body, allSymbols)) return null;

  const sepRegex = /\s+(?:با|و|یا|در\s*برابر|مقابل|vs\.?)\s+|\s*[,،/|]\s*/i;
  if (sepRegex.test(body)) {
    const parts = body.split(sepRegex).map((s) => s.trim()).filter(Boolean);
    if (parts.length === 2) {
      const s1 = findSymbolExact(parts[0], allSymbols);
      const s2 = findSymbolExact(parts[1], allSymbols);
      if (explicit || (s1 && s2)) {
        return { explicit, raw1: parts[0], raw2: parts[1], stock1: s1, stock2: s2 };
      }
    } else if (explicit) {
      return { explicit: true, missingArgs: true };
    }
  }

  const tokens = body.split(/\s+/).filter(Boolean);
  if (tokens.length === 2) {
    const s1 = findSymbolExact(tokens[0], allSymbols);
    const s2 = findSymbolExact(tokens[1], allSymbols);
    if (explicit || (s1 && s2)) {
      return { explicit, raw1: tokens[0], raw2: tokens[1], stock1: s1, stock2: s2 };
    }
  }

  if (explicit && tokens.length >= 3) {
    for (let i = 1; i < tokens.length; i++) {
      const left = tokens.slice(0, i).join(' ');
      const right = tokens.slice(i).join(' ');
      const s1 = findSymbolExact(left, allSymbols);
      const s2 = findSymbolExact(right, allSymbols);
      if (s1 && s2) {
        return { explicit: true, raw1: left, raw2: right, stock1: s1, stock2: s2 };
      }
    }
    return { explicit: true, missingArgs: true };
  }

  if (explicit) return { explicit: true, missingArgs: true };
  return null;
}

// ساخت پیام راهنما و منوی جامع امکانات برای رفع کامل سردرگمی کاربر
function buildWelcomeOrHelpMessage(isStart = false, siteBaseUrl = '') {
  const header = isStart
    ? '<b>سلام! به بورس‌یار هوشمند خوش آمدید 📊</b>\n\nهمه ابزارهای تحلیل بورس تهران همین‌جا در دسترس شماست — کافیست از <b>منوی پایین صفحه</b> انتخاب کنید یا مستقیم اسم نماد را بفرستید:'
    : '📖 <b>راهنمای کامل امکانات بورس‌یار هوشمند</b>\n\nبرای استفاده لازم نیست هیچ دستوری حفظ کنید؛ همه بخش‌ها از <b>دکمه‌های پایین صفحه</b> یا دکمه‌های زیر در دسترس‌اند:';

  const body =
    '\n\n' +
    '1️⃣ <b>تحلیل لحظه‌ای هر سهم یا صندوق:</b>\n' +
    '   نام نماد یا شرکت را بفرستید (مثلاً <code>فولاد</code> یا <code>ایران خودرو</code>)\n' +
    '   ← زیر هر تحلیل دکمه‌های <b>تکنیکال، نمودار تصویری، کدال، بنیادی، دیده‌بان و نمادهای هم‌صنعت</b> می‌آید.\n\n' +
    '2️⃣ <b>🔥 نبض لحظه‌ای بازار (<code>/market</code>):</b>\n' +
    '   ورود و خروج پول حقیقی کل بازار، نمادهای داغ و صنایع برتر روز\n\n' +
    '3️⃣ <b>🔍 فیلترهای آماده (<code>/filter</code>):</b>\n' +
    '   قدرت خریدار بالا، کمترین P/E، بیشترین رشد، صندوق‌های طلا و اهرمی\n\n' +
    '4️⃣ <b>⚔️ مقایسه دو نماد (<code>/compare</code>):</b>\n' +
    '   مثلاً بنویسید <code>فولاد با فملی</code> یا از دکمه زیر استفاده کنید\n\n' +
    '5️⃣ <b>⭐ دیده‌بان شخصی (<code>/watch</code>):</b>\n' +
    '   سهام مورد علاقه‌تان را ذخیره کنید و همه را یکجا رصد کنید\n\n' +
    '6️⃣ <b>💬 استفاده در گروه‌ها (حالت Inline):</b>\n' +
    '   در هر چتی آیدی بات + نام نماد را بنویسید تا کارت قیمت لحظه‌ای ارسال شود!';

  const rows = [
    [
      { text: '🔥 نبض لحظه‌ای بازار', callback_data: 'cmd:market' },
      { text: '🔍 فیلترهای آماده', callback_data: 'cmd:filters' },
    ],
    [
      { text: '⭐ دیده‌بان من', callback_data: 'cmd:watch' },
      { text: '⚔️ مقایسه دو سهم', callback_data: 'cmd:compare_guide' },
    ],
    [
      { text: '⛏️ فولاد', callback_data: 'فولاد' },
      { text: '🚗 خودرو', callback_data: 'خودرو' },
      { text: '💰 عیار', callback_data: 'عیار' },
    ],
  ];
  if (siteBaseUrl) {
    rows.push([{ text: '🌐 ورود به نسخه وب بورس‌یار', url: siteBaseUrl }]);
  }

  return {
    text: header + body,
    replyMarkup: { inline_keyboard: rows },
  };
}

function buildCompareGuideMessage() {
  const rows = [];
  for (let i = 0; i < POPULAR_COMPARISONS.length; i += 2) {
    const pairRow = [];
    for (let j = i; j < Math.min(i + 2, POPULAR_COMPARISONS.length); j++) {
      const [a, b] = POPULAR_COMPARISONS[j];
      const cb = makeCompareCallback(a, b);
      if (cb) pairRow.push({ text: `⚔️ ${a} با ${b}`, callback_data: cb });
    }
    if (pairRow.length > 0) rows.push(pairRow);
  }
  rows.push([
    { text: '🔥 نبض بازار', callback_data: 'cmd:market' },
    { text: '🏠 منوی اصلی', callback_data: 'cmd:help' },
  ]);

  return {
    text:
      '⚔️ <b>مقایسه لحظه‌ای دو نماد</b>\n\n' +
      'نام هر دو نمادی که می‌خواهید مقایسه کنید را کنار هم بفرستید:\n' +
      '• <code>فولاد با فملی</code>\n' +
      '• <code>خودرو خساپا</code>\n' +
      '• <code>/compare شپنا شبندر</code>\n\n' +
      'یا یکی از مقایسه‌های آماده و پرطرفدار زیر را انتخاب کنید:',
    replyMarkup: { inline_keyboard: rows },
  };
}

function buildFlagshipSymbolsMessage() {
  const rows = buildKeyboardRowsFromItems(FLAGSHIP_SYMBOLS);
  rows.push([
    { text: '🔥 نبض بازار', callback_data: 'cmd:market' },
    { text: '🔍 فیلترهای آماده', callback_data: 'cmd:filters' },
  ]);
  return {
    text:
      '📊 <b>نمادهای شاخص و پرمعامله بورس تهران</b>\n\n' +
      'روی هر نماد بزنید تا قیمت لحظه‌ای، تابلوخوانی و نمادهای هم‌صنعت آن را ببینید (یا اسم هر نماد دیگری را تایپ کنید):',
    replyMarkup: { inline_keyboard: rows },
  };
}

// ساخت نتایج حالت Inline (@BotUsername فولاد) برای ارسال سریع در گروه‌ها و چت‌ها
function buildInlineResults(queryText, allSymbols) {
  const results = [];
  const trimmed = String(queryText || '').trim();

  if (!Array.isArray(allSymbols) || allSymbols.length === 0) {
    return results;
  }

  let candidates = [];
  if (!trimmed) {
    for (const def of DEFAULT_QUICK_SYMBOLS) {
      const found = findSymbolExact(def.symbol, allSymbols);
      if (found) candidates.push(found);
    }
  } else {
    const exact = findSymbolExact(stripConversationalPrefix(trimmed), allSymbols);
    const smart = searchSymbolsSmart(trimmed, allSymbols, 8);
    const seen = new Set();
    if (exact) {
      candidates.push(exact);
      seen.add(normalizePersian(getSymbolCode(exact)));
    }
    for (const item of smart) {
      const norm = normalizePersian(getSymbolCode(item));
      if (!seen.has(norm)) {
        seen.add(norm);
        candidates.push(item);
      }
    }
    candidates = candidates.slice(0, 8);
  }

  candidates.forEach((item, idx) => {
    const m = computeStockMetrics(item);
    const emoji = getSectorEmoji(m.sector, m.isFund);
    const chgStr = formatPercentCompact(m.plp ?? m.pcp);
    const netStr =
      m.netIndividualMoneyBToman !== null
        ? ` | پول حقیقی: ${formatSignedBToman(m.netIndividualMoneyBToman)}`
        : '';

    results.push({
      type: 'article',
      id: `sym_${idx}_${normalizePersian(m.symbol).slice(0, 20)}`,
      title: `${emoji} ${m.symbol} — ${formatInt(m.pl)} ریال (${chgStr})`,
      description: `${m.name} | ارزش: ${formatRialsToToman(m.tval)}${netStr}`,
      input_message_content: {
        message_text:
          formatStockCard(m) +
          '\n\n⚠️ <i>اطلاعات لحظه‌ای بورس‌یار هوشمند (صرفاً آموزشی)</i>',
        parse_mode: 'HTML',
      },
    });
  });

  // افزودن نبض بازار به انتهای پیشنهادها وقتی کوئری خالی یا «بازار» است
  const qNorm = normalizePersian(trimmed);
  if (!trimmed || qNorm.includes('بازار') || qNorm.includes('نبض')) {
    const pulse = buildMarketPulse(allSymbols);
    results.push({
      type: 'article',
      id: 'market_pulse',
      title: '🔥 نبض لحظه‌ای بازار سهام',
      description: 'ارزش کل معاملات، ورود و خروج پول حقیقی و برترین صنایع امروز',
      input_message_content: {
        message_text: pulse.text,
        parse_mode: 'HTML',
      },
    });
  }

  return results.slice(0, 10);
}

module.exports = {
  DEFAULT_QUICK_SYMBOLS,
  FLAGSHIP_SYMBOLS,
  normalizePersian,
  normalizeSector,
  toArabicVariant,
  escapeHtml,
  toNum,
  toNullableNum,
  getSymbolCode,
  getCompanyName,
  getSectorName,
  getSectorEmoji,
  isFundItem,
  makeCompareCallback,
  makeActionCallback,
  formatInt,
  formatFixed,
  formatPercent,
  formatPercentCompact,
  formatRialsToToman,
  formatSignedBToman,
  computeStockMetrics,
  buildMetricsSummaryForAi,
  formatStockCard,
  formatComparisonCard,
  formatCodalMessage,
  formatFinancialsMessage,
  computeTechnicalIndicators,
  formatTechnicalMessage,
  buildPriceChartUrl,
  buildMonthlySalesChartUrl,
  buildPersistentMainKeyboard,
  buildDefaultQuickButtons,
  buildRelatedButtons,
  buildMarketPulse,
  buildFiltersMenu,
  runMarketFilter,
  buildWatchlistMessage,
  stripConversationalPrefix,
  findSymbolExact,
  searchSymbolsSmart,
  parseComparisonQuery,
  buildWelcomeOrHelpMessage,
  buildCompareGuideMessage,
  buildFlagshipSymbolsMessage,
  buildInlineResults,
};
