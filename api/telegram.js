// حافظه موقت ۵ دقیقه‌ای برای سرعت بالا
let cachedSymbols = null;
let lastFetchTime = 0;

const LRM = '\u200E'; // برای نمایش صحیح علامت + و - کنار اعداد در متن راست‌به‌چپ تلگرام

// دکمه‌های شیشه‌ای پیش‌فرض (برای /start و مواقعی که نماد پیدا نشود)
const DEFAULT_QUICK_SYMBOLS = [
  { symbol: 'فولاد', emoji: '⛏️' },
  { symbol: 'خودرو', emoji: '🚗' },
  { symbol: 'شستا', emoji: '🏢' },
  { symbol: 'فملی', emoji: '🟠' },
  { symbol: 'شپنا', emoji: '⛽' },
  { symbol: 'وبملت', emoji: '🏦' },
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

  // حذف نمادهای بلوکی/عمده/اوراق با رقم انتهایی (مثل فولاد2 یا فولاد4) مگر اینکه خود نماد هدف رقم انتهایی داشته باشد
  if (!targetEndsWithDigit && /[0-9۰-۹]$/.test(rawSym)) {
    return true;
  }

  // حذف اختیار معامله، اوراق، تسهیلات مسکن و گواهی‌ها (مگر اینکه خود نماد هدف از این نوع باشد)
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

  // ترکیب ارزش معاملات روز (نقدشوندگی) و ارزش بازار (بزرگی شرکت)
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
  const bToman = rials / 1e10; // 1 میلیارد تومان = 1e10 ریال
  if (bToman >= 1000) {
    return `${formatFixed(bToman / 1000, 2)} همت`;
  }
  if (bToman >= 1) {
    return `${formatFixed(bToman, 1)} میلیارد تومان`;
  }
  const mToman = rials / 1e7; // 1 میلیون تومان = 1e7 ریال
  if (mToman >= 1) {
    return `${formatFixed(mToman, 0)} میلیون تومان`;
  }
  return `${formatInt(rials / 10)} تومان`;
}

function formatSignedBToman(bToman) {
  if (bToman === null || bToman === undefined || !Number.isFinite(bToman)) return '—';
  const abs = Math.abs(bToman);
  const sign = bToman > 0 ? '+' : bToman < 0 ? '-' : '';
  if (abs >= 1000) {
    return `${LRM}${sign}${formatFixed(abs / 1000, 2)} همت`;
  }
  if (abs >= 0.1) {
    return `${LRM}${sign}${formatFixed(abs, 1)} میلیارد ت`;
  }
  const mToman = abs * 1000;
  if (mToman >= 1) {
    return `${LRM}${sign}${formatFixed(mToman, 0)} میلیون ت`;
  }
  return '0';
}

// محاسبه دقیق کلیه شاخص‌های قیمتی و تابلوخوانی در کد (بدون اتکا به ریاضیات هوش مصنوعی)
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

  // میانگین قیمت واقعی معاملات روز (VWAP) برای محاسبه دقیق سرانه و جریان پول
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
  if (m.sector) {
    lines.push(`🏭 صنعت: ${escapeHtml(m.sector)}`);
  }

  lines.push('');
  lines.push('💰 <b>قیمت‌ها (ریال):</b>');
  lines.push(`• آخرین معامله: <b>${formatInt(m.pl)}</b> (${formatPercent(m.plp)})`);
  lines.push(`• قیمت پایانی: <b>${formatInt(m.pc)}</b> (${formatPercent(m.pcp)})`);
  if (m.pmin > 0 && m.pmax > 0) {
    lines.push(`• بازه روز: ${formatInt(m.pmin)} تا ${formatInt(m.pmax)}`);
  }

  lines.push('');
  lines.push('📈 <b>تابلوخوانی دقیق امروز:</b>');
  lines.push(
    `• حجم و ارزش: ${formatVolume(m.tvol)} سهم | <b>${formatRialsToToman(m.tval)}</b>`
  );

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
  if (extra.length > 0) {
    lines.push(`• ${extra.join(' | ')}`);
  }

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

