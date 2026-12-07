/**
 * Visual usage-guide content (guide-content track, 2026-12-04).
 *
 * The single source of truth for the rebuilt UsageGuide page: 11 sections,
 * each with one screenshot (frontend/src/assets/guide/<image>) carrying
 * numbered pins, and one step per pin. `pin` is the pin number on the
 * section image, or null when the step has no visible element.
 *
 * The build agent imports GUIDE_SECTIONS and wires it into
 * UsageGuidePage.tsx; GUIDE_I18N_KEYS lists the new i18n keys to add to
 * i18n.ts (pattern guide<Section><Thing>). Existing guide keys
 * (guideAddDevice, guideDeviceStep1-3, guideNfsenStep1-3,
 * guideGeneralStep1-4) are NOT repeated here.
 *
 * Rules kept while writing: no amount of money anywhere; fa strings are
 * Persian except panel-established technical tokens (AutoDS, NfSen,
 * WHMCS, SSH, JSON, CSV, GB, Mbps, v5/v9, shell keywords such as `end`
 * and `write memory`); en strings are English throughout. Every step
 * names a control that really exists in the panel today; where a
 * workflow needs the live WHMCS / NfSen / router (not connected in the
 * canned-data build), the step says so honestly.
 */

export type GuideSectionId =
  | 'login'
  | 'dashboard'
  | 'devices'
  | 'nfsen'
  | 'customers'
  | 'services'
  | 'traffic-basis'
  | 'templates'
  | 'policies'
  | 'reports'
  | 'settings'

export interface GuideStep {
  pin: number | null
  fa: string
  en: string
}

export interface GuideSection {
  id: GuideSectionId
  image: string
  titleFa: string
  titleEn: string
  introFa: string
  introEn: string
  steps: GuideStep[]
}

