export type Lang = 'fa' | 'en'

export const strings = {
  appName: { fa: 'خودکارسازی ترافیک', en: 'AutoDS' },
  login: { fa: 'ورود', en: 'Sign in' },
  logout: { fa: 'خروج', en: 'Sign out' },
  register: { fa: 'ثبت نام', en: 'Register' },
  username: { fa: 'نام کاربری', en: 'Username' },
  email: { fa: 'رایانامه', en: 'Email' },
  password: { fa: 'رمز عبور', en: 'Password' },
  confirmPassword: { fa: 'تأیید رمز عبور', en: 'Confirm password' },
  fullName: { fa: 'نام کامل', en: 'Full name' },
  loginTitle: { fa: 'ورود به پنل مدیریت', en: 'Sign in to the console' },
  registerTitle: { fa: 'درخواست حساب کاربری', en: 'Request an account' },
  registerNote: {
    fa: 'حسابها توسط مدیر کل ایجاد میشوند؛ درخواست شما در حالت آزمایشی ثبت میگردد.',
    en: 'Accounts are created by a Super Admin; your request is stored in mock mode.',
  },
  submit: { fa: 'ارسال', en: 'Submit' },
  invalidCredentials: { fa: 'نام کاربری یا رمز عبور نادرست است', en: 'Invalid username or password' },
  requestSent: { fa: 'درخواست ثبت شد', en: 'Request recorded' },
  dashboard: { fa: 'داشبورد', en: 'Dashboard' },
  services: { fa: 'سرویسها', en: 'Services' },
  usageAlerts: { fa: 'مصرف و هشدارها', en: 'Usage & alerts' },
  reports: { fa: 'گزارشها', en: 'Reports' },
  profile: { fa: 'پروفایل', en: 'Profile' },
  nfsenSources: { fa: 'منابع NfSen', en: 'NfSen sources' },
  commandTemplates: { fa: 'قالبهای دستور', en: 'Command templates' },
  policies: { fa: 'سیاستها', en: 'Policies' },
  usage: { fa: 'مصرف', en: 'Usage' },
  alerts: { fa: 'هشدارها', en: 'Alerts' },
  serviceStatus: { fa: 'وضعیت سرویس', en: 'Service status' },
  quota: { fa: 'سهمیه', en: 'Quota' },
  used: { fa: 'مصرفشده', en: 'Used' },
  remaining: { fa: 'باقیمانده', en: 'Remaining' },
  usedPercent: { fa: 'درصد مصرف', en: 'Used percent' },
  daily: { fa: 'روزانه', en: 'Daily' },
  weekly: { fa: 'هفتگی', en: 'Weekly' },
  monthly: { fa: 'ماهانه', en: 'Monthly' },
  noAlerts: { fa: 'هشداری وجود ندارد', en: 'No alerts' },
  active: { fa: 'فعال', en: 'Active' },
  suspended: { fa: 'معلق', en: 'Suspended' },
  bytes: { fa: 'بایت', en: 'bytes' },
  language: { fa: 'زبان', en: 'Language' },
  theme: { fa: 'تم', en: 'Theme' },
  light: { fa: 'روشن', en: 'Light' },
  dark: { fa: 'تاریک', en: 'Dark' },
  search: { fa: 'جستوجو', en: 'Search' },
  name: { fa: 'نام', en: 'Name' },
  status: { fa: 'وضعیت', en: 'Status' },
  actions: { fa: 'اقدامات', en: 'Actions' },
  exportCsv: { fa: 'خروجی CSV', en: 'Export CSV' },
  exportJson: { fa: 'خروجی JSON', en: 'Export JSON' },
  add: { fa: 'افزودن', en: 'Add' },
  edit: { fa: 'ویرایش', en: 'Edit' },
  remove: { fa: 'حذف', en: 'Remove' },
  enable: { fa: 'فعالسازی', en: 'Enable' },
  disable: { fa: 'غیرفعالسازی', en: 'Disable' },
  dryRun: { fa: 'اجرای خشک', en: 'Dry run' },
  mockOnly: { fa: 'فقط شبیهسازی', en: 'Mock only' },
  collector: { fa: 'جمعآورنده', en: 'Collector' },
  flowVersion: { fa: 'نسخه جریان', en: 'Flow version' },
  purpose: { fa: 'هدف', en: 'Purpose' },
  version: { fa: 'نسخه', en: 'Version' },
  trigger: { fa: 'آستانه', en: 'Trigger' },
  scope: { fa: 'دامنه', en: 'Scope' },
  welcome: { fa: 'خوش آمدید', en: 'Welcome' },
  role: { fa: 'نقش', en: 'Role' },
  lastLogin: { fa: 'آخرین ورود', en: 'Last login' },
  loading: { fa: 'در حال بارگذاری', en: 'Loading' },
  error: { fa: 'خطا', en: 'Error' },
  retry: { fa: 'تلاش مجدد', en: 'Retry' },
} as const

export type TranslationKey = keyof typeof strings

export function t(lang: Lang, key: TranslationKey): string {
  return strings[key][lang]
}

export function dirFor(lang: Lang): 'rtl' | 'ltr' {
  return lang === 'fa' ? 'rtl' : 'ltr'
}

export function formatBytes(value: number, _lang: Lang): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let amount = value
  let unit = 0
  while (amount >= 1024 && unit < units.length - 1) {
    amount /= 1024
    unit += 1
  }
  const digits = unit === 0 ? 0 : 1
  return `${amount.toFixed(digits)} ${units[unit]}`
}