function buildDefaultQuickButtons(excludeNormSymbol = '', includeMarketBtn = true) {
  const filtered = DEFAULT_QUICK_SYMBOLS.filter(
    (item) => normalizePersian(item.symbol) !== excludeNormSymbol
  );
  const rows = buildKeyboardRowsFromItems(filtered);
  if (includeMarketBtn) {
    rows.push([{ text: '🔥 نبض لحظه‌ای بازار', callback_data: 'cmd:market' }]);
  }
  return rows.length > 0 ? { inline_keyboard: rows } : null;
}

function makeCompareCallback(sym1, sym2) {
  const cb = `cmp:${sym1}|${sym2}`;
  return Buffer.byteLength(cb, 'utf8') <= 64 ? cb : null;
}

function makeActionCallback(action, sym) {
  const cb = `act:${action}:${sym}`;
  return Buffer.byteLength(cb, 'utf8') <= 64 ? cb : null;
}

function toArabicVariant(str) {
  return String(str || '')
    .replace(/ی/g, 'ي')
    .replace(/ک/g, 'ك')
    .trim();
}

function getSiteBaseUrl(req) {
  const envUrl = String(process.env.SITE_URL || '').trim();
  if (/^https?:\/\//i.test(envUrl)) {
    return envUrl.replace(/\/+$/, '');
  }
  const host = String(req?.headers?.['x-forwarded-host'] || req?.headers?.host || '').trim();
  if (!host || /^(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?$/i.test(host)) {
    return '';
  }
  return `https://${host}`;
}

function buildStockActionRow(symbol) {
  const row = [];
  const refCb = makeActionCallback('ref', symbol);
  const codalCb = makeActionCallback('codal', symbol);
  const fundCb = makeActionCallback('fund', symbol);
  if (refCb) row.push({ text: '🔄 بروزرسانی', callback_data: refCb });
  if (codalCb) row.push({ text: '📰 کدال', callback_data: codalCb });
  if (fundCb) row.push({ text: '📑 بنیادی', callback_data: fundCb });
  return row;
}

function buildRelatedButtons(
  stockData,
  allSymbols,
  maxCount = 6,
  extraExcludeNorms = [],
  siteBaseUrl = ''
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

  // اگر تعداد هم‌گروه‌های دقیق کمتر از ۳ بود، از صنایع نزدیک و مرتبط تکمیل کن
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

  if (selected.length === 0) {
    const fallbackRows = [];
    const actionRow = buildStockActionRow(targetSym);
    if (actionRow.length > 0) fallbackRows.push(actionRow);
    const defaultMarkup = buildDefaultQuickButtons(targetNorm, false);
    if (defaultMarkup?.inline_keyboard) {
      fallbackRows.push(...defaultMarkup.inline_keyboard);
    }
    const utilRow = [{ text: '🔥 نبض بازار', callback_data: 'cmd:market' }];
    if (siteBaseUrl) {
      utilRow.push({ text: '🌐 نمودار در سایت', url: siteBaseUrl });
    }
    fallbackRows.push(utilRow);

    return {
      items: [],
      replyMarkup: { inline_keyboard: fallbackRows },
      sectorName: targetSectorName,
      isRelated: false,
      usedRelatedExpansion: false,
    };
  }

  const rows = [];
  const actionRow = buildStockActionRow(targetSym);
  if (actionRow.length > 0) {
    rows.push(actionRow);
  }
  rows.push(...buildKeyboardRowsFromItems(selected));

  const utilityRow = [];
  const topPeer = selected[0]?.symbol;
  if (topPeer) {
    const cmpCb = makeCompareCallback(targetSym, topPeer);
    if (cmpCb) {
      utilityRow.push({ text: `⚔️ مقایسه با ${topPeer}`, callback_data: cmpCb });
    }
  }
  utilityRow.push({ text: '🔥 نبض بازار', callback_data: 'cmd:market' });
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

// ساخت گزارش لحظه‌ای نبض بازار از دیتای کل بازار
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
    // فقط سهام عادی (بدون حق تقدم، بلوک، اوراق، اختیار و صندوق‌ها)
    if (isExcludedCandidate(item, false, false, false, allNormSymbols)) continue;
    const m = computeStockMetrics(item);
    if (!m.symbol) continue;

    if (m.tval > 0 || m.tvol > 0) {
      equities.push(m);
      totalValueRials += m.tval;
      if (m.netIndividualMoneyRials !== null) {
        totalNetIndividualRials += m.netIndividualMoneyRials;
      }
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
        if (m.netIndividualMoneyRials !== null) {
          entry.netRials += m.netIndividualMoneyRials;
        }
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

  // ساخت دکمه‌های نمادهای داغ امروز (ترکیب پرتراکنش‌ترین‌ها و بیشترین ورود پول)
  const hotItems = [];
  const seenHot = new Set();
  const hotPool = [...topInflow.slice(0, 3), ...topByValue];
  for (const m of hotPool) {
    const norm = normalizePersian(m.symbol);
    if (!norm || seenHot.has(norm)) continue;
    seenHot.add(norm);
    hotItems.push({
      symbol: m.symbol,
      emoji: getSectorEmoji(m.sector, m.isFund),
    });
    if (hotItems.length >= 6) break;
  }

  const rows = buildKeyboardRowsFromItems(hotItems);
  rows.push([{ text: '🔄 بروزرسانی نبض بازار', callback_data: 'cmd:refresh_market' }]);

  return {
    text: lines.join('\n'),
    replyMarkup: { inline_keyboard: rows },
  };
}

function findSymbolExact(rawQuery, allSymbols) {
  if (!Array.isArray(allSymbols) || !rawQuery) return null;
  const target = normalizePersian(rawQuery);
  if (!target) return null;
  return (
    allSymbols.find((item) => normalizePersian(item.l18 || item.symbol) === target) || null
  );
}

// تشخیص درخواست مقایسه دو نماد (مثل: "/compare فولاد فملی"، "فولاد با فملی"، "فولاد و فملی"، "فولاد فملی")
function parseComparisonQuery(rawText, allSymbols) {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) return null;

  // فرمت دکمه شیشه‌ای cmp:sym1|sym2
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

  if (explicit && !body) {
    return { explicit: true, missingArgs: true };
  }

  // اگر صریح نیست، ابتدا مطمئن شو خود کل عبارت یک نماد تک نیست (مثلاً "های وب" یا "دارا یکم")
  if (!explicit && findSymbolExact(body, allSymbols)) {
    return null;
  }

  // ۱. جداسازی با جداکننده‌های رایج فارسی و انگلیسی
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

  // ۲. دو کلمه با فاصله (مثل "فولاد فملی" یا "/compare فولاد فملی")
  const tokens = body.split(/\s+/).filter(Boolean);
  if (tokens.length === 2) {
    const s1 = findSymbolExact(tokens[0], allSymbols);
    const s2 = findSymbolExact(tokens[1], allSymbols);
    if (explicit || (s1 && s2)) {
      return { explicit, raw1: tokens[0], raw2: tokens[1], stock1: s1, stock2: s2 };
    }
  }

  // ۳. حالت چندکلمه‌ای برای دستور صریح (مثل "/compare های وب همراه")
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

  if (explicit) {
    return { explicit: true, missingArgs: true };
  }

  return null;
}

function cleanAiText(text) {
  return String(text || '')
    .replace(/\*\*/g, '')
    .replace(/^#+\s*/gm, '')
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .trim();
}

async function callGemini(geminiKey, prompt) {
  if (!geminiKey) return null;
  try {
    const aiResponse = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${geminiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            maxOutputTokens: 350,
            temperature: 0.35,
          },
        }),
        signal: AbortSignal.timeout(9000),
      }
    );

    if (!aiResponse.ok) {
      console.error('Gemini HTTP Error:', aiResponse.status);
      return null;
    }

    const aiData = await aiResponse.json();
    const parts = aiData?.candidates?.[0]?.content?.parts || [];
    const text = parts.map((p) => p.text || '').join('\n').trim();
    return text ? cleanAiText(text) : null;
  } catch (err) {
    console.error('Gemini Error:', err?.message || err);
    return null;
  }
}

