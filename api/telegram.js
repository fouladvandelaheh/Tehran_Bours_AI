const {
  normalizePersian,
  escapeHtml,
  getSymbolCode,
  getCompanyName,
  getSectorEmoji,
  isFundItem,
  makeActionCallback,
  formatFixed,
  formatInt,
  formatPercent,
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
} = require('../lib/telegram_analytics');

const {
  fetchAllSymbols,
  getCachedSymbolsSnapshot,
  fetchSymbolHistory,
  fetchCodalAnnouncements,
  fetchSupabaseFinancials,
  getWatchlist,
  addToWatchlist,
  removeFromWatchlist,
  toggleWatchlist,
  callGemini,
} = require('../lib/telegram_services');

let commandsRegistered = false;

// مقایسه امن توکن امنیتی Webhook برای جلوگیری از Timing Attack
function safeCompare(a, b) {
  const s1 = String(a || '');
  const s2 = String(b || '');
  if (s1.length !== s2.length) return false;
  let diff = 0;
  for (let i = 0; i < s1.length; i++) {
    diff |= s1.charCodeAt(i) ^ s2.charCodeAt(i);
  }
  return diff === 0;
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

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(200).send('Bot is running');
  }

  // اعتبارسنجی اختیاری Webhook Secret Token (در صورت تنظیم TELEGRAM_WEBHOOK_SECRET در Vercel)
  const expectedSecret = String(process.env.TELEGRAM_WEBHOOK_SECRET || '').trim();
  if (expectedSecret) {
    const incomingSecret = String(req.headers?.['x-telegram-bot-api-secret-token'] || '').trim();
    if (!incomingSecret || !safeCompare(incomingSecret, expectedSecret)) {
      return res.status(401).json({ ok: false, error: 'Unauthorized webhook request' });
    }
  }

  const token = process.env.TELEGRAM_BOT_TOKEN;
  const geminiKey = process.env.GEMINI_API_KEY;
  const brsKey = process.env.BRSAPI_KEY;

  const defaultQuickButtons = buildDefaultQuickButtons();
  const siteBaseUrl = getSiteBaseUrl(req);

  async function tgCall(method, payload, timeoutMs = 6000) {
    return fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs),
    });
  }

  async function ensureBotCommands() {
    if (commandsRegistered || !token) return;
    commandsRegistered = true;
    try {
      await tgCall(
        'setMyCommands',
        {
          commands: [
            { command: 'start', description: '🏠 منوی اصلی و فعال‌سازی دکمه‌ها' },
            { command: 'market', description: '🔥 نبض لحظه‌ای بازار و ورود پول' },
            { command: 'filter', description: '🔍 فیلترهای آماده تابلوخوانی' },
            { command: 'watch', description: '⭐ دیده‌بان شخصی سهام من' },
            { command: 'compare', description: '⚔️ مقایسه دو نماد (مثلاً: فولاد فملی)' },
            { command: 'help', description: '📖 راهنمای تمام امکانات بات' },
          ],
        },
        3000
      );
    } catch {
      commandsRegistered = false;
    }
  }

  async function sendChatAction(chatId, action = 'typing') {
    try {
      await tgCall('sendChatAction', { chat_id: chatId, action }, 2500);
    } catch {
      // ignore non-critical typing indicator failure
    }
  }

  async function answerCallback(callbackQueryId, text = '', showAlert = false) {
    try {
      const payload = { callback_query_id: callbackQueryId };
      if (text) payload.text = text;
      if (showAlert) payload.show_alert = true;
      await tgCall('answerCallbackQuery', payload, 3500);
    } catch {
      // ignore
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
    if (replyMarkup) payload.reply_markup = replyMarkup;

    const tgRes = await tgCall('sendMessage', payload, 8000);
    if (!tgRes.ok) {
      delete payload.parse_mode;
      await tgCall('sendMessage', payload, 8000);
    }
  }

  async function editTelegramMessage(chatId, messageId, text, replyMarkup, extraOptions = {}) {
    const payload = {
      chat_id: chatId,
      message_id: messageId,
      text,
      parse_mode: 'HTML',
      ...extraOptions,
    };
    if (replyMarkup) payload.reply_markup = replyMarkup;
    const tgRes = await tgCall('editMessageText', payload, 8000);
    return tgRes.ok;
  }

  async function editTelegramReplyMarkup(chatId, messageId, replyMarkup) {
    try {
      const tgRes = await tgCall(
        'editMessageReplyMarkup',
        { chat_id: chatId, message_id: messageId, reply_markup: replyMarkup },
        5000
      );
      return tgRes.ok;
    } catch {
      return false;
    }
  }

  async function sendTelegramPhoto(chatId, photoUrl, caption, replyMarkup) {
    const payload = {
      chat_id: chatId,
      photo: photoUrl,
      caption,
      parse_mode: 'HTML',
    };
    if (replyMarkup) payload.reply_markup = replyMarkup;
    const tgRes = await tgCall('sendPhoto', payload, 12000);
    return tgRes.ok;
  }

  // ساخت پیام کامل تحلیل تک‌نماد (برای نمایش اولیه و دکمه بروزرسانی)
  async function renderSingleStock(stockData, symbols, chatId) {
    const metrics = computeStockMetrics(stockData);
    const card = formatStockCard(metrics);

    const prompt = `تو یک تحلیل‌گر حرفه‌ای بورس تهران هستی. آمار دقیق و محاسبه‌شده امروز نماد «${metrics.symbol}» (${metrics.name}) به شرح زیر است:
${JSON.stringify(buildMetricsSummaryForAi(metrics))}

قوانین بسیار مهم:
- تمام اعداد بالا دقیق و قطعی هستند؛ هیچ عددی را دوباره حساب نکن و فقط از همین اعداد برای تفسیر استفاده کن.
- در ۲ تا ۳ جمله کوتاه، شفاف و کاربردی به فارسی، وضعیت تقاضا/عرضه، جریان پول حقیقی و جمع‌بندی معاملات امروز سهم را تحلیل کن.
- فقط متن ساده فارسی بنویس (بدون هیچ علامت مارک‌داون مثل ** یا # و بدون تگ HTML).`;

    const [aiInsight, watchState] = await Promise.all([
      callGemini(geminiKey, prompt),
      getWatchlist(chatId),
    ]);

    const normTarget = normalizePersian(metrics.symbol);
    const isWatched = watchState.symbols.some((s) => normalizePersian(s) === normTarget);

    let finalMessage = card;
    if (aiInsight) {
      finalMessage += `\n\n🤖 <b>تحلیل هوشمند:</b>\n${escapeHtml(aiInsight)}`;
    } else {
      finalMessage +=
        '\n\nℹ️ <i>آمار لحظه‌ای تابلو با دقت محاسبه شد (تحلیل متنی موقتاً در دسترس نبود).</i>';
    }
    finalMessage += '\n\n⚠️ <i>این تحلیل صرفاً آموزشی است و سیگنال خرید یا فروش محسوب نمی‌شود.</i>';

    const related = buildRelatedButtons(stockData, symbols, 6, [], siteBaseUrl, isWatched);
    if (related.isRelated) {
      const sectorSuffix = related.sectorName ? ` (${escapeHtml(related.sectorName)})` : '';
      const label = related.usedRelatedExpansion
        ? `نمادهای هم‌صنعت و مرتبط${sectorSuffix}`
        : `نمادهای هم‌صنعت${sectorSuffix}`;
      finalMessage += `\n\n🏭 <b>${label}:</b>`;
    }

    return { text: finalMessage, replyMarkup: related.replyMarkup };
  }

  // دریافت لیست نمادها با مدیریت خطا
  async function loadSymbols(forceRefresh = false) {
    try {
      return await fetchAllSymbols(brsKey, forceRefresh);
    } catch (brsErr) {
      console.error('BrsApi Error:', brsErr?.message || brsErr);
      return getCachedSymbolsSnapshot();
    }
  }

  try {
    // ─────────────────────────────────────────────
    // ۱. پشتیبانی از حالت Inline در گروه‌ها و چت‌ها (@BotUsername فولاد)
    // ─────────────────────────────────────────────
    if (req.body?.inline_query) {
      const iq = req.body.inline_query;
      const symbols = await loadSymbols(false);
      const results = buildInlineResults(iq.query || '', symbols);
      await tgCall(
        'answerInlineQuery',
        {
          inline_query_id: iq.id,
          results,
          cache_time: 60,
          is_personal: false,
        },
        6000
      );
      return res.status(200).json({ ok: true });
    }

    let chatId = null;
    let messageId = null;
    let callbackId = null;
    let userText = '';
    let isCallback = false;

    if (req.body?.callback_query) {
      const cb = req.body.callback_query;
      isCallback = true;
      callbackId = cb.id;
      chatId = cb.message?.chat?.id;
      messageId = cb.message?.message_id;
      userText = String(cb.data || '').trim();
      if (!chatId) {
        await answerCallback(callbackId);
        return res.status(200).json({ ok: true });
      }
    } else if (req.body?.message?.text) {
      chatId = req.body.message.chat.id;
      userText = req.body.message.text.trim();
    } else {
      return res.status(200).json({ ok: true });
    }

    // برای دکمه تاگل دیده‌بان، جواب toast اختصاصی بعد از تغییر وضعیت ارسال می‌شود
    const isWatchToggleCallback = isCallback && userText.startsWith('act:watch:');
    if (isCallback && !isWatchToggleCallback) {
      await answerCallback(callbackId);
    }

    // ─────────────────────────────────────────────
    // ۲. دستور /start (فعال‌سازی منوی دائمی پایین صفحه + معرفی تمام امکانات)
    // ─────────────────────────────────────────────
    if (userText === '/start') {
      await ensureBotCommands();
      await sendTelegramMessage(
        chatId,
        '<b>خوش آمدید به بورس‌یار هوشمند 📊</b>\nمنوی دسترسی سریع در پایین صفحه فعال شد 👇',
        buildPersistentMainKeyboard()
      );
      const welcome = buildWelcomeOrHelpMessage(true, siteBaseUrl);
      await sendTelegramMessage(chatId, welcome.text, welcome.replyMarkup);
      return res.status(200).json({ ok: true });
    }

    if (userText.startsWith('/start ')) {
      userText = decodeURIComponent(userText.replace('/start ', '').trim());
    }

    const normText = normalizePersian(userText).toLowerCase();

    // ─────────────────────────────────────────────
    // ۳. منوها و راهنمای بدون نیاز به API بازار
    // ─────────────────────────────────────────────
    if (
      userText === 'cmd:help' ||
      /^\/(help|menu)(?:@\S+)?$/i.test(userText) ||
      userText === '📖 راهنمای امکانات' ||
      normText === 'راهنما' ||
      normText === 'منو' ||
      normText === 'راهنمایامکانات'
    ) {
      await ensureBotCommands();
      const help = buildWelcomeOrHelpMessage(false, siteBaseUrl);
      await sendTelegramMessage(chatId, help.text, help.replyMarkup);
      return res.status(200).json({ ok: true });
    }

    if (
      userText === 'cmd:filters' ||
      /^\/filters?(?:@\S+)?$/i.test(userText) ||
      userText === '🔍 فیلترهای آماده' ||
      normText === 'فیلتر' ||
      normText === 'فیلترها' ||
      normText === 'فیلترهایاماده'
    ) {
      const menu = buildFiltersMenu();
      await sendTelegramMessage(chatId, menu.text, menu.replyMarkup);
      return res.status(200).json({ ok: true });
    }

    if (userText === 'cmd:compare_guide' || userText === '⚔️ مقایسه دو سهم') {
      const guide = buildCompareGuideMessage();
      await sendTelegramMessage(chatId, guide.text, guide.replyMarkup);
      return res.status(200).json({ ok: true });
    }

    if (userText === '📊 نمادهای شاخص' || normText === 'نمادهایشاخص') {
      const flagship = buildFlagshipSymbolsMessage();
      await sendTelegramMessage(chatId, flagship.text, flagship.replyMarkup);
      return res.status(200).json({ ok: true });
    }

    // ─────────────────────────────────────────────
    // ۴. تشخیص اکشن‌های دکمه‌های زیر سهم (بروزرسانی / تکنیکال / نمودار / کدال / بنیادی / دیده‌بان)
    // ─────────────────────────────────────────────
    let stockAction = null;
    let isRefreshStock = false;
    if (userText.startsWith('act:')) {
      const firstColon = userText.indexOf(':');
      const secondColon = userText.indexOf(':', firstColon + 1);
      if (secondColon !== -1) {
        const actionType = userText.slice(firstColon + 1, secondColon).trim();
        const actionSymbol = userText.slice(secondColon + 1).trim();
        if (actionSymbol && ['ref', 'tech', 'chart', 'codal', 'fund', 'watch'].includes(actionType)) {
          stockAction = { type: actionType, symbol: actionSymbol };
          if (actionType === 'ref') {
            isRefreshStock = true;
            userText = actionSymbol;
          }
        }
      }
    }

    // تشخیص فیلترهای آماده (flt:<type> یا flt:<type>:ref)
    let filterAction = null;
    if (userText.startsWith('flt:')) {
      const parts = userText.split(':');
      if (parts[1]) {
        filterAction = { type: parts[1], refresh: parts[2] === 'ref' };
      }
    }

    // تشخیص دیده‌بان شخصی (/watch، دکمه پایین صفحه، /watch add/del)
    let watchCommand = null;
    if (
      userText === 'cmd:watch' ||
      userText === 'cmd:refresh_watch' ||
      userText === '⭐ دیده‌بان من' ||
      /^\/watch(?:list)?(?:@\S+)?$/i.test(userText) ||
      normText === 'دیدهبان' ||
      normText === 'دیدهبانمن'
    ) {
      watchCommand = { mode: 'list', refresh: userText === 'cmd:refresh_watch' };
    } else if (/^\/watch(?:list)?(?:@\S+)?\s+(add|del|rm|remove|افزودن|حذف)\s+(.+)$/i.test(userText)) {
      const m = userText.match(
        /^\/watch(?:list)?(?:@\S+)?\s+(add|del|rm|remove|افزودن|حذف)\s+(.+)$/i
      );
      const op = m[1].toLowerCase();
      watchCommand = {
        mode: op === 'add' || op === 'افزودن' ? 'add' : 'del',
        symbol: m[2].trim(),
      };
    }

    // تشخیص نبض بازار
    const isRefreshMarket = userText === 'cmd:refresh_market';
    const isMarketPulse =
      !stockAction &&
      !filterAction &&
      !watchCommand &&
      (isRefreshMarket ||
        userText === 'cmd:market' ||
        userText === '🔥 نبض بازار' ||
        /^\/market(?:@\S+)?$/i.test(userText) ||
        normText === 'نبضبازار' ||
        normText === 'بازار');

    // ارسال حالت «در حال تایپ...» یا «در حال ارسال عکس...»
    if (!isWatchToggleCallback) {
      await sendChatAction(chatId, stockAction?.type === 'chart' ? 'upload_photo' : 'typing');
    }

    const forceRefreshBrs =
      isRefreshMarket ||
      isRefreshStock ||
      Boolean(filterAction?.refresh) ||
      Boolean(watchCommand?.refresh);

    const symbols = await loadSymbols(forceRefreshBrs);

    // ─────────────────────────────────────────────
    // ۵. تاگل دیده‌بان از دکمه زیر هر سهم (آپدیت زنده دکمه + Toast)
    // ─────────────────────────────────────────────
    if (stockAction && stockAction.type === 'watch') {
      const matched = findSymbolExact(stockAction.symbol, symbols);
      const sym = matched ? getSymbolCode(matched) : stockAction.symbol;
      const result = await toggleWatchlist(chatId, sym);

      if (!result.ok && result.reason === 'limit') {
        await answerCallback(
          callbackId,
          `حداکثر ${result.max} نماد در دیده‌بان قابل ذخیره است.`,
          true
        );
        return res.status(200).json({ ok: true });
      }

      const toast = result.watched
        ? `✅ ${sym} به دیده‌بان اضافه شد`
        : `🗑 ${sym} از دیده‌بان حذف شد`;
      await answerCallback(callbackId, toast, false);

      // آپدیت زنده برچسب دکمه زیر همان پیام
      if (matched && messageId) {
        const updatedButtons = buildRelatedButtons(
          matched,
          symbols,
          6,
          [],
          siteBaseUrl,
          result.watched
        );
        await editTelegramReplyMarkup(chatId, messageId, updatedButtons.replyMarkup);
      }
      return res.status(200).json({ ok: true });
    }

    // ─────────────────────────────────────────────
    // ۶. نمایش و مدیریت دیده‌بان شخصی (/watch)
    // ─────────────────────────────────────────────
    if (watchCommand) {
      if (watchCommand.mode === 'add') {
        const matched = findSymbolExact(watchCommand.symbol, symbols);
        if (!matched) {
          await sendTelegramMessage(
            chatId,
            `❌ نماد «${escapeHtml(watchCommand.symbol)}» پیدا نشد تا به دیده‌بان اضافه شود.`,
            defaultQuickButtons
          );
          return res.status(200).json({ ok: true });
        }
        const sym = getSymbolCode(matched);
        const addRes = await addToWatchlist(chatId, sym);
        if (!addRes.ok && addRes.reason === 'limit') {
          await sendTelegramMessage(
            chatId,
            `⚠️ حداکثر ${addRes.max} نماد می‌توانید در دیده‌بان داشته باشید.`,
            defaultQuickButtons
          );
          return res.status(200).json({ ok: true });
        }
        const view = buildWatchlistMessage(addRes.symbols, symbols, addRes.isMemoryFallback);
        await sendTelegramMessage(
          chatId,
          `✅ نماد <b>${escapeHtml(sym)}</b> به دیده‌بان اضافه شد.\n\n${view.text}`,
          view.replyMarkup
        );
        return res.status(200).json({ ok: true });
      }

      if (watchCommand.mode === 'del') {
        const rmRes = await removeFromWatchlist(chatId, watchCommand.symbol);
        const view = buildWatchlistMessage(rmRes.symbols, symbols, rmRes.isMemoryFallback);
        await sendTelegramMessage(
          chatId,
          `🗑 نماد <b>${escapeHtml(watchCommand.symbol)}</b> از دیده‌بان حذف شد.\n\n${view.text}`,
          view.replyMarkup
        );
        return res.status(200).json({ ok: true });
      }

      const wl = await getWatchlist(chatId);
      const view = buildWatchlistMessage(wl.symbols, symbols, wl.isMemoryFallback);
      if (watchCommand.refresh && isCallback && messageId) {
        await editTelegramMessage(chatId, messageId, view.text, view.replyMarkup);
      } else {
        await sendTelegramMessage(chatId, view.text, view.replyMarkup);
      }
      return res.status(200).json({ ok: true });
    }

    // ─────────────────────────────────────────────
    // ۷. فیلترهای آماده تابلوخوانی
    // ─────────────────────────────────────────────
    if (filterAction) {
      const fltRes = runMarketFilter(filterAction.type, symbols);
      if (filterAction.refresh && isCallback && messageId) {
        await editTelegramMessage(chatId, messageId, fltRes.text, fltRes.replyMarkup);
      } else {
        await sendTelegramMessage(chatId, fltRes.text, fltRes.replyMarkup);
      }
      return res.status(200).json({ ok: true });
    }

    // ─────────────────────────────────────────────
    // ۸. اکشن‌های تخصصی هر سهم: تکنیکال / نمودار تصویری / کدال / بنیادی
    // ─────────────────────────────────────────────
    if (stockAction && ['tech', 'chart', 'codal', 'fund'].includes(stockAction.type)) {
      const matched = findSymbolExact(stockAction.symbol, symbols);
      const sym = matched ? getSymbolCode(matched) : stockAction.symbol;
      const compName = matched ? getCompanyName(matched) : '';
      const currentMetrics = matched ? computeStockMetrics(matched) : null;

      function buildSubNavKeyboard(currentTab) {
        const row1 = [{ text: `📊 تابلو ${sym}`, callback_data: sym }];
        if (currentTab !== 'tech') {
          const cb = makeActionCallback('tech', sym);
          if (cb) row1.push({ text: '📈 تکنیکال', callback_data: cb });
        }
        if (currentTab !== 'chart') {
          const cb = makeActionCallback('chart', sym);
          if (cb) row1.push({ text: '📉 نمودار', callback_data: cb });
        }
        const row2 = [];
        if (currentTab !== 'codal') {
          const cb = makeActionCallback('codal', sym);
          if (cb) row2.push({ text: '📰 کدال', callback_data: cb });
        }
        if (currentTab !== 'fund') {
          const cb = makeActionCallback('fund', sym);
          if (cb) row2.push({ text: '📑 بنیادی', callback_data: cb });
        }
        row2.push({ text: '🔥 نبض بازار', callback_data: 'cmd:market' });

        const rows = [row1, row2];
        if (siteBaseUrl) {
          rows.push([{ text: '🌐 مشاهده نمودار کامل در سایت', url: siteBaseUrl }]);
        }
        return { inline_keyboard: rows };
      }

      if (stockAction.type === 'codal') {
        const announcements = await fetchCodalAnnouncements(brsKey, sym);
        const msg = formatCodalMessage(sym, compName, announcements);
        await sendTelegramMessage(chatId, msg, buildSubNavKeyboard('codal'), {
          disable_web_page_preview: true,
        });
        return res.status(200).json({ ok: true });
      }

      if (stockAction.type === 'fund') {
        const finData = await fetchSupabaseFinancials(sym);
        const msg = formatFinancialsMessage(sym, compName, finData);
        await sendTelegramMessage(chatId, msg, buildSubNavKeyboard('fund'), {
          disable_web_page_preview: true,
        });
        return res.status(200).json({ ok: true });
      }

      if (stockAction.type === 'tech') {
        const historyRows = await fetchSymbolHistory(brsKey, sym);
        const tech = computeTechnicalIndicators(historyRows, currentMetrics);

        let aiTechNote = null;
        if (tech) {
          const techPrompt = `تو یک تحلیل‌گر تکنیکال بورس تهران هستی. اندیکاتورهای محاسبه‌شده واقعی نماد «${sym}» به شرح زیر است:
${JSON.stringify({
  symbol: sym,
  lastPrice: tech.lastPrice,
  trend: tech.trend,
  rsi14: tech.rsi14 !== null ? Number(tech.rsi14.toFixed(1)) : null,
  sma20: tech.sma20 !== null ? Math.round(tech.sma20) : null,
  sma50: tech.sma50 !== null ? Math.round(tech.sma50) : null,
  support30: Math.round(tech.support30),
  resistance30: Math.round(tech.resistance30),
  ret7Pct: tech.ret7 !== null ? Number(tech.ret7.toFixed(1)) : null,
  ret30Pct: tech.ret30 !== null ? Number(tech.ret30.toFixed(1)) : null,
  volRatio20: tech.volRatio !== null ? Number(tech.volRatio.toFixed(2)) : null,
})}

فقط بر اساس همین اعداد، در ۲ جمله کوتاه و کاربردی به فارسی وضعیت روند، مومنتوم و نزدیکی به حمایت یا مقاومت را جمع‌بندی کن. بدون علامت ** یا # و بدون تگ HTML.`;
          aiTechNote = await callGemini(geminiKey, techPrompt);
        }

        const msg = formatTechnicalMessage(sym, compName, tech, aiTechNote);
        await sendTelegramMessage(chatId, msg, buildSubNavKeyboard('tech'));
        return res.status(200).json({ ok: true });
      }

      if (stockAction.type === 'chart') {
        const historyRows = await fetchSymbolHistory(brsKey, sym);
        const priceChartUrl = buildPriceChartUrl(historyRows, 30);

        if (priceChartUrl) {
          const tech = computeTechnicalIndicators(historyRows, currentMetrics);
          const chg30 =
            tech && tech.ret30 !== null ? ` | بازدهی ۳۰ روزه: ${formatPercent(tech.ret30)}` : '';
          const priceLine = currentMetrics
            ? `\n💰 آخرین معامله: <b>${formatInt(currentMetrics.pl)}</b> ریال (${formatPercent(currentMetrics.plp)})${chg30}`
            : '';
          const caption =
            `📉 <b>نمودار ۳۰ روزه قیمت ${escapeHtml(sym)}</b>` +
            (compName ? ` (${escapeHtml(compName)})` : '') +
            priceLine +
            '\n🟡 خط چین زرد: میانگین ۲۰ روزه (SMA20)';

          const sent = await sendTelegramPhoto(
            chatId,
            priceChartUrl,
            caption,
            buildSubNavKeyboard('chart')
          );
          if (sent) return res.status(200).json({ ok: true });
        }

        // اگر تاریخچه قیمتی نبود، تلاش برای ارسال نمودار فروش ماهانه از Supabase
        const finData = await fetchSupabaseFinancials(sym);
        const salesChartUrl = buildMonthlySalesChartUrl(finData.monthly);
        if (salesChartUrl) {
          const caption = `📊 <b>نمودار روند فروش ماهانه ${escapeHtml(sym)}</b> (میلیارد تومان)`;
          const sent = await sendTelegramPhoto(
            chatId,
            salesChartUrl,
            caption,
            buildSubNavKeyboard('chart')
          );
          if (sent) return res.status(200).json({ ok: true });
        }

        await sendTelegramMessage(
          chatId,
          `📉 در حال حاضر داده کافی برای رسم نمودار تصویری <b>${escapeHtml(sym)}</b> در دسترس نیست.`,
          buildSubNavKeyboard('chart')
        );
        return res.status(200).json({ ok: true });
      }
    }

    // ─────────────────────────────────────────────
    // ۹. نبض لحظه‌ای بازار
    // ─────────────────────────────────────────────
    if (isMarketPulse) {
      const pulse = buildMarketPulse(symbols);
      if (isRefreshMarket && isCallback && messageId) {
        await editTelegramMessage(chatId, messageId, pulse.text, pulse.replyMarkup);
      } else {
        await sendTelegramMessage(chatId, pulse.text, pulse.replyMarkup);
      }
      return res.status(200).json({ ok: true });
    }

    // ─────────────────────────────────────────────
    // ۱۰. مقایسه دو نماد
    // ─────────────────────────────────────────────
    const compareReq = parseComparisonQuery(userText, symbols);
    if (compareReq) {
      if (compareReq.missingArgs || compareReq.invalid) {
        const guide = buildCompareGuideMessage();
        await sendTelegramMessage(chatId, guide.text, guide.replyMarkup);
        return res.status(200).json({ ok: true });
      }

      if (!compareReq.stock1 || !compareReq.stock2) {
        const missing = [];
        if (!compareReq.stock1) missing.push(`«${escapeHtml(compareReq.raw1)}»`);
        if (!compareReq.stock2) missing.push(`«${escapeHtml(compareReq.raw2)}»`);
        await sendTelegramMessage(
          chatId,
          `❌ نماد ${missing.join(' و ')} در لیست بورس پیدا نشد.\nلطفاً نام دقیق دو نماد را وارد کنید (مثلاً: <code>فولاد با فملی</code>).`,
          buildCompareGuideMessage().replyMarkup
        );
        return res.status(200).json({ ok: true });
      }

      const norm1 = normalizePersian(getSymbolCode(compareReq.stock1));
      const norm2 = normalizePersian(getSymbolCode(compareReq.stock2));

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

        const relatedPeers = buildRelatedButtons(compareReq.stock1, symbols, 3, [norm2]);
        const rows = [
          [
            {
              text: `${getSectorEmoji(m1.sector, m1.isFund)} تحلیل ${m1.symbol}`,
              callback_data: m1.symbol,
            },
            {
              text: `${getSectorEmoji(m2.sector, m2.isFund)} تحلیل ${m2.symbol}`,
              callback_data: m2.symbol,
            },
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
        rows.push([
          { text: '🔥 نبض بازار', callback_data: 'cmd:market' },
          { text: '🏠 منوی اصلی', callback_data: 'cmd:help' },
        ]);

        await sendTelegramMessage(chatId, msg, { inline_keyboard: rows });
        return res.status(200).json({ ok: true });
      }
    }

    // ─────────────────────────────────────────────
    // ۱۱. تحلیل تک‌نماد (تطابق دقیق -> حذف پیشوند محاوره‌ای -> جست‌وجوی هوشمند روی نام شرکت/فازی)
    // ─────────────────────────────────────────────
    const strippedQuery = stripConversationalPrefix(userText);
    let stockData =
      findSymbolExact(userText, symbols) ||
      (strippedQuery !== userText ? findSymbolExact(strippedQuery, symbols) : null);

    if (!stockData) {
      const smartMatches = searchSymbolsSmart(userText, symbols, 6);

      // اگر فقط یک تطابق دقیق و بی‌ابهام روی نام شرکت یا غلط املایی پیدا شد، مستقیم تحلیل آن را نشان بده
      if (smartMatches.length === 1) {
        stockData = smartMatches[0];
      } else if (smartMatches.length > 1) {
        const rows = smartMatches.map((item) => {
          const sym = getSymbolCode(item);
          const comp = getCompanyName(item);
          const emoji = getSectorEmoji(item.cs || '', isFundItem(item));
          const shortComp = comp.length > 26 ? `${comp.slice(0, 25)}…` : comp;
          const label = shortComp ? `${emoji} ${sym} — ${shortComp}` : `${emoji} ${sym}`;
          return [{ text: label, callback_data: sym }];
        });
        rows.push([{ text: '📖 راهنمای امکانات', callback_data: 'cmd:help' }]);

        await sendTelegramMessage(
          chatId,
          `🔍 نماد دقیقی با <b>«${escapeHtml(userText)}»</b> پیدا نشد.\nمنظورتان کدام یک از نمادهای زیر است؟ روی آن بزنید:`,
          { inline_keyboard: rows }
        );
        return res.status(200).json({ ok: true });
      }
    }

    if (!stockData) {
      await sendTelegramMessage(
        chatId,
        `❌ نماد یا شرکتی با نام <b>«${escapeHtml(userText)}»</b> پیدا نشد.\n\n` +
          '💡 می‌توانید نام نماد (مثلاً <code>فولاد</code>)، نام شرکت (مثلاً <code>ایران خودرو</code>) یا دو نماد برای مقایسه (مثلاً <code>فولاد با فملی</code>) بفرستید، یا از دکمه‌های زیر استفاده کنید:',
        defaultQuickButtons
      );
      return res.status(200).json({ ok: true });
    }

    const rendered = await renderSingleStock(stockData, symbols, chatId);
    if (isRefreshStock && isCallback && messageId) {
      await editTelegramMessage(chatId, messageId, rendered.text, rendered.replyMarkup);
    } else {
      await sendTelegramMessage(chatId, rendered.text, rendered.replyMarkup);
    }
    return res.status(200).json({ ok: true });
  } catch (error) {
    console.error('Error:', error);
    return res.status(200).json({ ok: true });
  }
};
