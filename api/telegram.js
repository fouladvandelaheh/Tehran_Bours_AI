// حافظه موقت ۵ دقیقه‌ای برای سرعت بالا
let cachedSymbols = null;
let lastFetchTime = 0;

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

function getSymbolCode(item) {
  return String(item?.l18 || item?.symbol || '').trim();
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

function buildKeyboardFromItems(items) {
  if (!items || items.length === 0) return null;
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
  return { inline_keyboard: rows };
}

function buildDefaultQuickButtons(excludeNormSymbol = '') {
  const filtered = DEFAULT_QUICK_SYMBOLS.filter(
    (item) => normalizePersian(item.symbol) !== excludeNormSymbol
  );
  return buildKeyboardFromItems(filtered);
}

function buildRelatedButtons(stockData, allSymbols, maxCount = 6) {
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
  const seenExact = new Set([targetNorm]);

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
    return {
      replyMarkup: buildDefaultQuickButtons(targetNorm),
      sectorName: targetSectorName,
      isRelated: false,
      usedRelatedExpansion: false,
    };
  }

  return {
    replyMarkup: buildKeyboardFromItems(selected),
    sectorName: targetSectorName,
    isRelated: true,
    usedRelatedExpansion,
  };
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(200).send('Bot is running');
  }

  const token = process.env.TELEGRAM_BOT_TOKEN;
  const geminiKey = process.env.GEMINI_API_KEY;
  const brsKey = process.env.BRSAPI_KEY;

  const defaultQuickButtons = buildDefaultQuickButtons();

  async function sendTelegramMessage(chatId, text, replyMarkup = defaultQuickButtons) {
    const payload = {
      chat_id: chatId,
      text: text,
      parse_mode: 'HTML',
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

  try {
    let chatId = null;
    let userText = '';

    // تشخیص پیام متنی یا کلیک روی دکمه شیشه‌ای
    if (req.body?.callback_query) {
      const cb = req.body.callback_query;
      chatId = cb.message.chat.id;
      userText = cb.data.trim();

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
        '<b>سلام! به بورس‌یار هوشمند خوش آمدید 📊</b>\n\nبرای دریافت قیمت لحظه‌ای و تحلیل تابلوخوانی، <b>فقط نام نماد</b> را بفرستید (مثلاً: <code>فولاد</code> یا <code>خودرو</code>) و کلمه اضافه‌ای کنارش ننویسید.\n\nیا یکی از نمادهای پرطرفدار زیر را انتخاب کنید:',
        defaultQuickButtons
      );
      return res.status(200).json({ ok: true });
    }

    if (userText.startsWith('/start ')) {
      userText = decodeURIComponent(userText.replace('/start ', '').trim());
    }

    // ۱. دریافت اطلاعات لحظه‌ای از BrsApi
    let stockData = null;

    try {
      const now = Date.now();
      if (!cachedSymbols || now - lastFetchTime > 5 * 60 * 1000) {
        const brsRes = await fetch(
          `https://Api.BrsApi.ir/Tsetmc/AllSymbols.php?key=${brsKey}&type=1`,
          {
            headers: {
              'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
              Accept: 'application/json, text/plain, */*',
            },
            signal: AbortSignal.timeout(6000),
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
      }

      if (cachedSymbols) {
        const target = normalizePersian(userText);
        stockData = cachedSymbols.find(
          (item) => normalizePersian(item.l18 || item.symbol) === target
        );
      }
    } catch (brsErr) {
      console.error('BrsApi Error:', brsErr);
    }

    if (!stockData) {
      await sendTelegramMessage(
        chatId,
        `❌ نماد <b>«${escapeHtml(userText)}»</b> پیدا نشد.\nلطفاً <b>فقط نام نماد</b> را بدون کلمات اضافه وارد کنید (مثلاً: <code>فولاد</code>) یا از دکمه‌های زیر استفاده کنید.`,
        defaultQuickButtons
      );
      return res.status(200).json({ ok: true });
    }

    // ۲. ارسال دیتای لحظه‌ای به Gemini با فرمت HTML
    const prompt = `تو یک تحلیل‌گر حرفه‌ای بورس تهران هستی. اطلاعات لحظه‌ای تابلوی نماد «${stockData.l18}» (${stockData.l30}) به شرح زیر است:
${JSON.stringify(stockData)}

فقط بر اساس همین اعداد واقعی، یک گزارش فارسی، شیک و خوانا (حداکثر در ۸ خط) با قالب دقیق زیر بنویس:
- برای بولد کردن تیترها فقط از تگ <b>متن</b> استفاده کن و به هیچ عنوان از علامت ** یا # استفاده نکن.
- ساختار پیام این‌طور باشد:
📊 <b>تحلیل لحظه‌ای نماد ${stockData.l18}</b> (${stockData.l30})

💰 <b>قیمت‌ها:</b> آخرین معامله (pl) و قیمت پایانی (pc) با درصد تغییرات به ریال
📈 <b>حجم و تابلوخوانی:</b> حجم معاملات (tvol) و تحلیل کوتاه قدرت خریدار/فروشنده حقیقی و حقوقی
🎯 <b>جمع‌بندی امروز:</b> یک جمله شفاف از وضعیت فعلی سهم

⚠️ <i>این تحلیل صرفاً آموزشی است و سیگنال خرید یا فروش محسوب نمی‌شود.</i>`;

    const aiResponse = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${geminiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
        }),
      }
    );

    const aiData = await aiResponse.json();
    const analysis =
      aiData?.candidates?.[0]?.content?.parts?.[0]?.text ||
      `خطای گوگل: ${aiData?.error?.message || JSON.stringify(aiData)}`;

    // ۳. ساخت دکمه‌های پویا از نمادهای هم‌صنعت و مرتبط
    const related = buildRelatedButtons(stockData, cachedSymbols, 6);
    let finalMessage = analysis;
    if (related.isRelated) {
      const sectorSuffix = related.sectorName ? ` (${escapeHtml(related.sectorName)})` : '';
      const label = related.usedRelatedExpansion
        ? `نمادهای هم‌صنعت و مرتبط${sectorSuffix}`
        : `نمادهای هم‌صنعت${sectorSuffix}`;
      finalMessage = `${analysis}\n\n🏭 <b>${label}:</b>`;
    }

    await sendTelegramMessage(chatId, finalMessage, related.replyMarkup);
    return res.status(200).json({ ok: true });
  } catch (error) {
    console.error('Error:', error);
    return res.status(200).json({ ok: true });
  }
};