async function fetchCodalAnnouncements(brsKey, symbol) {
  // ۱. تلاش اول: API کدال در BrsApi (سریع و بدون بلاک IP)
  if (brsKey) {
    try {
      const url = `https://api.brsapi.ir/Codal/v2/Announcement.php?key=${brsKey}&l18=${encodeURIComponent(symbol)}`;
      const res = await fetch(url, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Accept: 'application/json, text/plain, */*',
        },
        signal: AbortSignal.timeout(5500),
      });

      if (res.ok) {
        const json = await res.json();
        if (json?.successful && Array.isArray(json.data) && json.data.length > 0) {
          return json.data.slice(0, 5).map((item) => ({
            title: String(item.title || '').trim(),
            date: String(item.date_publish || item.date_send || '').trim(),
            time: String(item.time_publish || item.time_send || '').trim(),
            link: item.link || item.link_pdf || null,
          }));
        }
      }
    } catch (err) {
      console.error('BrsApi Codal Error:', err?.message || err);
    }
  }

  // ۲. تلاش دوم (Fallback): جست‌وجوی مستقیم سایت کدال
  try {
    const url = `https://search.codal.ir/api/search/v2/q?Symbol=${encodeURIComponent(symbol)}&PageNumber=1`;
    const res = await fetch(url, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'application/json, text/plain, */*',
        Referer: 'https://www.codal.ir/',
      },
      signal: AbortSignal.timeout(5500),
    });

    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data?.Letters) && data.Letters.length > 0) {
        return data.Letters.slice(0, 5).map((item) => ({
          title: String(item.Title || '').trim(),
          date: String(item.PublishDateTime || '').trim(),
          time: '',
          link: item.Url ? `https://www.codal.ir${item.Url}` : null,
        }));
      }
    }
  } catch (err) {
    console.error('Direct Codal Error:', err?.message || err);
  }

  return [];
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
    if (datePart) {
      lines.push(`   🕒 <i>${escapeHtml(datePart)}</i>`);
    }
  });

  lines.push('');
  lines.push(`🔗 <a href="${searchLink}">مشاهده همه اطلاعیه‌ها در کدال</a>`);
  return lines.join('\n');
}