export const GUIDE_SECTIONS: GuideSection[] = [
  {
    id: 'login',
    image: 'login.jpg',
    titleFa: 'ورود به پنل',
    titleEn: 'Sign in to the panel',
    introFa: 'ورود با رایانامه و رمز عبور مدیر انجام می‌شود؛ یک چالش امنیتی هم پیش از ورود حل می‌شود.',
    introEn: 'Sign in with the admin email and password; a security challenge must also be solved before signing in.',
    steps: [
      {
        pin: 1,
        fa: 'رایانامه مدیر را در فیلد «رایانامه» وارد کنید.',
        en: 'Enter the admin email in the “Email” field.',
      },
      {
        pin: 2,
        fa: 'رمز عبور را در فیلد «رمز عبور» وارد کنید.',
        en: 'Enter the password in the “Password” field.',
      },
      {
        pin: 3,
        fa: 'پاسخ چالش «تأیید امنیتی» را در فیلد «پاسخ» بنویسید؛ اگر پاسخ نادرست بود، «چالش تازه» را حل کنید.',
        en: 'Type the answer to the “Security check” challenge in the “Answer” field; if the answer is wrong, solve the “New challenge”.',
      },
      {
        pin: 4,
        fa: 'روی دکمه «ورود» بزنید تا وارد داشبورد شوید.',
        en: 'Click the “Sign in” button to enter the dashboard.',
      },
      {
        pin: null,
        fa: 'اگر رمز عبور را فراموش کرده‌اید، «رمز عبور را فراموش کرده‌ام» را بزنید؛ بازنشانی در یک پنجره باز می‌شود، نه یک صفحه جدا.',
        en: 'If you forgot the password, click “Forgot password”; the reset opens in a popup, not a separate page.',
      },
    ],
  },
  {
    id: 'dashboard',
    image: 'dashboard.jpg',
    titleFa: 'داشبورد',
    titleEn: 'Dashboard',
    introFa: 'داشبورد چهار کارت آماری و شش ویجت دارد: وضعیت سرویس‌ها، مشتریان اخیر، سرویس‌های پرمصرف، دستگاه‌های فعال، آخرین بسته‌ها و مصرف ساعتی.',
    introEn: 'The dashboard has four stat cards and six widgets: service status, recent customers, high-usage services, active devices, last activated packages and hourly traffic.',
    steps: [
      {
        pin: null,
        fa: 'در ویجت «مصرف ترافیک روزانه برحسب ساعت» مصرف امروز را ساعت‌به‌ساعت ببینید.',
        en: 'In the “Hourly daily traffic” widget, see today’s usage hour by hour.',
      },
      {
        pin: 2,
        fa: 'در ویجت «سرویس‌های با مصرف بالا» سرویس‌هایی را ببینید که به پایان سهمیه خود نزدیک شده‌اند.',
        en: 'In the “High-usage services” widget, see the services that are close to running out of quota.',
      },
      {
        pin: null,
        fa: 'روی هر کارت آماری بالای صفحه (سرویس‌های فعال، سرویس‌های غیرفعال، مشتریان فعال، مشتریان غیرفعال) بزنید تا فهرست همان مورد باز شود.',
        en: 'Click any stat card at the top of the page (active services, inactive services, active customers, inactive customers) to open that list.',
      },
      {
        pin: null,
        fa: 'ویجت‌ها را با دسته جابه‌جا کنید، با دستگیره گوشه تغییر اندازه دهید و با فلش جمع کنید؛ چیدمان برای هر مدیر ذخیره می‌شود.',
        en: 'Drag widgets by the grip to reorder them, resize them with the corner handle and collapse them with the chevron; the layout is saved per admin.',
      },
    ],
  },
  {
    id: 'devices',
    image: 'devices.jpg',
    titleFa: 'دستگاه‌ها',
    titleEn: 'Devices',
    introFa: 'دستگاه‌ها روترها و سوئیچ‌هایی هستند که اکشن‌ها با SSH روی آن‌ها اجرا می‌شود؛ هر دستگاه به یک سرور NfSen وصل می‌شود تا ترافیکش خوانده شود.',
    introEn: 'Devices are the routers and switches that actions run on over SSH; each device connects to an NfSen server so its traffic can be read.',
    steps: [
      {
        pin: 1,
        fa: 'از منوی «دستگاه‌ها» فهرست دستگاه‌ها را باز کنید؛ نام میزبان، نقش، آدرس و وضعیت هر دستگاه در جدول دیده می‌شود.',
        en: 'Open the device list from the “Devices” menu; the table shows each device’s hostname, role, address and status.',
      },
      {
        pin: 2,
        fa: 'روی «دستگاه جدید» بزنید و نام میزبان، نقش (روتر یا سوئیچ)، آدرس مدیریت، پورت، نام کاربری و رمز عبور SSH و سرور NfSen را وارد کنید، سپس «آزمایش اتصال» را بزنید و ذخیره کنید.',
        en: 'Click “New device” and enter the hostname, role (router or switch), management address, port, SSH username and password, and NfSen server, then click “Test connection” and save.',
      },
      {
        pin: 3,
        fa: 'از ستون عملیات هر ردیف، «شل‌ها» را برای دیدن و ویرایش شل اکشن‌های همان دستگاه باز کنید؛ «ویرایش»، «آزمایش اتصال» و «حذف» هم همان‌جاست.',
        en: 'From the actions column of a row, open “Shells” to view and edit that device’s action shells; “Edit”, “Test connection” and “Delete” are there too.',
      },
      {
        pin: null,
        fa: '«آزمایش اتصال» اتصال SSH به دستگاه را بررسی می‌کند؛ در نسخه نمایشی نتیجه نمایشی است و به دستگاه واقعی وصل نمی‌شود.',
        en: '“Test connection” checks the SSH connection to the device; in the canned-data build the result is simulated and it does not connect to a real device.',
      },
    ],
  },
  {
    id: 'nfsen',
    image: 'nfsen.jpg',
    titleFa: 'سرورهای NfSen',
    titleEn: 'NfSen servers',
    introFa: 'سرورهای NfSen فلوهای ترافیک را جمع می‌کنند؛ مصرف هر اینترفیس و آی‌پی از همین‌جا خوانده می‌شود.',
    introEn: 'NfSen servers collect traffic flows; per-interface and per-IP usage is read from here.',
    steps: [
      {
        pin: 1,
        fa: 'از منوی «دستگاه‌ها» گزینه «سرورهای NfSen» را باز کنید تا فهرست منابع دیده شود.',
        en: 'Open “NfSen servers” from the “Devices” menu to see the list of sources.',
      },
      {
        pin: 2,
        fa: 'روی «افزودن منبع» بزنید و نام منبع، نسخه فلو (v5 یا v9)، آدرس کالکتور (میزبان:پورت) و ریشه داده را وارد کنید و «ایجاد منبع» را بزنید.',
        en: 'Click “Add source” and enter the source name, flow version (v5 or v9), collector address (host:port) and data root, then click “Create source”.',
      },
      {
        pin: 3,
        fa: 'در هر ردیف، آدرس کالکتور و آخرین دریافت را ببینید؛ با «ویرایش» و «حذف» منبع را مدیریت کنید و پس از ذخیره، مصرف هر اینترفیس و آی‌پی را از «ترافیک‌های مصرف‌شده» ببینید.',
        en: 'In each row, see the collector address and the last pull; manage the source with “Edit” and “Delete”, and after saving, see per-interface and per-IP usage in “Consumed traffic”.',
      },
    ],
  },
  {
    id: 'customers',
    image: 'customers.jpg',
    titleFa: 'مشتری‌ها',
    titleEn: 'Customers',
    introFa: 'مشتری‌ها از WHMCS می‌آیند (منبع: WHMCS)؛ هر مشتری سرویس‌ها، سهمیه و مبنای مصرف خودش را دارد.',
    introEn: 'Customers come from WHMCS (Source: WHMCS); each customer has its own services, quota and usage basis.',
    steps: [
      {
        pin: 1,
        fa: 'از منوی «مشتریان» فهرست مشتری‌ها را باز کنید؛ نام، رایانامه، همراه، تاریخ تولد، شناسه WHMCS، شمار سرویس‌ها و درصد مصرف هر مشتری در جدول است.',
        en: 'Open the customer list from the “Customers” menu; the table shows each customer’s name, email, mobile, birth date, WHMCS ID, service count and usage percent.',
      },
      {
        pin: 2,
        fa: 'روی «افزودن مشتری» بزنید و نام و نام خانوادگی، رایانامه، شماره همراه، تاریخ تولد، شناسه کاربر در WHMCS و وضعیت را وارد کنید.',
        en: 'Click “Add customer” and enter the full name, email, mobile number, birth date, WHMCS user ID and status.',
      },
      {
        pin: 3,
        fa: 'در هر ردیف مشتری، با «ویرایش» اطلاعات را اصلاح کنید، با «اقدام» یک اکشن به مشتری تخصیص دهید و با «حذف» مشتری را حذف کنید.',
        en: 'In each customer row, use “Edit” to correct the details, “Assign” to assign an action to the customer, and “Delete” to remove the customer.',
      },
      {
        pin: null,
        fa: 'ستون «مبنای مصرف» نشان می‌دهد مصرف این مشتری با دانلود، آپلود یا هر دو سنجیده می‌شود؛ مبنای مشتری از فرم ویرایش مشتری تنظیم می‌شود.',
        en: 'The “Usage basis” column shows whether this customer’s usage is counted by download, upload or both; the customer’s basis is set in the customer edit form.',
      },
    ],
  },
  {
    id: 'services',
    image: 'services.jpg',
    titleFa: 'سرویس‌ها',
    titleEn: 'Services',
    introFa: 'سرویس یعنی سهمیه ترافیک یک مشتری روی یک اینترفیس؛ خرید در WHMCS شناسه سرویس می‌سازد و پنل آن را روی روتر Shape می‌کند و مصرفش را با NfSen می‌خواند.',
    introEn: 'A service is one customer’s traffic quota on one interface; buying in WHMCS creates the service ID, and the panel shapes it on the router and reads its usage with NfSen.',
    steps: [
      {
        pin: 1,
        fa: 'از منوی «سرویس‌ها» فهرست سرویس‌ها را باز کنید؛ سرویس، مشتری، بسته، سهمیه، مصرف، درصد مصرف، مبنای مصرف و وضعیت هر سرویس در جدول است.',
        en: 'Open the service list from the “Services” menu; the table shows each service’s service, customer, package, quota, usage, usage percent, usage basis and status.',
      },
      {
        pin: 2,
        fa: 'برای سرویس تازه روی «سرویس جدید» بزنید (سرویس WHMCS) یا برای ساخت دستی روی «سرویس دستی» بزنید.',
        en: 'For a new service click “New service” (a WHMCS service) or click “Manual service” to create one manually.',
      },
      {
        pin: 3,
        fa: 'در فرم دستی، بسته، سهمیه (گیگابایت)، مشتری، شناسه سرویس، «اینترفیس سرویس در دستگاه»، «دستگاه روتر»، «پهنای باند Shape شده» (مگابیت بر ثانیه)، رنج آی‌پی و نوع اینترفیس را کامل کنید و ذخیره کنید.',
        en: 'In the manual form, fill in the package, quota (GB), customer, service ID, “Service interface on device”, “Router device”, “Shaped bandwidth” (Mbps), IP range and interface type, then save.',
      },
      {
        pin: null,
        fa: 'چرخه واقعی سرویس: پس از خرید در WHMCS شناسه سرویس صادر می‌شود؛ مدیر اطلاعات را در مدیریت WHMCS کامل می‌کند و «راه اندازی سرویس» را می‌زند؛ آن‌گاه Shape با SSH روی روتر اجرا می‌شود و ترافیک از سرور NfSen همان دستگاه خوانده می‌شود.',
        en: 'The real service lifecycle: after the WHMCS purchase a service ID is issued; the admin completes the details in the WHMCS admin and clicks Launch service; the shape then runs over SSH on the router and traffic is read from that device’s NfSen server.',
      },
      {
        pin: null,
        fa: 'با اتمام سهمیه، شل اکشن محدودکننده اجرا می‌شود؛ با خرید دوباره، شل «آزاد سازی» جفت‌شده با همان سیاست اجرا می‌شود تا محدودیت برداشته شود.',
        en: 'When the quota runs out, the limiting action’s shell runs; on re-purchase, the paired release shell of the same policy runs to lift the limit.',
      },
    ],
  },
  {
    id: 'traffic-basis',
    image: 'traffic-basis.jpg',
    titleFa: 'مبنای مصرف ترافیک',
    titleEn: 'Traffic usage basis',
    introFa: 'مبنای مصرف مشخص می‌کند سهمیه با دانلود، آپلود یا هر دو سنجیده شود؛ در چهار سطح حل می‌شود: سرویس، مشتری، گروه مشتری، گروه سرویس.',
    introEn: 'The usage basis decides whether quota is counted by download, upload or both; it resolves across four levels: service, customer, customer group, service group.',
    steps: [
      {
        pin: 1,
        fa: 'در «تنظیمات»، بخش «مبنای پیش‌فرض مصرف» را باز کنید و روی انتخابگر مبنا بزنید.',
        en: 'In “Settings”, open the “Default usage basis” section and click the basis selector.',
      },
      {
        pin: 2,
        fa: 'یک سطح را برگزینید: «از گروه سرویس» (پیش‌فرض)، «بر اساس مشتری»، «دانلود»، «آپلود» یا «دانلود + آپلود».',
        en: 'Pick one level: “From service group” (the default), “Based on customer”, “Download”, “Upload” or “Download + upload”.',
      },
      {
        pin: 3,
        fa: 'روی «ذخیره» بزنید تا مبنای پیش‌فرض سامانه ثبت شود.',
        en: 'Click “Save” to store the system-wide default basis.',
      },
      {
        pin: null,
        fa: 'ترتیب حل مبنا این است: نخست مبنای خود سرویس، سپس مشتری، سپس گروه مشتری و در پایان گروه سرویس؛ اگر هیچ‌جا مقداری تعیین نشده باشد، دانلود + آپلود شمارش می‌شود. مبنای یک سرویس را می‌توان در فرم همان سرویس با «از مشتری» یا «از گروه سرویس» بازنویسی کرد.',
        en: 'The basis resolves in this order: the service itself first, then the customer, then the customer group, and finally the service group; if nothing is set anywhere, download + upload are counted. One service’s basis can be overridden in that service’s form with “From customer” or “From service group”.',
      },
    ],
  },
  {
    id: 'templates',
    image: 'templates.jpg',
    titleFa: 'قالب‌های دستور',
    titleEn: 'Command templates',
    introFa: 'قالب دستور، شل آماده‌ای است که روی دستگاه اجرا می‌شود؛ هر قالب نسخه دارد و پیش از تایید، در محیط آزمایشی بررسی می‌شود.',
    introEn: 'A command template is a ready-made shell that runs on a device; every template is versioned and checked in a sandbox before approval.',
    steps: [
      {
        pin: 1,
        fa: 'از منوی «قالب‌های دستور» جدول قالب‌ها را باز کنید؛ نام، مدل، اکشن، هدف و وضعیت هر قالب در جدول است.',
        en: 'Open the template table from the “Command templates” menu; the table shows each template’s name, model, action, purpose and status.',
      },
      {
        pin: 2,
        fa: 'روی «قالب جدید» بزنید و نام، هدف، متغیرهای قالب (با کاما جدا کنید) و متن شل را وارد کنید.',
        en: 'Click “New template” and enter the name, purpose, template variables (comma-separated) and the shell body.',
      },
      {
        pin: null,
        fa: 'متن شل باید با `end` و سپس `write memory` تمام شود و فقط از متغیرهایی استفاده کند که در همان قالب اعلام شده‌اند.',
        en: 'The shell body must end with `end` and then `write memory`, and it may only use variables declared in the same template.',
      },
      {
        pin: null,
        fa: 'کلمه‌های ممنوع (مانند reload و erase و format و delete و copy و debug) هنگام ذخیره بررسی می‌شوند: خطا داخل همان پنجره نمایش داده می‌شود، پنجره باز می‌ماند و کلمه‌های پرچم‌دار قرمز نشان داده می‌شوند.',
        en: 'Forbidden words (such as reload, erase, format, delete, copy and debug) are checked on save: the error appears inside the same popup, the popup stays open and the flagged words are shown in red.',
      },
      {
        pin: 5,
        fa: 'در هر ردیف قالب، وضعیت نسخه را ببینید (پیش‌نویس یا تاییدشده)؛ با «اجرای خشک» قالب را بی‌خطر آزمایش کنید، با «تایید» آن را تایید کنید و با «ویرایش» یا «حذف» مدیریت کنید.',
        en: 'In each template row, see the version status (Draft or Approved); test the template safely with “Dry run”, approve it with “Approve”, and manage it with “Edit” or “Delete”.',
      },
    ],
  },
  {
    id: 'policies',
    image: 'policies.jpg',
    titleFa: 'سیاست‌ها',
    titleEn: 'Policies',
    introFa: 'سیاست مشخص می‌کند با اتمام ترافیک چه اتفاقی بیفتد: هشدار، محدودسازی، اجرای شل یا تعلیق؛ هر سیاست یک اکشن «آزاد سازی» جفت‌شده هم دارد.',
    introEn: 'A policy decides what happens when traffic runs out: notify, throttle, run a shell or suspend; every policy also has a paired release action.',
    steps: [
      {
        pin: 1,
        fa: 'از منوی «سیاست‌ها» جدول سیاست‌ها را باز کنید؛ نام، اکشن، آستانه و وضعیت هر سیاست در جدول است.',
        en: 'Open the policy table from the “Policies” menu; the table shows each policy’s name, action, threshold and status.',
      },
      {
        pin: 2,
        fa: 'برای ساخت سیاست تازه، از «لیست اکشن‌ها» دکمه «سیاست جدید» را بزنید؛ در صفحه سیاست‌ها دکمه ساخت نیست و سیاست‌ها همان‌جا ساخته می‌شوند.',
        en: 'To create a new policy, click the “New policy” button on the “Actions list” page; the Policies page itself has no create button, policies are created there.',
      },
      {
        pin: 3,
        fa: 'روی یک ردیف سیاست بزنید تا جزئیات، «اقدام‌های پایان ترافیک» و تخصیص‌ها دیده شود؛ از همان ردیف با «ویرایش» اصلاح کنید و با «فعال» یا «غیرفعال» و «حذف» مدیریت کنید.',
        en: 'Click a policy row to see its details, “Exhaustion actions” and assignments; edit it with “Edit” from the same row and manage it with “Enable” or “Disable” and “Delete”.',
      },
      {
        pin: null,
        fa: '«اقدام‌های پایان ترافیک» یک فهرست مرتب از مرحله‌هاست (هشدار، محدودسازی، شل، تعلیق) که با اتمام ترافیک سرویس اجرا می‌شوند؛ در فرم ویرایش سیاست، اکشن «آزاد سازی» جفت‌شده را هم انتخاب کنید تا با خرید دوباره، محدودیت برداشته شود.',
        en: '“Exhaustion actions” is an ordered list of steps (notify, throttle, shell, suspend) that run when a service’s traffic runs out; in the policy edit form, also pick the paired release action so the limit is lifted on re-purchase.',
      },
    ],
  },
  {
    id: 'reports',
    image: 'reports.jpg',
    titleFa: 'گزارش‌ها',
    titleEn: 'Reports',
    introFa: 'گزارش‌ها مصرف را نشان می‌دهند: روز اوج مصرف و پرمصرف‌ترین سرویس‌ها؛ خروجی گزارش را می‌توان با بازه زمانی و محدوده مشخص گرفت.',
    introEn: 'Reports show usage: the peak day and the top consumers; a report export can be taken with a date range and a scope.',
    steps: [
      {
        pin: 1,
        fa: 'از منوی «گزارش‌ها» صفحه گزارش را باز کنید؛ کارت «روز اوج مصرف» و جدول «پرمصرف‌ترین سرویس‌ها» در همین صفحه است.',
        en: 'Open the reports page from the “Reports” menu; the “Peak day” card and the “Top consumers” table are on this page.',
      },
      {
        pin: 2,
        fa: 'روی «خروجی گزارش» بزنید و در پنجره بازشده، «خروجی JSON» یا «خروجی CSV» را انتخاب کنید.',
        en: 'Click “Export report” and, in the popup that opens, choose “Export JSON” or “Export CSV”.',
      },
      {
        pin: 3,
        fa: 'در همان پنجره، «از تاریخ» و «تا تاریخ» را وارد کنید و محدوده گزارش را برگزینید (همه، گروه کاربر، کاربر یا سرویس).',
        en: 'In the same popup, enter the “From date” and “To date” and pick the report scope (all, user group, user or service).',
      },
      {
        pin: null,
        fa: 'تقویم‌های «از تاریخ» و «تا تاریخ» با همان تقویم نمایشی مدیر کار می‌کنند (شمسی، میلادی یا هجری) که در «تنظیمات» انتخاب شده است.',
        en: 'The “From date” and “To date” pickers use the admin’s display calendar (Shamsi, Gregorian or Hijri) chosen in “Settings”.',
      },
    ],
  },
  {
    id: 'settings',
    image: 'settings.jpg',
    titleFa: 'تنظیمات',
    titleEn: 'Settings',
    introFa: 'تنظیمات در زبانه‌های عمومی، امنیت، رایانامه، پیامک و تلگرام است؛ تقویم نمایشی و مبنای پیش‌فرض مصرف هم در همین صفحه‌اند.',
    introEn: 'Settings live in the General, Security, Email, SMS and Telegram tabs; the display calendar and the default usage basis are on this page too.',
    steps: [
      {
        pin: null,
        fa: 'از منوی «تنظیمات» وارد صفحه شوید و زبانه «عمومی» را برگزینید.',
        en: 'Open the “Settings” page from the menu and pick the “General” tab.',
      },
      {
        pin: 2,
        fa: 'در بخش «تقویم نمایشی» یکی از شمسی، میلادی یا هجری را انتخاب کنید؛ تاریخ‌ها در همه‌جای پنل با همین تقویم نشان داده می‌شوند و انتخاب بلافاصله اعمال می‌شود.',
        en: 'In the “Display calendar” section, pick Shamsi, Gregorian or Hijri; dates everywhere in the panel are shown in this calendar, and the choice applies immediately.',
      },
      {
        pin: 3,
        fa: 'تغییرات بخش‌های عمومی (مانند نام پنل) را با دکمه «ذخیره» همان بخش ثبت کنید؛ تقویم نمایشی دکمه ذخیره ندارد.',
        en: 'Save changes to the General sections (such as the panel name) with that section’s own “Save” button; the display calendar has no save button.',
      },
      {
        pin: null,
        fa: 'زبانه «امنیت» تنظیمات کپچا را دارد (کپچای سفارشی به‌صورت پیش‌فرض روشن است) و بخش «مبنای پیش‌فرض مصرف» هم در همین صفحه تنظیم می‌شود.',
        en: 'The “Security” tab holds the captcha settings (the custom captcha is on by default), and the “Default usage basis” section is set on this page too.',
      },
    ],
  },
]

