export type Lang = 'fa' | 'en'

export const strings = {
  appName: { fa: 'خودکارسازی ترافیک', en: 'AutoDS' },
  login: { fa: 'ورود', en: 'Sign in' },
  logout: { fa: 'خروج', en: 'Sign out' },
  register: { fa: 'ثبت‌نام', en: 'Register' },
  username: { fa: 'نام کاربری', en: 'Username' },
  email: { fa: 'رایانامه', en: 'Email' },
  password: { fa: 'رمز عبور', en: 'Password' },
  confirmPassword: { fa: 'تأیید رمز عبور', en: 'Confirm password' },
  fullName: { fa: 'نام کامل', en: 'Full name' },
  loginTitle: { fa: 'ورود به پنل مدیریت', en: 'Sign in to the console' },
  registerTitle: { fa: 'درخواست حساب کاربری', en: 'Request an account' },
  registerNote: {
    fa: 'حساب‌ها توسط مدیر کل ایجاد می‌شوند؛ درخواست شما در حالت آزمایشی ثبت می‌گردد.',
    en: 'Accounts are created by a Super Admin; your request is stored in mock mode.',
  },
  submit: { fa: 'ارسال', en: 'Submit' },
  invalidCredentials: { fa: 'نام کاربری یا رمز عبور نادرست است', en: 'Invalid username or password' },
  requestSent: { fa: 'درخواست ثبت شد', en: 'Request recorded' },
  dashboard: { fa: 'داشبورد', en: 'Dashboard' },
  services: { fa: 'سرویس‌ها', en: 'Services' },
  usageAlerts: { fa: 'مصرف و هشدارها', en: 'Usage & alerts' },
  reports: { fa: 'گزارش‌ها', en: 'Reports' },
  profile: { fa: 'پروفایل', en: 'Profile' },
  nfsenSources: { fa: 'منابع NfSen', en: 'NfSen sources' },
  commandTemplates: { fa: 'قالب‌های دستور', en: 'Command templates' },
  policies: { fa: 'سیاست‌ها', en: 'Policies' },
  usage: { fa: 'مصرف', en: 'Usage' },
  alerts: { fa: 'هشدارها', en: 'Alerts' },
  serviceStatus: { fa: 'وضعیت سرویس', en: 'Service status' },
  used: { fa: 'مصرف‌شده', en: 'Used' },
  remaining: { fa: 'باقیمانده', en: 'Remaining' },
  usedPercent: { fa: 'درصد مصرف', en: 'Used percent' },
  daily: { fa: 'روزانه', en: 'Daily' },
  weekly: { fa: 'هفتگی', en: 'Weekly' },
  monthly: { fa: 'ماهانه', en: 'Monthly' },
  noAlerts: { fa: 'هشداری وجود ندارد', en: 'No alerts' },
  active: { fa: 'فعال', en: 'Active' },
  suspended: { fa: 'معلق', en: 'Suspended' },
  language: { fa: 'زبان', en: 'Language' },
  theme: { fa: 'تم', en: 'Theme' },
  light: { fa: 'روشن', en: 'Light' },
  dark: { fa: 'تاریک', en: 'Dark' },
  auto: { fa: 'خودکار', en: 'Auto' },
  themePicker: { fa: 'انتخاب تم', en: 'Choose theme' },
  themeMode: { fa: 'حالت نمایش', en: 'Appearance' },
  themePresets: { fa: 'تم‌های رنگی', en: 'Colour themes' },
  themeCustom: { fa: 'تم دلخواه', en: 'Custom theme' },
  customTheme: { fa: 'دلخواه', en: 'Custom' },
  customAccent: { fa: 'رنگ اصلی', en: 'Primary colour' },
  customAccent2: { fa: 'رنگ دوم', en: 'Secondary colour' },
  customBg: { fa: 'پس‌زمینه', en: 'Background' },
  customSurface: { fa: 'کارت‌ها', en: 'Cards' },
  search: { fa: 'جستجو', en: 'Search' },
  searchPlaceholder: { fa: 'جستجوی سرویس‌ها و صفحه‌ها…', en: 'Search services and pages…' },
  searchPages: { fa: 'صفحه‌ها', en: 'Pages' },
  searchServices: { fa: 'سرویس‌ها', en: 'Services' },
  noNotifications: { fa: 'اعلانی وجود ندارد', en: 'No notifications' },
  markAllRead: { fa: 'خواندن همه', en: 'Mark all read' },
  viewAll: { fa: 'مشاهده همه', en: 'View all' },
  exportCsv: { fa: 'خروجی CSV', en: 'Export CSV' },
  exportJson: { fa: 'خروجی JSON', en: 'Export JSON' },
  add: { fa: 'افزودن', en: 'Add' },
  disable: { fa: 'غیرفعال‌سازی', en: 'Disable' },
  dryRun: { fa: 'اجرای خشک', en: 'Dry run' },
  mockOnly: { fa: 'فقط شبیه‌سازی', en: 'Mock only' },
  role: { fa: 'نقش', en: 'Role' },
  loading: { fa: 'در حال بارگذاری', en: 'Loading' },
  error: { fa: 'خطا', en: 'Error' },
  retry: { fa: 'تلاش مجدد', en: 'Retry' },
  serviceDetail: { fa: 'جزئیات سرویس', en: 'Service detail' },
  analyzer: { fa: 'تحلیل‌گر مصرف', en: 'Analyzer' },
  devices: { fa: 'دستگاه‌ها', en: 'Devices' },
  adminsRoles: { fa: 'مدیران و نقش‌ها', en: 'Admins and roles' },
  settings: { fa: 'تنظیمات', en: 'Settings' },
  notifications: { fa: 'اعلان‌ها', en: 'Notifications' },
  auditLog: { fa: 'گزارش حسابرسی', en: 'Audit log' },
  systemLog: { fa: 'گزارش سیستم', en: 'System log' },
  noResults: { fa: 'نتیجه‌ای یافت نشد', en: 'No results found' },
  loadError: { fa: 'بارگذاری داده ناموفق بود', en: 'Failed to load data' },
  details: { fa: 'جزئیات', en: 'Details' },
  save: { fa: 'ذخیره', en: 'Save' },
  savedLocally: { fa: 'به‌صورت محلی ذخیره شد (حالت شبیه‌سازی)', en: 'Saved locally (mock mode)' },
  saved: { fa: 'ذخیره شد', en: 'Saved' },
  demo: { fa: 'نمایشی', en: 'Demo' },
  live: { fa: 'زنده', en: 'Live' },
  lastUpdated: { fa: 'به‌روز شده', en: 'Updated' },
  loginSubtitle: { fa: 'مدیریت ترافیک سرورهای اختصاصی', en: 'Dedicated-server traffic management' },
  loginHero1: { fa: 'مصرف ترافیک را زنده ببینید', en: 'See traffic usage live' },
  loginHero2: { fa: 'هشدارهای سهمیه، پیش از قطعی', en: 'Quota alerts before the cutoff' },
  loginHero3: { fa: 'سیاست‌ها و دستورها، با اجرای خشک', en: 'Policies and commands, with dry run' },
  loginHero4: { fa: 'گزارش‌های مصرف، آماده خروجی', en: 'Usage reports, ready to export' },
  navOverview: { fa: 'نمای کلی', en: 'Overview' },
  navServicesGroup: { fa: 'سرویس‌ها', en: 'Services' },
  navManagement: { fa: 'مدیریت', en: 'Management' },
  totalQuota: { fa: 'سهمیه کل', en: 'Total quota' },
  totalUsed: { fa: 'مصرف کل', en: 'Total used' },
  topConsumers: { fa: 'پرمصرف‌ترین سرویس‌ها', en: 'Top consumers' },
  peakDay: { fa: 'روز اوج مصرف', en: 'Peak day' },
  quota: { fa: 'سهمیه', en: 'Quota' },
  customer: { fa: 'مشتری', en: 'Customer' },
  package: { fa: 'بسته', en: 'Package' },
  status: { fa: 'وضعیت', en: 'Status' },
  usageTrend: { fa: 'روند مصرف', en: 'Usage trend' },
  threshold: { fa: 'آستانه', en: 'Threshold' },
  severity: { fa: 'شدت', en: 'Severity' },
  triggeredAt: { fa: 'زمان', en: 'Triggered' },
  service: { fa: 'سرویس', en: 'Service' },
  traffic: { fa: 'ترافیک', en: 'Traffic' },
  menu: { fa: 'منو', en: 'Menu' },
  close: { fa: 'بستن', en: 'Close' },
  summary: { fa: 'خلاصه', en: 'Summary' },
  flowVersion: { fa: 'نسخه فلو', en: 'Flow version' },
  collector: { fa: 'جمع‌کننده', en: 'Collector' },
  action: { fa: 'اقدام', en: 'Action' },
  name: { fa: 'نام', en: 'Name' },
  purpose: { fa: 'کاربرد', en: 'Purpose' },
  version: { fa: 'نسخه', en: 'Version' },
  actor: { fa: 'کنشگر', en: 'Actor' },
  level: { fa: 'سطح', en: 'Level' },
  message: { fa: 'پیام', en: 'Message' },
  createdAt: { fa: 'زمان ثبت', en: 'Created' },
  channel: { fa: 'کانال', en: 'Channel' },
  subject: { fa: 'موضوع', en: 'Subject' },
} as const

export type TranslationKey = keyof typeof strings

export function t(lang: Lang, key: TranslationKey): string {
  return strings[key][lang]
}

export function dirFor(lang: Lang): 'rtl' | 'ltr' {
  return lang === 'fa' ? 'rtl' : 'ltr'
}

const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹'

function toFaDigits(value: string): string {
  return value.replace(/\d/g, (digit) => FA_DIGITS[Number(digit)]).replace('.', '٫')
}

export function formatBytes(value: number, lang: Lang): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let amount = value
  let unit = 0
  while (amount >= 1024 && unit < units.length - 1) {
    amount /= 1024
    unit += 1
  }
  const digits = unit === 0 ? 0 : 1
  const formatted = `${amount.toFixed(digits)} ${units[unit]}`
  return lang === 'fa' ? toFaDigits(formatted) : formatted
}