async function fetchSupabaseFinancials(symbol) {
  const rawUrl = String(process.env.SUPABASE_URL || '').trim();
  const supabaseKey = String(process.env.SUPABASE_ANON_KEY || '').trim();
  if (!rawUrl || !supabaseKey) {
    return { configured: false, monthly: [], quarterly: [] };
  }

  const baseUrl = new URL(rawUrl).origin;
  const headers = { apikey: supabaseKey };
  if (!supabaseKey.startsWith('sb_')) {
    headers.Authorization = `Bearer ${supabaseKey}`;
  }

  async function queryBySym(sym) {
    const url = `${baseUrl}/rest/v1/financial_reports?symbol=eq.${encodeURIComponent(sym)}&order=sort_order.asc`;
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(6000) });
    if (!res.ok) return [];
    const rows = await res.json();
    return Array.isArray(rows) ? rows : [];
  }

  try {
    const normSym = normalizePersian(symbol);
    let rows = await queryBySym(normSym);
    if (rows.length === 0) {
      const arabicSym = toArabicVariant(normSym);
      if (arabicSym !== normSym) {
        rows = await queryBySym(arabicSym);
      }
    }

    const normalized = rows.map((r) => ({
      period: String(r.period || '').trim(),
      report_type: r.report_type,
      revenue: toNullableNum(r.revenue),
      production: toNullableNum(r.production),
      net_profit: toNullableNum(r.net_profit),
    }));

    return {
      configured: true,
      monthly: normalized.filter((r) => r.report_type === 'monthly'),
      quarterly: normalized.filter((r) => r.report_type === 'quarterly'),
    };
  } catch (err) {
    console.error('Supabase Financials Error:', err?.message || err);
    return { configured: true, error: true, monthly: [], quarterly: [] };
  }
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