/**
 * New i18n keys for the build agent to add to i18n.ts. Every title,
 * intro and step from GUIDE_SECTIONS is keyed here; nothing is left
 * un-keyed. Keys that already exist in i18n.ts are NOT included.
 */
export const GUIDE_I18N_KEYS: Record<string, { fa: string; en: string }> = {
  guideLoginTitle: { fa: 'ورود به پنل', en: 'Sign in to the panel' },
  guideLoginIntro: {
    fa: 'ورود با رایانامه و رمز عبور مدیر انجام می‌شود؛ یک چالش امنیتی هم پیش از ورود حل می‌شود.',
    en: 'Sign in with the admin email and password; a security challenge must also be solved before signing in.',
  },
  guideLoginStep1: { fa: 'رایانامه مدیر را در فیلد «رایانامه» وارد کنید.', en: 'Enter the admin email in the “Email” field.' },
  guideLoginStep2: { fa: 'رمز عبور را در فیلد «رمز عبور» وارد کنید.', en: 'Enter the password in the “Password” field.' },
  guideLoginStep3: {
    fa: 'پاسخ چالش «تأیید امنیتی» را در فیلد «پاسخ» بنویسید؛ اگر پاسخ نادرست بود، «چالش تازه» را حل کنید.',
    en: 'Type the answer to the “Security check” challenge in the “Answer” field; if the answer is wrong, solve the “New challenge”.',
  },
  guideLoginStep4: { fa: 'روی دکمه «ورود» بزنید تا وارد داشبورد شوید.', en: 'Click the “Sign in” button to enter the dashboard.' },
  guideLoginStep5: {
    fa: 'اگر رمز عبور را فراموش کرده‌اید، «رمز عبور را فراموش کرده‌ام» را بزنید؛ بازنشانی در یک پنجره باز می‌شود، نه یک صفحه جدا.',
    en: 'If you forgot the password, click “Forgot password”; the reset opens in a popup, not a separate page.',
  },
  guideDashboardTitle: { fa: 'داشبورد', en: 'Dashboard' },
  guideDashboardIntro: {
    fa: 'داشبورد چهار کارت آماری و شش ویجت دارد: وضعیت سرویس‌ها، مشتریان اخیر، سرویس‌های پرمصرف، دستگاه‌های فعال، آخرین بسته‌ها و مصرف ساعتی.',
    en: 'The dashboard has four stat cards and six widgets: service status, recent customers, high-usage services, active devices, last activated packages and hourly traffic.',
  },
  guideDashboardStep1: {
    fa: 'در ویجت «مصرف ترافیک روزانه برحسب ساعت» مصرف امروز را ساعت‌به‌ساعت ببینید.',
    en: 'In the “Hourly daily traffic” widget, see today’s usage hour by hour.',
  },
  guideDashboardStep2: {
    fa: 'در ویجت «سرویس‌های با مصرف بالا» سرویس‌هایی را ببینید که به پایان سهمیه خود نزدیک شده‌اند.',
    en: 'In the “High-usage services” widget, see the services that are close to running out of quota.',
  },
  guideDashboardStep3: {
    fa: 'روی هر کارت آماری بالای صفحه (سرویس‌های فعال، سرویس‌های غیرفعال، مشتریان فعال، مشتریان غیرفعال) بزنید تا فهرست همان مورد باز شود.',
    en: 'Click any stat card at the top of the page (active services, inactive services, active customers, inactive customers) to open that list.',
  },
  guideDashboardStep4: {
    fa: 'ویجت‌ها را با دسته جابه‌جا کنید، با دستگیره گوشه تغییر اندازه دهید و با فلش جمع کنید؛ چیدمان برای هر مدیر ذخیره می‌شود.',
    en: 'Drag widgets by the grip to reorder them, resize them with the corner handle and collapse them with the chevron; the layout is saved per admin.',
  },
  guideDevicesTitle: { fa: 'دستگاه‌ها', en: 'Devices' },
  guideDevicesIntro: {
    fa: 'دستگاه‌ها روترها و سوئیچ‌هایی هستند که اکشن‌ها با SSH روی آن‌ها اجرا می‌شود؛ هر دستگاه به یک سرور NfSen وصل می‌شود تا ترافیکش خوانده شود.',
    en: 'Devices are the routers and switches that actions run on over SSH; each device connects to an NfSen server so its traffic can be read.',
  },
  guideDevicesStep1: {
    fa: 'از منوی «دستگاه‌ها» فهرست دستگاه‌ها را باز کنید؛ نام میزبان، نقش، آدرس و وضعیت هر دستگاه در جدول دیده می‌شود.',
    en: 'Open the device list from the “Devices” menu; the table shows each device’s hostname, role, address and status.',
  },
  guideDevicesStep2: {
    fa: 'روی «دستگاه جدید» بزنید و نام میزبان، نقش (روتر یا سوئیچ)، آدرس مدیریت، پورت، نام کاربری و رمز عبور SSH و سرور NfSen را وارد کنید، سپس «آزمایش اتصال» را بزنید و ذخیره کنید.',
    en: 'Click “New device” and enter the hostname, role (router or switch), management address, port, SSH username and password, and NfSen server, then click “Test connection” and save.',
  },
  guideDevicesStep3: {
    fa: 'از ستون عملیات هر ردیف، «شل‌ها» را برای دیدن و ویرایش شل اکشن‌های همان دستگاه باز کنید؛ «ویرایش»، «آزمایش اتصال» و «حذف» هم همان‌جاست.',
    en: 'From the actions column of a row, open “Shells” to view and edit that device’s action shells; “Edit”, “Test connection” and “Delete” are there too.',
  },
  guideDevicesStep4: {
    fa: '«آزمایش اتصال» اتصال SSH به دستگاه را بررسی می‌کند؛ در نسخه نمایشی نتیجه نمایشی است و به دستگاه واقعی وصل نمی‌شود.',
    en: '“Test connection” checks the SSH connection to the device; in the canned-data build the result is simulated and it does not connect to a real device.',
  },
  guideNfsenTitle: { fa: 'سرورهای NfSen', en: 'NfSen servers' },
  guideNfsenIntro: {
    fa: 'سرورهای NfSen فلوهای ترافیک را جمع می‌کنند؛ مصرف هر اینترفیس و آی‌پی از همین‌جا خوانده می‌شود.',
    en: 'NfSen servers collect traffic flows; per-interface and per-IP usage is read from here.',
  },
  guideNfsenStep1: {
    fa: 'از منوی «دستگاه‌ها» گزینه «سرورهای NfSen» را باز کنید تا فهرست منابع دیده شود.',
    en: 'Open “NfSen servers” from the “Devices” menu to see the list of sources.',
  },
  guideNfsenStep2: {
    fa: 'روی «افزودن منبع» بزنید و نام منبع، نسخه فلو (v5، v9 یا IPFIX) از فهرست کشویی، آدرس سرور (میزبان:پورت) و ریشه داده را وارد کنید و «ایجاد منبع» را بزنید.',
    en: 'Click “Add source” and enter the source name, pick the flow version (v5, v9 or IPFIX) from the dropdown, enter the server address (host:port) and data root, then click “Create source”.',
  },
  guideNfsenStep3: {
    fa: 'در هر ردیف، آدرس سرور و آخرین دریافت را ببینید؛ با «ویرایش» و «حذف» منبع را مدیریت کنید، با «تست اتصال» و «تست جمع‌آوری» اتصال و جمع‌آوری را بررسی کنید و پس از ذخیره، مصرف هر اینترفیس و آی‌پی را از «ترافیک‌های مصرف‌شده» ببینید.',
    en: 'In each row, see the server address and the last pull; manage the source with “Edit” and “Delete”, check the connection and the collection with “Test connection” and “Test collection”, and after saving, see per-interface and per-IP usage in “Consumed traffic”.',
  },
  guideCustomersTitle: { fa: 'مشتری‌ها', en: 'Customers' },
  guideCustomersIntro: {
    fa: 'مشتری‌ها از WHMCS می‌آیند (منبع: WHMCS)؛ هر مشتری سرویس‌ها، سهمیه و مبنای مصرف خودش را دارد.',
    en: 'Customers come from WHMCS (Source: WHMCS); each customer has its own services, quota and usage basis.',
  },
  guideCustomersStep1: {
    fa: 'از منوی «مشتریان» فهرست مشتری‌ها را باز کنید؛ نام، رایانامه، همراه، تاریخ تولد، شناسه WHMCS، شمار سرویس‌ها و درصد مصرف هر مشتری در جدول است.',
    en: 'Open the customer list from the “Customers” menu; the table shows each customer’s name, email, mobile, birth date, WHMCS ID, service count and usage percent.',
  },
  guideCustomersStep2: {
    fa: 'روی «افزودن مشتری» بزنید و نام و نام خانوادگی، رایانامه، شماره همراه، تاریخ تولد، شناسه کاربر در WHMCS و وضعیت را وارد کنید.',
    en: 'Click “Add customer” and enter the full name, email, mobile number, birth date, WHMCS user ID and status.',
  },
  guideCustomersStep3: {
    fa: 'در هر ردیف مشتری، با «ویرایش» اطلاعات را اصلاح کنید، با «اقدام» یک اکشن به مشتری تخصیص دهید و با «حذف» مشتری را حذف کنید.',
    en: 'In each customer row, use “Edit” to correct the details, “Assign” to assign an action to the customer, and “Delete” to remove the customer.',
  },
  guideCustomersStep4: {
    fa: 'ستون «مبنای مصرف» نشان می‌دهد مصرف این مشتری با دانلود، آپلود یا هر دو سنجیده می‌شود؛ مبنای مشتری از فرم ویرایش مشتری تنظیم می‌شود.',
    en: 'The “Usage basis” column shows whether this customer’s usage is counted by download, upload or both; the customer’s basis is set in the customer edit form.',
  },
  guideServicesTitle: { fa: 'سرویس‌ها', en: 'Services' },
  guideServicesIntro: {
    fa: 'سرویس یعنی سهمیه ترافیک یک مشتری روی یک اینترفیس؛ خرید در WHMCS شناسه سرویس می‌سازد و پنل آن را روی روتر Shape می‌کند و مصرفش را با NfSen می‌خواند.',
    en: 'A service is one customer’s traffic quota on one interface; buying in WHMCS creates the service ID, and the panel shapes it on the router and reads its usage with NfSen.',
  },
  guideServicesStep1: {
    fa: 'از منوی «سرویس‌ها» فهرست سرویس‌ها را باز کنید؛ سرویس، مشتری، بسته، سهمیه، مصرف، درصد مصرف، مبنای مصرف و وضعیت هر سرویس در جدول است.',
    en: 'Open the service list from the “Services” menu; the table shows each service’s service, customer, package, quota, usage, usage percent, usage basis and status.',
  },
  guideServicesStep2: {
    fa: 'برای سرویس تازه روی «سرویس جدید» بزنید (سرویس WHMCS) یا برای ساخت دستی روی «سرویس دستی» بزنید.',
    en: 'For a new service click “New service” (a WHMCS service) or click “Manual service” to create one manually.',
  },
  guideServicesStep3: {
    fa: 'در فرم دستی، بسته، سهمیه (گیگابایت)، مشتری، شناسه سرویس، «اینترفیس سرویس در دستگاه»، «دستگاه روتر»، «پهنای باند Shape شده» (مگابیت بر ثانیه)، رنج آی‌پی و نوع اینترفیس را کامل کنید و ذخیره کنید.',
    en: 'In the manual form, fill in the package, quota (GB), customer, service ID, “Service interface on device”, “Router device”, “Shaped bandwidth” (Mbps), IP range and interface type, then save.',
  },
  guideServicesStep4: {
    fa: 'چرخه واقعی سرویس: پس از خرید در WHMCS شناسه سرویس صادر می‌شود؛ مدیر اطلاعات را در مدیریت WHMCS کامل می‌کند و «راه اندازی سرویس» را می‌زند؛ آن‌گاه Shape با SSH روی روتر اجرا می‌شود و ترافیک از سرور NfSen همان دستگاه خوانده می‌شود.',
    en: 'The real service lifecycle: after the WHMCS purchase a service ID is issued; the admin completes the details in the WHMCS admin and clicks Launch service; the shape then runs over SSH on the router and traffic is read from that device’s NfSen server.',
  },
  guideServicesStep5: {
    fa: 'با اتمام سهمیه، شل اکشن محدودکننده اجرا می‌شود؛ با خرید دوباره، شل «آزاد سازی» جفت‌شده با همان سیاست اجرا می‌شود تا محدودیت برداشته شود.',
    en: 'When the quota runs out, the limiting action’s shell runs; on re-purchase, the paired release shell of the same policy runs to lift the limit.',
  },
  guideTrafficBasisTitle: { fa: 'مبنای مصرف ترافیک', en: 'Traffic usage basis' },
  guideTrafficBasisIntro: {
    fa: 'مبنای مصرف مشخص می‌کند سهمیه با دانلود، آپلود یا هر دو سنجیده شود؛ در چهار سطح حل می‌شود: سرویس، مشتری، گروه مشتری، گروه سرویس.',
    en: 'The usage basis decides whether quota is counted by download, upload or both; it resolves across four levels: service, customer, customer group, service group.',
  },
  guideTrafficBasisStep1: {
    fa: 'در «تنظیمات»، بخش «مبنای پیش‌فرض مصرف» را باز کنید و روی انتخابگر مبنا بزنید.',
    en: 'In “Settings”, open the “Default usage basis” section and click the basis selector.',
  },
  guideTrafficBasisStep2: {
    fa: 'یک سطح را برگزینید: «از گروه سرویس» (پیش‌فرض)، «بر اساس مشتری»، «دانلود»، «آپلود» یا «دانلود + آپلود».',
    en: 'Pick one level: “From service group” (the default), “Based on customer”, “Download”, “Upload” or “Download + upload”.',
  },
  guideTrafficBasisStep3: {
    fa: 'روی «ذخیره» بزنید تا مبنای پیش‌فرض سامانه ثبت شود.',
    en: 'Click “Save” to store the system-wide default basis.',
  },
  guideTrafficBasisStep4: {
    fa: 'ترتیب حل مبنا این است: نخست مبنای خود سرویس، سپس مشتری، سپس گروه مشتری و در پایان گروه سرویس؛ اگر هیچ‌جا مقداری تعیین نشده باشد، دانلود + آپلود شمارش می‌شود. مبنای یک سرویس را می‌توان در فرم همان سرویس با «از مشتری» یا «از گروه سرویس» بازنویسی کرد.',
    en: 'The basis resolves in this order: the service itself first, then the customer, then the customer group, and finally the service group; if nothing is set anywhere, download + upload are counted. One service’s basis can be overridden in that service’s form with “From customer” or “From service group”.',
  },
  guideTemplatesTitle: { fa: 'قالب‌های دستور', en: 'Command templates' },
  guideTemplatesIntro: {
    fa: 'قالب دستور، شل آماده‌ای است که روی دستگاه اجرا می‌شود؛ هر قالب نسخه دارد و پیش از تایید، در محیط آزمایشی بررسی می‌شود.',
    en: 'A command template is a ready-made shell that runs on a device; every template is versioned and checked in a sandbox before approval.',
  },
  guideTemplatesStep1: {
    fa: 'از منوی «قالب‌های دستور» جدول قالب‌ها را باز کنید؛ نام، مدل، اکشن، هدف و وضعیت هر قالب در جدول است.',
    en: 'Open the template table from the “Command templates” menu; the table shows each template’s name, model, action, purpose and status.',
  },
  guideTemplatesStep2: {
    fa: 'روی «قالب جدید» بزنید و نام، هدف، متغیرهای قالب (با کاما جدا کنید) و متن شل را وارد کنید.',
    en: 'Click “New template” and enter the name, purpose, template variables (comma-separated) and the shell body.',
  },
  guideTemplatesStep3: {
    fa: 'متن شل باید با `end` و سپس `write memory` تمام شود و فقط از متغیرهایی استفاده کند که در همان قالب اعلام شده‌اند.',
    en: 'The shell body must end with `end` and then `write memory`, and it may only use variables declared in the same template.',
  },
  guideTemplatesStep4: {
    fa: 'کلمه‌های ممنوع (مانند reload و erase و format و delete و copy و debug) هنگام ذخیره بررسی می‌شوند: خطا داخل همان پنجره نمایش داده می‌شود، پنجره باز می‌ماند و کلمه‌های پرچم‌دار قرمز نشان داده می‌شوند.',
    en: 'Forbidden words (such as reload, erase, format, delete, copy and debug) are checked on save: the error appears inside the same popup, the popup stays open and the flagged words are shown in red.',
  },
  guideTemplatesStep5: {
    fa: 'در هر ردیف قالب، وضعیت نسخه را ببینید (پیش‌نویس یا تاییدشده)؛ با «اجرای خشک» قالب را بی‌خطر آزمایش کنید، با «تایید» آن را تایید کنید و با «ویرایش» یا «حذف» مدیریت کنید.',
    en: 'In each template row, see the version status (Draft or Approved); test the template safely with “Dry run”, approve it with “Approve”, and manage it with “Edit” or “Delete”.',
  },
  guidePoliciesTitle: { fa: 'سیاست‌ها', en: 'Policies' },
  guidePoliciesIntro: {
    fa: 'سیاست مشخص می‌کند با اتمام ترافیک چه اتفاقی بیفتد: هشدار، محدودسازی، اجرای شل یا تعلیق؛ هر سیاست یک اکشن «آزاد سازی» جفت‌شده هم دارد.',
    en: 'A policy decides what happens when traffic runs out: notify, throttle, run a shell or suspend; every policy also has a paired release action.',
  },
  guidePoliciesStep1: {
    fa: 'از منوی «سیاست‌ها» جدول سیاست‌ها را باز کنید؛ نام، اکشن، آستانه و وضعیت هر سیاست در جدول است.',
    en: 'Open the policy table from the “Policies” menu; the table shows each policy’s name, action, threshold and status.',
  },
  guidePoliciesStep2: {
    fa: 'برای ساخت سیاست تازه، از «لیست اکشن‌ها» دکمه «سیاست جدید» را بزنید؛ در صفحه سیاست‌ها دکمه ساخت نیست و سیاست‌ها همان‌جا ساخته می‌شوند.',
    en: 'To create a new policy, click the “New policy” button on the “Actions list” page; the Policies page itself has no create button, policies are created there.',
  },
  guidePoliciesStep3: {
    fa: 'روی یک ردیف سیاست بزنید تا جزئیات، «اقدام‌های پایان ترافیک» و تخصیص‌ها دیده شود؛ از همان ردیف با «ویرایش» اصلاح کنید و با «فعال» یا «غیرفعال» و «حذف» مدیریت کنید.',
    en: 'Click a policy row to see its details, “Exhaustion actions” and assignments; edit it with “Edit” from the same row and manage it with “Enable” or “Disable” and “Delete”.',
  },
  guidePoliciesStep4: {
    fa: '«اقدام‌های پایان ترافیک» یک فهرست مرتب از مرحله‌هاست (هشدار، محدودسازی، شل، تعلیق) که با اتمام ترافیک سرویس اجرا می‌شوند؛ در فرم ویرایش سیاست، اکشن «آزاد سازی» جفت‌شده را هم انتخاب کنید تا با خرید دوباره، محدودیت برداشته شود.',
    en: '“Exhaustion actions” is an ordered list of steps (notify, throttle, shell, suspend) that run when a service’s traffic runs out; in the policy edit form, also pick the paired release action so the limit is lifted on re-purchase.',
  },
  guideReportsTitle: { fa: 'گزارش‌ها', en: 'Reports' },
  guideReportsIntro: {
    fa: 'گزارش‌ها مصرف را نشان می‌دهند: روز اوج مصرف و پرمصرف‌ترین سرویس‌ها؛ خروجی گزارش را می‌توان با بازه زمانی و محدوده مشخص گرفت.',
    en: 'Reports show usage: the peak day and the top consumers; a report export can be taken with a date range and a scope.',
  },
  guideReportsStep1: {
    fa: 'از منوی «گزارش‌ها» صفحه گزارش را باز کنید؛ کارت «روز اوج مصرف» و جدول «پرمصرف‌ترین سرویس‌ها» در همین صفحه است.',
    en: 'Open the reports page from the “Reports” menu; the “Peak day” card and the “Top consumers” table are on this page.',
  },
  guideReportsStep2: {
    fa: 'روی «خروجی گزارش» بزنید و در پنجره بازشده، «خروجی JSON» یا «خروجی CSV» را انتخاب کنید.',
    en: 'Click “Export report” and, in the popup that opens, choose “Export JSON” or “Export CSV”.',
  },
  guideReportsStep3: {
    fa: 'در همان پنجره، «از تاریخ» و «تا تاریخ» را وارد کنید و محدوده گزارش را برگزینید (همه، گروه کاربر، کاربر یا سرویس).',
    en: 'In the same popup, enter the “From date” and “To date” and pick the report scope (all, user group, user or service).',
  },
  guideReportsStep4: {
    fa: 'تقویم‌های «از تاریخ» و «تا تاریخ» با همان تقویم نمایشی مدیر کار می‌کنند (شمسی، میلادی یا هجری) که در «تنظیمات» انتخاب شده است.',
    en: 'The “From date” and “To date” pickers use the admin’s display calendar (Shamsi, Gregorian or Hijri) chosen in “Settings”.',
  },
  guideSettingsTitle: { fa: 'تنظیمات', en: 'Settings' },
  guideSettingsIntro: {
    fa: 'تنظیمات در زبانه‌های عمومی، امنیت، رایانامه، پیامک و تلگرام است؛ تقویم نمایشی و مبنای پیش‌فرض مصرف هم در همین صفحه‌اند.',
    en: 'Settings live in the General, Security, Email, SMS and Telegram tabs; the display calendar and the default usage basis are on this page too.',
  },
  guideSettingsStep1: {
    fa: 'از منوی «تنظیمات» وارد صفحه شوید و زبانه «عمومی» را برگزینید.',
    en: 'Open the “Settings” page from the menu and pick the “General” tab.',
  },
  guideSettingsStep2: {
    fa: 'در بخش «تقویم نمایشی» یکی از شمسی، میلادی یا هجری را انتخاب کنید؛ تاریخ‌ها در همه‌جای پنل با همین تقویم نشان داده می‌شوند و انتخاب بلافاصله اعمال می‌شود.',
    en: 'In the “Display calendar” section, pick Shamsi, Gregorian or Hijri; dates everywhere in the panel are shown in this calendar, and the choice applies immediately.',
  },
  guideSettingsStep3: {
    fa: 'تغییرات بخش‌های عمومی (مانند نام پنل) را با دکمه «ذخیره» همان بخش ثبت کنید؛ تقویم نمایشی دکمه ذخیره ندارد.',
    en: 'Save changes to the General sections (such as the panel name) with that section’s own “Save” button; the display calendar has no save button.',
  },
  guideSettingsStep4: {
    fa: 'زبانه «امنیت» تنظیمات کپچا را دارد (کپچای سفارشی به‌صورت پیش‌فرض روشن است) و بخش «مبنای پیش‌فرض مصرف» هم در همین صفحه تنظیم می‌شود.',
    en: 'The “Security” tab holds the captcha settings (the custom captcha is on by default), and the “Default usage basis” section is set on this page too.',
  },
}
