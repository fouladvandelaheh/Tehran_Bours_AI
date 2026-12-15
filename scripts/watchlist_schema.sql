-- جدول دیده‌بان شخصی کاربران بات تلگرام بورس‌یار هوشمند
-- این فایل را یک‌بار در Supabase SQL Editor اجرا کنید تا دیده‌بان کاربران به‌صورت دائمی ذخیره شود.

CREATE TABLE IF NOT EXISTS public.telegram_watchlist (
  chat_id BIGINT NOT NULL,
  symbol TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (chat_id, symbol)
);

CREATE INDEX IF NOT EXISTS idx_telegram_watchlist_chat_created
  ON public.telegram_watchlist (chat_id, created_at ASC);

-- دسترسی خواندن و نوشتن برای کلیدهای Supabase (anon / service_role)
GRANT SELECT, INSERT, DELETE ON public.telegram_watchlist TO anon, service_role;