async function fetchAllSymbols(brsKey, forceRefresh = false) {
  const now = Date.now();
  const ttl = forceRefresh ? 15 * 1000 : 5 * 60 * 1000;
  if (cachedSymbols && now - lastFetchTime < ttl) {
    return cachedSymbols;
  }

  const brsRes = await fetch(
    `https://Api.BrsApi.ir/Tsetmc/AllSymbols.php?key=${brsKey}&type=1`,
    {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'application/json, text/plain, */*',
      },
      signal: AbortSignal.timeout(6500),
    }
  );

  const rawText = await brsRes.text();
  if (brsRes.ok) {
    const parsed = JSON.parse(rawText);
    if (Array.isArray(parsed)) {
      cachedSymbols = parsed;
      lastFetchTime = now;
    }
  }

  return cachedSymbols;
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(200).send('Bot is running');
  }

  const token = process.env.TELEGRAM_BOT_TOKEN;
  const geminiKey = process.env.GEMINI_API_KEY;
  const brsKey = process.env.BRSAPI_KEY;

  const defaultQuickButtons = buildDefaultQuickButtons();
  const siteBaseUrl = getSiteBaseUrl(req);

  async function sendChatAction(chatId, action = 'typing') {
    try {
      await fetch(`https://api.telegram.org/bot${token}/sendChatAction`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, action }),
        signal: AbortSignal.timeout(2500),
      });
    } catch {
      // ignore non-critical typing indicator failure
    }
  }

  async function sendTelegramMessage(
    chatId,
    text,
    replyMarkup = defaultQuickButtons,
    extraOptions = {}
  ) {
    const payload = {
      chat_id: chatId,
      text,
      parse_mode: 'HTML',
      ...extraOptions,
    };
    if (replyMarkup) {
      payload.reply_markup = replyMarkup;
    }

    const tgRes = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    if (!tgRes.ok) {
      delete payload.parse_mode;
      await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
    }
  }

  async function editTelegramMessage(chatId, messageId, text, replyMarkup) {
    const payload = {
      chat_id: chatId,
      message_id: messageId,
      text,
      parse_mode: 'HTML',
    };
    if (replyMarkup) {
      payload.reply_markup = replyMarkup;
    }

    const tgRes = await fetch(`https://api.telegram.org/bot${token}/editMessageText`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    return tgRes.ok;
  }

  try {
    let chatId = null;
    let messageId = null;
    let userText = '';
    let isCallback = false;

    // تشخیص پیام متنی یا کلیک روی دکمه شیشه‌ای
    if (req.body?.callback_query) {
      const cb = req.body.callback_query;
      isCallback = true;
      chatId = cb.message.chat.id;
      messageId = cb.message.message_id;
      userText = String(cb.data || '').trim();

      await fetch(`https://api.telegram.org/bot${token}/answerCallbackQuery`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ callback_query_id: cb.id }),
      });
    } else if (req.body?.message?.text) {
      chatId = req.body.message.chat.id;
      userText = req.body.message.text.trim();
    } else {
      return res.status(200).json({ ok: true });
    }

    // پاسخ به دستور /start
    if (userText === '/start') {
      await sendTelegramMessage(
        chatId,
        '<b>سلام! به بورس‌یار هوشمند خوش آمدید 📊</b>\n\n' +
          '🔹 <b>تحلیل یک نماد:</b> نام نماد را بفرستید (مثلاً <code>فولاد</code> یا <code>خودرو</code>)\n' +
          '⚔️ <b>مقایسه دو نماد:</b> هر دو نماد را بفرستید (مثلاً <code>فولاد با فملی</code> یا <code>/compare خودرو خساپا</code>)\n' +
          '🔥 <b>نبض لحظه‌ای بازار:</b> دستور <code>/market</code> را بزنید یا دکمه زیر را انتخاب کنید:',
        defaultQuickButtons
      );
      return res.status(200).json({ ok: true });
    }

    if (userText.startsWith('/start ')) {
      userText = decodeURIComponent(userText.replace('/start ', '').trim());
    }

    // نمایش حالت «در حال تایپ...»
    await sendChatAction(chatId, 'typing');

    // تشخیص دستورهای دکمه‌های ابزار هر سهم (بروزرسانی / کدال / بنیادی)
    let stockAction = null;
    let isRefreshStock = false;
    if (userText.startsWith('act:')) {
      const firstColon = userText.indexOf(':');
      const secondColon = userText.indexOf(':', firstColon + 1);
      if (secondColon !== -1) {
        const actionType = userText.slice(firstColon + 1, secondColon).trim();
        const actionSymbol = userText.slice(secondColon + 1).trim();
        if (actionSymbol && ['ref', 'codal', 'fund'].includes(actionType)) {
          stockAction = { type: actionType, symbol: actionSymbol };
          if (actionType === 'ref') {
            isRefreshStock = true;
            userText = actionSymbol;
          }
        }
      }
    }

    // تشخیص دستور نبض بازار (/market یا دکمه شیشه‌ای)
    const normCmd = normalizePersian(userText).toLowerCase();
    const isRefreshMarket = userText === 'cmd:refresh_market';
    const isMarketPulse =
      !stockAction &&
      (isRefreshMarket ||
        userText === 'cmd:market' ||
        /^\/market(?:@\S+)?$/i.test(userText) ||
        normCmd === 'نبضبازار' ||
        normCmd === 'بازار');

    // ۱. دریافت اطلاعات لحظه‌ای کل بازار از BrsApi
    let symbols = null;
    try {
      symbols = await fetchAllSymbols(brsKey, isRefreshMarket || isRefreshStock);
    } catch (brsErr) {
      console.error('BrsApi Error:', brsErr);
      symbols = cachedSymbols;
    }

    // حالت ۰: دکمه‌های کدال و بنیادی برای یک نماد
    if (stockAction && (stockAction.type === 'codal' || stockAction.type === 'fund')) {
      const matched = findSymbolExact(stockAction.symbol, symbols);
      const sym = matched ? getSymbolCode(matched) : stockAction.symbol;
      const compName = matched ? getCompanyName(matched) : '';

      const navRow = [{ text: `📊 تحلیل ${sym}`, callback_data: sym }];
      if (stockAction.type === 'codal') {
        const fundCb = makeActionCallback('fund', sym);
        if (fundCb) navRow.push({ text: '📑 بنیادی', callback_data: fundCb });
      } else {
        const codalCb = makeActionCallback('codal', sym);
        if (codalCb) navRow.push({ text: '📰 کدال', callback_data: codalCb });
      }
      const rows = [navRow, [{ text: '🔥 نبض بازار', callback_data: 'cmd:market' }]];
      if (siteBaseUrl) {
        rows[1].push({ text: '🌐 سایت', url: siteBaseUrl });
      }

      if (stockAction.type === 'codal') {
        const announcements = await fetchCodalAnnouncements(brsKey, sym);
        const msg = formatCodalMessage(sym, compName, announcements);
        await sendTelegramMessage(
          chatId,
          msg,
          { inline_keyboard: rows },
          { disable_web_page_preview: true }
        );
      } else {
        const finData = await fetchSupabaseFinancials(sym);
        const msg = formatFinancialsMessage(sym, compName, finData);
        await sendTelegramMessage(
          chatId,
          msg,
          { inline_keyboard: rows },
          { disable_web_page_preview: true }
        );
      }
      return res.status(200).json({ ok: true });
    }

    // حالت الف: نبض لحظه‌ای بازار
    if (isMarketPulse) {
      const pulse = buildMarketPulse(symbols);
      if (isRefreshMarket && isCallback && messageId) {
        const edited = await editTelegramMessage(chatId, messageId, pulse.text, pulse.replyMarkup);
        if (!edited) {
          // اگر متن تغییری نکرده باشد تلگرام 400 برمی‌گرداند؛ نیازی به ارسال پیام تکراری نیست
        }
      } else {
        await sendTelegramMessage(chatId, pulse.text, pulse.replyMarkup);
      }
      return res.status(200).json({ ok: true });
    }

    // حالت ب: مقایسه دو نماد
    const compareReq = parseComparisonQuery(userText, symbols);
    if (compareReq) {
      if (compareReq.missingArgs || compareReq.invalid) {
        await sendTelegramMessage(
          chatId,
          '⚔️ برای مقایسه دو سهم، نام هر دو نماد را کنار هم بفرستید:\nمثلاً: <code>فولاد با فملی</code> یا <code>/compare خودرو خساپا</code>',
          defaultQuickButtons
        );
        return res.status(200).json({ ok: true });
      }

      if (!compareReq.stock1 || !compareReq.stock2) {
        const missing = [];
        if (!compareReq.stock1) missing.push(`«${escapeHtml(compareReq.raw1)}»`);
        if (!compareReq.stock2) missing.push(`«${escapeHtml(compareReq.raw2)}»`);
        await sendTelegramMessage(
          chatId,
          `❌ نماد ${missing.join(' و ')} در لیست بورس پیدا نشد.\nلطفاً نام دقیق دو نماد را وارد کنید (مثلاً: <code>فولاد با فملی</code>).`,
          defaultQuickButtons
        );
        return res.status(200).json({ ok: true });
      }

      const norm1 = normalizePersian(getSymbolCode(compareReq.stock1));
      const norm2 = normalizePersian(getSymbolCode(compareReq.stock2));

      // اگر کاربر دو بار همان یک نماد را فرستاد، تحلیل تک‌نماد را نشان بده
      if (norm1 === norm2) {
        userText = getSymbolCode(compareReq.stock1);
      } else {
        const m1 = computeStockMetrics(compareReq.stock1);
        const m2 = computeStockMetrics(compareReq.stock2);
        const card = formatComparisonCard(m1, m2);

        const cmpPrompt = `تو یک تحلیل‌گر حرفه‌ای بورس تهران هستی. آمار دقیق و محاسبه‌شده امروز دو نماد زیر را مقایسه کن:
نماد اول: ${JSON.stringify(buildMetricsSummaryForAi(m1))}
نماد دوم: ${JSON.stringify(buildMetricsSummaryForAi(m2))}

قوانین بسیار مهم:
- فقط از همین اعداد محاسبه‌شده استفاده کن و هیچ عددی از خودت نساز یا دوباره ضرب و تقسیم نکن.
- حداکثر در ۳ جمله کوتاه، شفاف و حرفه‌ای به فارسی بگو کدام نماد امروز در تابلوخوانی، جریان پول حقیقی و ارزش‌گذاری (در صورت وجود P/E) وضعیت بهتری دارد و نکته کلیدی مقایسه چیست.
- فقط متن ساده فارسی بنویس (بدون هیچ علامت مارک‌داون مثل ** یا # و بدون تگ HTML).`;

        const aiVerdict = await callGemini(geminiKey, cmpPrompt);
        let msg = card;
        if (aiVerdict) {
          msg += `\n\n🤖 <b>جمع‌بندی مقایسه:</b>\n${escapeHtml(aiVerdict)}`;
        }
        msg += '\n\n⚠️ <i>این مقایسه صرفاً آموزشی است و سیگنال خرید یا فروش محسوب نمی‌شود.</i>';

        // دکمه‌های زیر مقایسه: مشاهده جداگانه هر دو سهم + ۳ هم‌صنعت دیگر + نبض بازار
        const relatedPeers = buildRelatedButtons(compareReq.stock1, symbols, 3, [norm2]);
        const rows = [
          [
            { text: `${getSectorEmoji(m1.sector, m1.isFund)} تحلیل ${m1.symbol}`, callback_data: m1.symbol },
            { text: `${getSectorEmoji(m2.sector, m2.isFund)} تحلیل ${m2.symbol}`, callback_data: m2.symbol },
          ],
        ];
        if (relatedPeers.isRelated && relatedPeers.items.length > 0) {
          rows.push(
            relatedPeers.items.slice(0, 3).map((b) => ({
              text: `${b.emoji} ${b.symbol}`,
              callback_data: b.symbol,
            }))
          );
        }
        rows.push([{ text: '🔥 نبض بازار', callback_data: 'cmd:market' }]);

        await sendTelegramMessage(chatId, msg, { inline_keyboard: rows });
        return res.status(200).json({ ok: true });
      }
    }

    // حالت ج: تحلیل تک‌نماد با محاسبه دقیق تابلوخوانی در کد + جمع‌بندی هوشمند Gemini
    const stockData = findSymbolExact(userText, symbols);

    if (!stockData) {
      await sendTelegramMessage(
        chatId,
        `❌ نماد <b>«${escapeHtml(userText)}»</b> پیدا نشد.\n\n` +
          '• برای تحلیل یک سهم، <b>فقط نام نماد</b> را بفرستید (مثلاً: <code>فولاد</code>)\n' +
          '• برای مقایسه دو سهم: <code>فولاد با فملی</code>\n' +
          '• برای وضعیت کل بازار: <code>/market</code>',
        defaultQuickButtons
      );
      return res.status(200).json({ ok: true });
    }

    const metrics = computeStockMetrics(stockData);
    const card = formatStockCard(metrics);

    const prompt = `تو یک تحلیل‌گر حرفه‌ای بورس تهران هستی. آمار دقیق و محاسبه‌شده امروز نماد «${metrics.symbol}» (${metrics.name}) به شرح زیر است:
${JSON.stringify(buildMetricsSummaryForAi(metrics))}

قوانین بسیار مهم:
- تمام اعداد بالا دقیق و قطعی هستند؛ هیچ عددی را دوباره حساب نکن و فقط از همین اعداد برای تفسیر استفاده کن.
- در ۲ تا ۳ جمله کوتاه، شفاف و کاربردی به فارسی، وضعیت تقاضا/عرضه، جریان پول حقیقی و جمع‌بندی معاملات امروز سهم را تحلیل کن.
- فقط متن ساده فارسی بنویس (بدون هیچ علامت مارک‌داون مثل ** یا # و بدون تگ HTML).`;

    const aiInsight = await callGemini(geminiKey, prompt);

    let finalMessage = card;
    if (aiInsight) {
      finalMessage += `\n\n🤖 <b>تحلیل هوشمند:</b>\n${escapeHtml(aiInsight)}`;
    } else {
      finalMessage += '\n\nℹ️ <i>آمار لحظه‌ای تابلو با دقت محاسبه شد (تحلیل متنی موقتاً در دسترس نبود).</i>';
    }
    finalMessage += '\n\n⚠️ <i>این تحلیل صرفاً آموزشی است و سیگنال خرید یا فروش محسوب نمی‌شود.</i>';

    // ساخت دکمه‌های پویا از نمادهای هم‌صنعت و مرتبط + نوار ابزار سهم + مقایسه سریع و نبض بازار
    const related = buildRelatedButtons(stockData, symbols, 6, [], siteBaseUrl);
    if (related.isRelated) {
      const sectorSuffix = related.sectorName ? ` (${escapeHtml(related.sectorName)})` : '';
      const label = related.usedRelatedExpansion
        ? `نمادهای هم‌صنعت و مرتبط${sectorSuffix}`
        : `نمادهای هم‌صنعت${sectorSuffix}`;
      finalMessage += `\n\n🏭 <b>${label}:</b>`;
    }

    if (isRefreshStock && isCallback && messageId) {
      await editTelegramMessage(chatId, messageId, finalMessage, related.replyMarkup);
    } else {
      await sendTelegramMessage(chatId, finalMessage, related.replyMarkup);
    }
    return res.status(200).json({ ok: true });
  } catch (error) {
    console.error('Error:', error);
    return res.status(200).json({ ok: true });
  }
};
