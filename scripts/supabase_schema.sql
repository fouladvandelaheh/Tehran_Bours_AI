-- ساختار پیشنهادی و کلید یکتای جدول financial_reports در Supabase
-- این فایل را یک‌بار در Supabase SQL Editor اجرا کنید تا همگام‌سازی خودکار (Upsert) بدون ردیف تکراری انجام شود.

CREATE TABLE IF NOT EXISTS public.financial_reports (
  id BIGSERIAL PRIMARY KEY,
  symbol TEXT NOT NULL,
  report_type TEXT NOT NULL CHECK (report_type IN ('monthly', 'quarterly')),
  period TEXT NOT NULL,
  revenue NUMERIC,
  production NUMERIC,
  production_unit TEXT,
  net_profit NUMERIC,
  sort_order INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- افزودن ستون واحد تولید برای جدول‌های قدیمی‌تر (بدون خطا در صورت وجود قبلی)
ALTER TABLE public.financial_reports
  ADD COLUMN IF NOT EXISTS production_unit TEXT;

-- حذف ردیف‌های تکراری احتمالی قبل از ساخت کلید یکتا
DELETE FROM public.financial_reports a
USING public.financial_reports b
WHERE a.id < b.id
  AND a.symbol = b.symbol
  AND a.report_type = b.report_type
  AND a.period = b.period;

-- کلید یکتا برای جلوگیری از تکرار داده‌ها هنگام بروزرسانی دوره‌ای از کدال
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'financial_reports_symbol_type_period_key'
  ) THEN
    ALTER TABLE public.financial_reports
      ADD CONSTRAINT financial_reports_symbol_type_period_key
      UNIQUE (symbol, report_type, period);
  END IF;
END $$;

-- ایندکس برای سرعت بالای خواندن نمودارها در سایت
CREATE INDEX IF NOT EXISTS idx_financial_reports_symbol_order
  ON public.financial_reports (symbol, sort_order);

-- دسترسی خواندن/نوشتن برای کلید Secret (service_role) جهت همگام‌سازی خودکار کدال
GRANT SELECT, INSERT, UPDATE, DELETE ON public.financial_reports TO service_role;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO service_role;
-- دسترسی خواندن عمومی برای نمایش نمودارها در سایت (anon)
GRANT SELECT ON public.financial_reports TO anon;
