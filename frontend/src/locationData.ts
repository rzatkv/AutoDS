// Offline location dataset for the cascading weather-location picker
// (user, 2026-12-02): Country → Province → City dropdowns, NO free-text
// typing and NO live search call — the picker is fully bundled. Iran
// is covered in full (all 31 provinces + major cities — the user's
// home country and the most-used path); other countries carry their
// major provinces + cities. Every city carries coordinates for the
// weather/season logic. Every entry carries fa + en names so the
// dropdown labels are Persian in the fa UI and Latin in the en UI.
//
// Stored location shape is unchanged (migration 0025): city, country,
// latitude, longitude — the province is navigation only, never stored.
// The stored city/country names are the LATIN (en) names (matching the
// backend defaults 'Tehran'/'Iran'); display localizes at render via
// formatWeatherLocation() in locationPrefs.ts, which consults this
// dataset first.
import type { WeatherLocation } from './weather'
import type { Lang } from './i18n'

export type LocationCity = {
  /** Latin name (canonical — this is what is stored). */
  name: string
  /** Persian name (dropdown label in the fa UI). */
  nameFa: string
  latitude: number
  longitude: number
}

export type LocationProvince = {
  name: string
  nameFa: string
  cities: LocationCity[]
}

export type LocationCountry = {
  /** ISO 3166-1 alpha-2 code (stable key; also the Nominatim country_code). */
  code: string
  name: string
  nameFa: string
  provinces: LocationProvince[]
}

function city(name: string, nameFa: string, latitude: number, longitude: number): LocationCity {
  return { name, nameFa, latitude, longitude }
}

function province(name: string, nameFa: string, cities: LocationCity[]): LocationProvince {
  return { name, nameFa, cities }
}

function country(
  code: string, name: string, nameFa: string, provinces: LocationProvince[],
): LocationCountry {
  return { code, name, nameFa, provinces }
}

export const LOCATION_COUNTRIES: LocationCountry[] = [
  country('IR', 'Iran', 'ایران', [
    province('Tehran', 'تهران', [
      city('Tehran', 'تهران', 35.6892, 51.389),
      city('Eslamshahr', 'اسلامشهر', 35.5595, 51.2345),
      city('Shahriar', 'شهریار', 35.6597, 51.0591),
      city('Varamin', 'ورامین', 35.3242, 51.6457),
      city('Pakdasht', 'پاکدشت', 35.4794, 51.6839),
      city('Robat Karim', 'رباط کریم', 35.4843, 51.0822),
      city('Damavand', 'دماوند', 35.7183, 52.0652),
      city('Firuzkuh', 'فیروزکوه', 35.7556, 52.7703),
    ]),
    province('Alborz', 'البرز', [
      city('Karaj', 'کرج', 35.8401, 50.9391),
      city('Nazarabad', 'نظرآباد', 35.9543, 50.6058),
      city('Hashtgerd', 'هشتگرد', 35.9607, 50.6844),
      city('Eshtehard', 'اشتهارد', 35.7252, 50.3667),
      city('Taleghan', 'طالقان', 36.1772, 50.7689),
    ]),
    province('Isfahan', 'اصفهان', [
      city('Isfahan', 'اصفهان', 32.6572, 51.6776),
      city('Kashan', 'کاشان', 33.9797, 51.4789),
      city('Najafabad', 'نجف‌آباد', 32.6347, 51.3655),
      city('Khomeyni Shahr', 'خمینی‌شهر', 32.6972, 51.5214),
      city('Shahin Shahr', 'شاهین‌شهر', 32.8631, 51.5473),
      city('Natanz', 'نطنز', 33.5131, 51.9162),
      city('Aran va Bidgol', 'آران و بیدگل', 34.0594, 51.4817),
      city('Semirom', 'سمیرم', 31.4142, 51.5697),
    ]),
    province('Fars', 'فارس', [
      city('Shiraz', 'شیراز', 29.5918, 52.5837),
      city('Marvdasht', 'مرودشت', 29.8742, 52.8025),
      city('Jahrom', 'جهرم', 28.5, 53.5594),
      city('Fasa', 'فسا', 28.9383, 53.6489),
      city('Kazerun', 'کازرون', 29.6194, 51.6547),
      city('Darab', 'داراب', 28.7519, 54.5483),
      city('Lar', 'لار', 27.6833, 54.3333),
      city('Abadeh', 'آباده', 31.1608, 52.6506),
      city('Nurabad', 'نورآباد', 30.1147, 51.5236),
    ]),
    province('Razavi Khorasan', 'خراسان رضوی', [
      city('Mashhad', 'مشهد', 36.2972, 59.6057),
      city('Nishapur', 'نیشابور', 36.2133, 58.7958),
      city('Sabzevar', 'سبزوار', 36.2126, 57.6819),
      city('Torbat-e Heydarieh', 'تربت حیدریه', 35.2797, 59.2167),
      city('Quchan', 'قوچان', 37.1061, 58.5094),
      city('Torbat-e Jam', 'تربت جام', 35.2436, 60.6225),
      city('Taybad', 'تایباد', 34.7398, 60.7756),
      city('Kashmar', 'کاشمر', 35.2383, 58.4656),
      city('Gonabad', 'گناباد', 34.3528, 58.6836),
      city('Chenaran', 'چناران', 36.645, 59.1217),
    ]),
    province('East Azerbaijan', 'آذربایجان شرقی', [
      city('Tabriz', 'تبریز', 38.08, 46.2919),
      city('Maragheh', 'مراغه', 37.3961, 46.2392),
      city('Marand', 'مرند', 38.4328, 45.7747),
      city('Ahar', 'اهر', 38.4775, 47.0697),
      city('Mianeh', 'میانه', 37.4219, 47.7167),
      city('Bonab', 'بناب', 37.3408, 46.0564),
      city('Sarab', 'سراب', 37.9431, 47.5369),
      city('Shabestar', 'شبستر', 38.1831, 45.7025),
    ]),
    province('West Azerbaijan', 'آذربایجان غربی', [
      city('Urmia', 'ارومیه', 37.5527, 45.0759),
      city('Khoy', 'خوی', 38.5503, 44.9522),
      city('Mahabad', 'مهاباد', 36.7672, 45.7219),
      city('Bukan', 'بوکان', 36.5219, 46.2097),
      city('Miandoab', 'میاندوآب', 36.9667, 46.0992),
      city('Salmas', 'سلماس', 38.1975, 44.7667),
      city('Piranshahr', 'پیرانشهر', 36.7003, 45.1414),
      city('Sardasht', 'سردشت', 36.1553, 45.4819),
    ]),
    province('Kerman', 'کرمان', [
      city('Kerman', 'کرمان', 30.2839, 57.083),
      city('Rafsanjan', 'رفسنجان', 30.3547, 55.9939),
      city('Jiroft', 'جیرفت', 28.6781, 57.7406),
      city('Bam', 'بم', 29.1061, 58.3575),
      city('Sirjan', 'سیرجان', 29.4514, 55.6808),
      city('Zarand', 'زرند', 30.8128, 56.5644),
      city('Kahnuj', 'کهنوج', 27.9511, 57.7003),
      city('Shahr-e Babak', 'شهربابک', 30.1164, 55.1186),
    ]),
    province('Khuzestan', 'خوزستان', [
      city('Ahvaz', 'اهواز', 31.3183, 48.6842),
      city('Dezful', 'دزفول', 32.3822, 48.4644),
      city('Abadan', 'آبادان', 30.3392, 48.3043),
      city('Khorramshahr', 'خرمشهر', 30.4258, 48.1833),
      city('Andimeshk', 'اندیمشک', 32.4572, 48.3486),
      city('Shushtar', 'شوشتر', 32.0456, 48.8569),
      city('Behbahan', 'بهبهان', 30.5958, 50.2417),
      city('Masjed Soleyman', 'مسجدسلیمان', 31.9364, 49.3022),
      city('Izeh', 'ایذه', 31.8297, 49.8672),
    ]),
    province('Gilan', 'گیلان', [
      city('Rasht', 'رشت', 37.2808, 49.5831),
      city('Bandar-e Anzali', 'بندر انزلی', 37.4717, 49.4608),
      city('Lahijan', 'لاهیجان', 37.2072, 50.0089),
      city('Astara', 'آستارا', 38.4291, 48.8725),
      city('Talesh', 'تالش', 37.7989, 48.9058),
      city('Rudsar', 'رودسر', 37.1367, 50.2886),
      city('Fuman', 'فومن', 37.2242, 49.3111),
      city('Langarud', 'لنگرود', 37.1969, 50.1553),
    ]),
    province('Mazandaran', 'مازندران', [
      city('Sari', 'ساری', 36.5633, 53.0601),
      city('Babol', 'بابل', 36.5514, 52.6789),
      city('Amol', 'آمل', 36.4696, 52.3507),
      city('Qaem Shahr', 'قائم‌شهر', 36.4636, 52.8636),
      city('Behshahr', 'بهشهر', 36.6903, 53.5458),
      city('Noshahr', 'نوشهر', 36.6483, 51.4964),
      city('Chalous', 'چالوس', 36.6546, 51.4219),
      city('Tonekabon', 'تنکابن', 36.8167, 50.8756),
      city('Ramsar', 'رامسر', 36.9267, 50.6436),
      city('Babolsar', 'بابلسر', 36.7008, 52.6489),
    ]),
    province('Golestan', 'گلستان', [
      city('Gorgan', 'گرگان', 36.8417, 54.4347),
      city('Gonbad-e Kavus', 'گنبد کاووس', 37.25, 55.1672),
      city('Aliabad', 'علی‌آباد', 36.9108, 54.8669),
      city('Bandar Torkaman', 'بندر ترکمن', 36.8872, 54.0747),
      city('Kordkuy', 'کردکوی', 36.7947, 54.1114),
      city('Azadshahr', 'آزادشهر', 37.0869, 55.1719),
    ]),
    province('Lorestan', 'لرستان', [
      city('Khorramabad', 'خرم‌آباد', 33.4878, 48.3558),
      city('Borujerd', 'بروجرد', 33.8972, 48.7517),
      city('Dorud', 'دورود', 33.4933, 49.0628),
      city('Kuhdasht', 'کوهدشت', 33.5308, 47.6111),
      city('Aligudarz', 'الیگودرز', 33.4006, 49.6947),
      city('Azna', 'ازنا', 33.4583, 49.4558),
      city('Nurabad', 'نورآباد', 34.0733, 47.9725),
    ]),
    province('Kurdistan', 'کردستان', [
      city('Sanandaj', 'سنندج', 35.3219, 46.9861),
      city('Saqqez', 'سقز', 36.2472, 46.2667),
      city('Marivan', 'مریوان', 35.5258, 46.1767),
      city('Baneh', 'بانه', 35.9975, 45.8853),
      city('Bijar', 'بیجار', 35.8689, 47.6036),
      city('Qorveh', 'قروه', 35.1664, 47.8044),
      city('Kamyaran', 'کامیاران', 34.7956, 46.9358),
    ]),
    province('Kermanshah', 'کرمانشاه', [
      city('Kermanshah', 'کرمانشاه', 34.3142, 47.065),
      city('Eslamabad-e Gharb', 'اسلام‌آباد غرب', 34.1094, 46.5275),
      city('Kangavar', 'کنگاور', 34.5043, 47.9653),
      city('Javanrud', 'جوانرود', 34.8064, 46.4917),
      city('Sarpol-e Zahab', 'سرپل ذهاب', 34.4611, 45.8628),
      city('Sahneh', 'صحنه', 34.4819, 47.6906),
      city('Harsin', 'هرسین', 34.2722, 47.5858),
    ]),
    province('Hamadan', 'همدان', [
      city('Hamadan', 'همدان', 34.7983, 48.5147),
      city('Malayer', 'ملایر', 34.2982, 48.8236),
      city('Nahavand', 'نهاوند', 34.1883, 48.3758),
      city('Tuyserkan', 'تویسرکان', 34.5497, 48.4458),
      city('Asadabad', 'اسدآباد', 34.7822, 48.1183),
      city('Bahar', 'بهار', 34.9069, 48.4414),
    ]),
    province('Markazi', 'مرکزی', [
      city('Arak', 'اراک', 34.0917, 49.6892),
      city('Saveh', 'ساوه', 35.0214, 50.3567),
      city('Khomeyn', 'خمین', 33.6422, 50.0789),
      city('Mahallat', 'محلات', 33.9053, 50.4536),
      city('Delijan', 'دلیجان', 33.9903, 50.6836),
      city('Ashtian', 'آشتیان', 34.5228, 50.2272),
      city('Shazand', 'شازند', 33.9278, 49.4125),
    ]),
    province('Qom', 'قم', [
      city('Qom', 'قم', 34.6416, 50.8747),
      city('Jafariyeh', 'جعفریه', 34.7903, 50.5142),
      city('Kahak', 'کهک', 34.3936, 50.8633),
    ]),
    province('Qazvin', 'قزوین', [
      city('Qazvin', 'قزوین', 36.2695, 50.0041),
      city('Takestan', 'تاکستان', 36.0694, 49.695),
      city('Abyek', 'آبیک', 36.0397, 50.5308),
      city('Alvand', 'الوند', 36.1892, 50.0647),
      city('Buin Zahra', 'بوئین‌زهرا', 35.7675, 50.0578),
    ]),
    province('Zanjan', 'زنجان', [
      city('Zanjan', 'زنجان', 36.675, 48.4787),
      city('Abhar', 'ابهر', 36.1481, 49.2181),
      city('Khorramdarreh', 'خرمدره', 36.2064, 49.1892),
      city('Mahneshan', 'ماه‌نشان', 36.7458, 47.6714),
    ]),
    province('Semnan', 'سمنان', [
      city('Semnan', 'سمنان', 35.5759, 53.3953),
      city('Shahroud', 'شاهرود', 36.4189, 54.9767),
      city('Damghan', 'دامغان', 36.1683, 54.3481),
      city('Garmsar', 'گرمسار', 35.2183, 52.3408),
      city('Mehdishahr', 'مهدی‌شهر', 35.7103, 53.3547),
    ]),
    province('Yazd', 'یزد', [
      city('Yazd', 'یزد', 31.8972, 54.3567),
      city('Meybod', 'میبد', 32.2258, 54.0164),
      city('Ardakan', 'اردکان', 32.3089, 54.0189),
      city('Bafq', 'بافق', 31.6033, 55.4044),
      city('Taft', 'تفت', 31.7472, 54.2083),
      city('Mehriz', 'مهریز', 31.5922, 54.4314),
    ]),
    province('Hormozgan', 'هرمزگان', [
      city('Bandar Abbas', 'بندرعباس', 27.1865, 56.2808),
      city('Minab', 'میناب', 27.1317, 57.0875),
      city('Bandar Lengeh', 'بندرلنگه', 26.5578, 54.8806),
      city('Qeshm', 'قشم', 26.9594, 56.2728),
      city('Kish', 'کیش', 26.5589, 53.9906),
      city('Hajiabad', 'حاجی‌آباد', 28.3092, 55.9019),
      city('Rudan', 'رودان', 27.4389, 57.1897),
    ]),
    province('Sistan and Baluchestan', 'سیستان و بلوچستان', [
      city('Zahedan', 'زاهدان', 29.4963, 60.8629),
      city('Zabol', 'زابل', 31.0325, 61.4892),
      city('Iranshahr', 'ایرانشهر', 27.2025, 60.6847),
      city('Chabahar', 'چابهار', 25.2919, 60.643),
      city('Saravan', 'سراوان', 27.3747, 62.3347),
      city('Khash', 'خاش', 28.2211, 61.2158),
      city('Nik Shahr', 'نیک‌شهر', 26.2247, 60.2144),
    ]),
    province('Bushehr', 'بوشهر', [
      city('Bushehr', 'بوشهر', 28.9234, 50.8203),
      city('Borazjan', 'برازجان', 29.2692, 51.2158),
      city('Genaveh', 'گناوه', 29.5731, 50.5178),
      city('Kangan', 'کنگان', 27.8344, 52.0625),
      city('Jam', 'جم', 27.8278, 52.3303),
      city('Deylam', 'دیلم', 30.0553, 50.1633),
      city('Asaluyeh', 'عسلویه', 27.4664, 52.6147),
    ]),
    province('Chaharmahal and Bakhtiari', 'چهارمحال و بختیاری', [
      city('Shahrekord', 'شهرکرد', 32.3256, 50.8644),
      city('Borujen', 'بروجن', 31.9683, 51.2894),
      city('Lordegan', 'لردگان', 31.5103, 50.8286),
      city('Farsan', 'فارسان', 32.2575, 50.5597),
      city('Ardal', 'اردل', 31.9992, 50.6681),
    ]),
    province('Kohgiluyeh and Boyer-Ahmad', 'کهگیلویه و بویراحمد', [
      city('Yasuj', 'یاسوج', 30.6689, 51.5875),
      city('Dogonbadan', 'دوگنبدان', 30.3586, 50.7969),
      city('Dehdasht', 'دهدشت', 30.7919, 50.565),
      city('Sisakht', 'سی‌سخت', 30.8639, 51.4558),
    ]),
    province('Ilam', 'ایلام', [
      city('Ilam', 'ایلام', 33.6374, 46.4228),
      city('Dehloran', 'دهلران', 32.6942, 47.2675),
      city('Mehran', 'مهران', 33.1222, 46.1647),
      city('Abdanan', 'آبدانان', 32.9925, 47.4192),
      city('Ivan', 'ایوان', 33.8283, 46.3097),
    ]),
    province('Ardabil', 'اردبیل', [
      city('Ardabil', 'اردبیل', 38.2498, 48.2933),
      city('Parsabad', 'پارس‌آباد', 39.6481, 47.9181),
      city('Meshgin Shahr', 'مشگین‌شهر', 38.3942, 47.6819),
      city('Khalkhal', 'خلخال', 37.6189, 48.5258),
      city('Germi', 'گرمی', 39.0225, 48.0797),
      city('Bileh Savar', 'بیله‌سوار', 39.3792, 48.3556),
    ]),
    province('North Khorasan', 'خراسان شمالی', [
      city('Bojnord', 'بجنورد', 37.4728, 57.3291),
      city('Shirvan', 'شیروان', 37.3975, 57.9294),
      city('Esfarayen', 'اسفراین', 37.0764, 57.5108),
      city('Jajarm', 'جاجرم', 36.9519, 56.3772),
      city('Ashkhaneh', 'آشخانه', 37.5617, 56.9231),
    ]),
    province('South Khorasan', 'خراسان جنوبی', [
      city('Birjand', 'بیرجند', 32.8663, 59.2211),
      city('Qaen', 'قائن', 33.7225, 59.1839),
      city('Ferdows', 'فردوس', 34.0192, 58.1722),
      city('Tabas', 'طبس', 33.5989, 56.9267),
      city('Nehbandan', 'نهبندان', 31.5417, 60.0358),
      city('Sarbisheh', 'سربیشه', 32.575, 59.7983),
    ]),
  ]),
  country('US', 'United States', 'ایالات متحده', [
    province('California', 'کالیفرنیا', [
      city('Los Angeles', 'لس‌آنجلس', 34.0522, -118.2437),
      city('San Francisco', 'سان‌فرانسیسکو', 37.7749, -122.4194),
      city('San Diego', 'سن‌دیگو', 32.7157, -117.1611),
      city('San Jose', 'سن‌خوزه', 37.3382, -121.8863),
      city('Sacramento', 'ساکرامنتو', 38.5816, -121.4944),
    ]),
    province('New York', 'نیویورک', [
      city('New York', 'نیویورک', 40.7128, -74.006),
      city('Buffalo', 'بوفالو', 42.8864, -78.8784),
      city('Rochester', 'راچستر', 43.1566, -77.6088),
      city('Albany', 'آلبانی', 42.6526, -73.7562),
    ]),
    province('Texas', 'تگزاس', [
      city('Houston', 'هیوستون', 29.7604, -95.3698),
      city('Dallas', 'دالاس', 32.7767, -96.797),
      city('Austin', 'آستین', 30.2672, -97.7431),
      city('San Antonio', 'سن‌آنتونیو', 29.4241, -98.4936),
    ]),
    province('Florida', 'فلوریدا', [
      city('Miami', 'میامی', 25.7617, -80.1918),
      city('Orlando', 'اورلاندو', 28.5383, -81.3792),
      city('Tampa', 'تمپا', 27.9506, -82.4572),
    ]),
    province('Illinois', 'ایلینوی', [
      city('Chicago', 'شیکاگو', 41.8781, -87.6298),
      city('Springfield', 'اسپرینگفیلد', 39.7817, -89.6501),
    ]),
    province('Washington', 'واشینگتن', [
      city('Seattle', 'سیاتل', 47.6062, -122.3321),
      city('Spokane', 'اسپوکن', 47.6588, -117.426),
    ]),
    province('Massachusetts', 'ماساچوست', [
      city('Boston', 'بوستون', 42.3601, -71.0589),
    ]),
    province('Georgia', 'جورجیا', [
      city('Atlanta', 'آتلانتا', 33.749, -84.388),
    ]),
    province('Arizona', 'آریزونا', [
      city('Phoenix', 'فینیکس', 33.4484, -112.074),
      city('Tucson', 'توسان', 32.2217, -110.9265),
    ]),
    province('Colorado', 'کلرادو', [
      city('Denver', 'دنور', 39.7392, -104.9903),
    ]),
    province('Nevada', 'نوادا', [
      city('Las Vegas', 'لاس‌وگاس', 36.1699, -115.1398),
      city('Reno', 'رینو', 39.5296, -119.8138),
    ]),
    province('Oregon', 'اورگن', [
      city('Portland', 'پورتلند', 45.5152, -122.6784),
    ]),
    province('Michigan', 'میشیگان', [
      city('Detroit', 'دیترویت', 42.3314, -83.0458),
    ]),
    province('Pennsylvania', 'پنسیلوانیا', [
      city('Philadelphia', 'فیلادلفیا', 39.9526, -75.1652),
      city('Pittsburgh', 'پیتسبورگ', 40.4406, -79.9959),
    ]),
  ]),
  country('GB', 'United Kingdom', 'بریتانیا', [
    province('England', 'انگلستان', [
      city('London', 'لندن', 51.5074, -0.1278),
      city('Manchester', 'منچستر', 53.4808, -2.2426),
      city('Birmingham', 'بیرمنگام', 52.4862, -1.8904),
      city('Leeds', 'لیدز', 53.8008, -1.5491),
      city('Liverpool', 'لیورپول', 53.4084, -2.9915),
      city('Bristol', 'بریستول', 51.4545, -2.5879),
      city('Newcastle', 'نیوکاسل', 54.9781, -1.6178),
      city('Sheffield', 'شفیلد', 53.3811, -1.4701),
      city('Oxford', 'آکسفورد', 51.752, -1.2577),
      city('Cambridge', 'کمبریج', 52.2053, 0.1218),
      city('Brighton', 'برایتون', 50.8225, -0.1372),
      city('York', 'یورک', 53.9599, -1.0815),
    ]),
    province('Scotland', 'اسکاتلند', [
      city('Edinburgh', 'ادینبرو', 55.9533, -3.1883),
      city('Glasgow', 'گلاسگو', 55.8642, -4.2518),
      city('Aberdeen', 'ابردین', 57.1497, -2.0943),
    ]),
    province('Wales', 'ولز', [
      city('Cardiff', 'کاردیف', 51.4816, -3.1791),
      city('Swansea', 'سوانزی', 51.6214, -3.9436),
    ]),
    province('Northern Ireland', 'ایرلند شمالی', [
      city('Belfast', 'بلفاست', 54.5973, -5.9301),
    ]),
  ]),
  country('FR', 'France', 'فرانسه', [
    province('Île-de-France', 'ایل-دو-فرانس', [
      city('Paris', 'پاریس', 48.8566, 2.3522),
      city('Versailles', 'ورسای', 48.8014, 2.1301),
    ]),
    province("Provence-Alpes-Côte d'Azur", 'پرووانس-آلپ-کوت دازور', [
      city('Marseille', 'مارسی', 43.2965, 5.3698),
      city('Nice', 'نیس', 43.695, 7.2711),
      city('Cannes', 'کن', 43.5528, 7.0174),
      city('Toulon', 'تولون', 43.1242, 5.928),
    ]),
    province('Auvergne-Rhône-Alpes', 'اورن-رون-آلپ', [
      city('Lyon', 'لیون', 45.764, 4.8357),
      city('Grenoble', 'گرونوبل', 45.1885, 5.7245),
    ]),
    province('Nouvelle-Aquitaine', 'نوول-آکیتن', [
      city('Bordeaux', 'بوردو', 44.8378, -0.5792),
      city('Toulouse', 'تولوز', 43.6047, 1.4442),
    ]),
    province('Hauts-de-France', 'او-دو-فرانس', [
      city('Lille', 'لیل', 50.6292, 3.0573),
    ]),
    province('Grand Est', 'گرانت است', [
      city('Strasbourg', 'استراسبورگ', 48.5734, 7.7521),
      city('Metz', 'متس', 49.1193, 6.1757),
    ]),
    province('Brittany', 'برتانی', [
      city('Rennes', 'رن', 48.1173, -1.6778),
      city('Nantes', 'نانت', 47.2184, -1.5536),
    ]),
    province('Normandy', 'نورماندی', [
      city('Rouen', 'روان', 49.4432, 1.0993),
      city('Le Havre', 'لو آور', 49.4944, 0.1079),
    ]),
  ]),
  country('DE', 'Germany', 'آلمان', [
    province('Berlin', 'برلین', [
      city('Berlin', 'برلین', 52.52, 13.405),
    ]),
    province('Bavaria', 'بایرن', [
      city('Munich', 'مونیخ', 48.1374, 11.5755),
      city('Nuremberg', 'نورنبرگ', 49.4521, 11.0767),
      city('Augsburg', 'آگسبورگ', 48.3705, 10.8978),
    ]),
    province('North Rhine-Westphalia', 'نوردراین-وستفالن', [
      city('Cologne', 'کلن', 50.9375, 6.9603),
      city('Düsseldorf', 'دوسلدورف', 51.2277, 6.7735),
      city('Dortmund', 'دورتموند', 51.5136, 7.4653),
      city('Essen', 'اسن', 51.4556, 7.0116),
    ]),
    province('Hesse', 'هسن', [
      city('Frankfurt', 'فرانکفورت', 50.1109, 8.6821),
      city('Wiesbaden', 'ویسبادن', 50.0782, 8.2398),
    ]),
    province('Baden-Württemberg', 'بادن-وورتمبرگ', [
      city('Stuttgart', 'اشتوتگارت', 48.7758, 9.1829),
      city('Karlsruhe', 'کارلسروهه', 49.0069, 8.4037),
      city('Heidelberg', 'هایدلبرگ', 49.3988, 8.6724),
      city('Freiburg', 'فرایبورگ', 47.999, 7.8421),
    ]),
    province('Hamburg', 'هامبورگ', [
      city('Hamburg', 'هامبورگ', 53.5511, 9.9937),
    ]),
    province('Lower Saxony', 'زاکسن سفلی', [
      city('Hanover', 'هانوفر', 52.3759, 9.732),
      city('Bremen', 'برمن', 53.0793, 8.8017),
    ]),
    province('Saxony', 'زاکسن', [
      city('Dresden', 'درسدن', 51.0504, 13.7373),
      city('Leipzig', 'لایپزیگ', 51.3397, 12.3731),
    ]),
  ]),
  country('TR', 'Turkey', 'ترکیه', [
    province('Istanbul', 'استانبول', [
      city('Istanbul', 'استانبول', 41.0082, 28.9784),
    ]),
    province('Ankara', 'آنکارا', [
      city('Ankara', 'آنکارا', 39.9334, 32.8597),
    ]),
    province('İzmir', 'ازمیر', [
      city('İzmir', 'ازمیر', 38.4237, 27.1428),
    ]),
    province('Antalya', 'آنتالیا', [
      city('Antalya', 'آنتالیا', 36.8969, 30.7133),
    ]),
    province('Bursa', 'بورسا', [
      city('Bursa', 'بورسا', 40.195, 29.0601),
    ]),
    province('Adana', 'آدانا', [
      city('Adana', 'آدانا', 37, 35.3213),
    ]),
    province('Konya', 'قونیه', [
      city('Konya', 'قونیه', 37.8746, 32.4932),
    ]),
    province('Trabzon', 'ترابزون', [
      city('Trabzon', 'ترابزون', 41.0015, 39.7178),
    ]),
  ]),
  country('AE', 'United Arab Emirates', 'امارات متحده عربی', [
    province('Dubai', 'دبی', [
      city('Dubai', 'دبی', 25.2048, 55.2708),
    ]),
    province('Abu Dhabi', 'ابوظبی', [
      city('Abu Dhabi', 'ابوظبی', 24.4539, 54.3773),
    ]),
    province('Sharjah', 'شارجه', [
      city('Sharjah', 'شارجه', 25.3463, 55.4209),
    ]),
    province('Ajman', 'عجمان', [
      city('Ajman', 'عجمان', 25.4052, 55.4419),
    ]),
    province('Ras Al Khaimah', 'رأس‌الخیمه', [
      city('Ras Al Khaimah', 'رأس‌الخیمه', 25.7895, 55.9432),
    ]),
    province('Fujairah', 'فجیره', [
      city('Fujairah', 'فجیره', 25.1288, 56.3265),
    ]),
  ]),
  country('CA', 'Canada', 'کانادا', [
    province('Ontario', 'انتاریو', [
      city('Toronto', 'تورنتو', 43.6532, -79.3832),
      city('Ottawa', 'اتاوا', 45.4215, -75.6972),
      city('Hamilton', 'همیلتون', 43.2557, -79.8711),
    ]),
    province('Quebec', 'کبک', [
      city('Montreal', 'مونترال', 45.5019, -73.5674),
      city('Quebec City', 'کبک', 46.8139, -71.208),
    ]),
    province('British Columbia', 'بریتیش کلمبیا', [
      city('Vancouver', 'ونکوور', 49.2827, -123.1207),
      city('Victoria', 'ویکتوریا', 48.4284, -123.3656),
    ]),
    province('Alberta', 'آلبرتا', [
      city('Calgary', 'کلگری', 51.0447, -114.0719),
      city('Edmonton', 'ادمونتون', 53.5461, -113.4938),
    ]),
    province('Manitoba', 'مانیتوبا', [
      city('Winnipeg', 'وینیپگ', 49.8951, -97.1384),
    ]),
    province('Nova Scotia', 'نوا اسکوشیا', [
      city('Halifax', 'هالیفاکس', 44.6488, -63.5752),
    ]),
  ]),
  country('CN', 'China', 'چین', [
    province('Beijing', 'پکن', [
      city('Beijing', 'پکن', 39.9042, 116.4074),
    ]),
    province('Shanghai', 'شانگهای', [
      city('Shanghai', 'شانگهای', 31.2304, 121.4737),
    ]),
    province('Guangdong', 'گوانگدونگ', [
      city('Guangzhou', 'گوانگژو', 23.1291, 113.2644),
      city('Shenzhen', 'شنژن', 22.5431, 114.0579),
    ]),
    province('Sichuan', 'سیچوان', [
      city('Chengdu', 'چنگدو', 30.5728, 104.0668),
    ]),
    province('Zhejiang', 'ججیانگ', [
      city('Hangzhou', 'هانگژو', 30.2741, 120.1551),
    ]),
    province('Hong Kong', 'هنگ‌کنگ', [
      city('Hong Kong', 'هنگ‌کنگ', 22.3193, 114.1694),
    ]),
  ]),
  country('JP', 'Japan', 'ژاپن', [
    province('Tokyo', 'توکیو', [
      city('Tokyo', 'توکیو', 35.6762, 139.6503),
      city('Yokohama', 'یوکوهاما', 35.4437, 139.638),
    ]),
    province('Osaka', 'اوساکا', [
      city('Osaka', 'اوساکا', 34.6937, 135.5023),
      city('Kyoto', 'کیوتو', 35.0116, 135.7681),
      city('Kobe', 'کوبه', 34.6901, 135.1955),
    ]),
    province('Hokkaido', 'هوکایدو', [
      city('Sapporo', 'ساپورو', 43.0618, 141.3545),
    ]),
    province('Fukuoka', 'فوکوئوکا', [
      city('Fukuoka', 'فوکوئوکا', 33.5902, 130.4017),
    ]),
    province('Aichi', 'آیچی', [
      city('Nagoya', 'ناگویا', 35.1815, 136.9066),
    ]),
  ]),
  country('RU', 'Russia', 'روسیه', [
    province('Moscow', 'مسکو', [
      city('Moscow', 'مسکو', 55.7558, 37.6173),
    ]),
    province('Saint Petersburg', 'سن‌پترزبورگ', [
      city('Saint Petersburg', 'سن‌پترزبورگ', 59.9343, 30.3351),
    ]),
    province('Novosibirsk Oblast', 'نووسیبیرسک', [
      city('Novosibirsk', 'نووسیبیرسک', 55.0084, 82.9357),
    ]),
    province('Sverdlovsk Oblast', 'سوردلوفسک', [
      city('Yekaterinburg', 'یکاترینبورگ', 56.8389, 60.6057),
    ]),
    province('Tatarstan', 'تاتارستان', [
      city('Kazan', 'کازان', 55.8304, 49.0661),
    ]),
  ]),
  country('IT', 'Italy', 'ایتالیا', [
    province('Lazio', 'لاتزیو', [
      city('Rome', 'رم', 41.9028, 12.4964),
    ]),
    province('Lombardy', 'لمباردی', [
      city('Milan', 'میلان', 45.4642, 9.19),
    ]),
    province('Campania', 'کامپانیا', [
      city('Naples', 'ناپل', 40.8518, 14.2681),
    ]),
    province('Veneto', 'ونتو', [
      city('Venice', 'ونیز', 45.4408, 12.3155),
      city('Verona', 'ورونا', 45.4408, 10.9916),
    ]),
    province('Tuscany', 'توسکانی', [
      city('Florence', 'فلورانس', 43.7696, 11.2558),
    ]),
    province('Sicily', 'سیسیل', [
      city('Palermo', 'پالرمو', 38.1157, 13.3615),
    ]),
  ]),
  country('ES', 'Spain', 'اسپانیا', [
    province('Madrid', 'مادرید', [
      city('Madrid', 'مادرید', 40.4168, -3.7038),
    ]),
    province('Catalonia', 'کاتالونیا', [
      city('Barcelona', 'بارسلونا', 41.3874, 2.1686),
    ]),
    province('Andalusia', 'آندلس', [
      city('Seville', 'سویا', 37.3891, -5.9845),
      city('Málaga', 'مالاگا', 36.7213, -4.4214),
      city('Granada', 'گرانادا', 37.1773, -3.5986),
    ]),
    province('Valencia', 'والنسیا', [
      city('Valencia', 'والنسیا', 39.4699, -0.3763),
    ]),
    province('Basque Country', 'باسک', [
      city('Bilbao', 'بیلبائو', 43.263, -2.935),
    ]),
  ]),
  country('NL', 'Netherlands', 'هلند', [
    province('North Holland', 'هلند شمالی', [
      city('Amsterdam', 'آمستردام', 52.3676, 4.9041),
      city('Haarlem', 'هارلم', 52.3874, 4.6462),
    ]),
    province('South Holland', 'هلند جنوبی', [
      city('Rotterdam', 'روتردام', 51.9244, 4.4777),
      city('The Hague', 'لاهه', 52.0705, 4.3007),
    ]),
    province('Utrecht', 'اوترخت', [
      city('Utrecht', 'اوترخت', 52.0907, 5.1214),
    ]),
  ]),
  country('SE', 'Sweden', 'سوئد', [
    province('Stockholm', 'استکهلم', [
      city('Stockholm', 'استکهلم', 59.3293, 18.0686),
    ]),
    province('Västra Götaland', 'واسترا یوتالاند', [
      city('Gothenburg', 'گوتنبرگ', 57.7089, 11.9746),
    ]),
    province('Skåne', 'اسکونه', [
      city('Malmö', 'مالمو', 55.605, 13.0038),
    ]),
  ]),
  country('NO', 'Norway', 'نروژ', [
    province('Oslo', 'اسلو', [
      city('Oslo', 'اسلو', 59.9139, 10.7522),
    ]),
    province('Vestland', 'وستلاند', [
      city('Bergen', 'برگن', 60.3928, 5.3221),
    ]),
    province('Trøndelag', 'تروندلاگ', [
      city('Trondheim', 'تروندهایم', 63.4305, 10.3951),
    ]),
  ]),
  country('DK', 'Denmark', 'دانمارک', [
    province('Capital Region', 'منطقه پایتخت', [
      city('Copenhagen', 'کپنهاگ', 55.6761, 12.5683),
    ]),
    province('Central Jutland', 'یوتلاند مرکزی', [
      city('Aarhus', 'آرهوس', 56.1629, 10.2039),
    ]),
  ]),
  country('FI', 'Finland', 'فنلاند', [
    province('Uusimaa', 'اوسیما', [
      city('Helsinki', 'هلسینکی', 60.1699, 24.9384),
    ]),
    province('Pirkanmaa', 'پیرکانما', [
      city('Tampere', 'تامپره', 61.4978, 23.761),
    ]),
  ]),
  country('AT', 'Austria', 'اتریش', [
    province('Vienna', 'وین', [
      city('Vienna', 'وین', 48.2082, 16.3738),
    ]),
    province('Salzburg', 'زالتسبورگ', [
      city('Salzburg', 'زالتسبورگ', 47.8095, 13.055),
    ]),
    province('Tyrol', 'تیرول', [
      city('Innsbruck', 'اینسبروک', 47.2692, 11.4041),
    ]),
  ]),
  country('CH', 'Switzerland', 'سوئیس', [
    province('Zurich', 'زوریخ', [
      city('Zurich', 'زوریخ', 47.3769, 8.5417),
    ]),
    province('Geneva', 'ژنو', [
      city('Geneva', 'ژنو', 46.2044, 6.1432),
    ]),
    province('Bern', 'برن', [
      city('Bern', 'برن', 46.948, 7.4474),
    ]),
    province('Basel', 'بازل', [
      city('Basel', 'بازل', 47.5596, 7.5886),
    ]),
  ]),
  country('BE', 'Belgium', 'بلژیک', [
    province('Brussels', 'بروکسل', [
      city('Brussels', 'بروکسل', 50.8503, 4.3517),
    ]),
    province('Antwerp', 'آنتورپ', [
      city('Antwerp', 'آنتورپ', 51.2194, 4.4025),
    ]),
    province('Flanders', 'فلاندر', [
      city('Ghent', 'گنت', 51.0543, 3.7174),
      city('Bruges', 'بروژ', 51.2093, 3.2247),
    ]),
  ]),
  country('IE', 'Ireland', 'ایرلند', [
    province('Leinster', 'لینستر', [
      city('Dublin', 'دوبلین', 53.3498, -6.2603),
    ]),
    province('Munster', 'مانستر', [
      city('Cork', 'کورک', 51.8985, -8.4756),
    ]),
  ]),
  country('PL', 'Poland', 'لهستان', [
    province('Masovia', 'مازوویا', [
      city('Warsaw', 'ورشو', 52.2297, 21.0122),
    ]),
    province('Lesser Poland', 'لهستان کوچک', [
      city('Kraków', 'کراکوف', 50.0647, 19.945),
    ]),
    province('Silesia', 'سیلزی', [
      city('Wrocław', 'وروتسواف', 51.1079, 17.0385),
    ]),
  ]),
  country('GR', 'Greece', 'یونان', [
    province('Attica', 'آتیکا', [
      city('Athens', 'آتن', 37.9838, 23.7275),
    ]),
    province('Central Macedonia', 'مقدونیه مرکزی', [
      city('Thessaloniki', 'تسالونیکی', 40.6401, 22.9444),
    ]),
    province('Crete', 'کرت', [
      city('Heraklion', 'هراکلیون', 35.3387, 25.1442),
    ]),
  ]),
  country('EG', 'Egypt', 'مصر', [
    province('Cairo', 'قاهره', [
      city('Cairo', 'قاهره', 30.0444, 31.2357),
      city('Giza', 'جیزه', 30.0131, 31.2089),
    ]),
    province('Alexandria', 'اسکندریه', [
      city('Alexandria', 'اسکندریه', 31.2001, 29.9187),
    ]),
    province('South Sinai', 'سینای جنوبی', [
      city('Sharm El Sheikh', 'شرم‌الشیخ', 27.9158, 34.3299),
    ]),
  ]),
  country('IQ', 'Iraq', 'عراق', [
    province('Baghdad', 'بغداد', [
      city('Baghdad', 'بغداد', 33.3152, 44.3661),
    ]),
    province('Basra', 'بصره', [
      city('Basra', 'بصره', 30.5081, 47.7835),
    ]),
    province('Erbil', 'اربیل', [
      city('Erbil', 'اربیل', 36.1911, 44.0094),
    ]),
    province('Nineveh', 'نینوا', [
      city('Mosul', 'موصل', 36.335, 43.137),
    ]),
  ]),
  country('SY', 'Syria', 'سوریه', [
    province('Damascus', 'دمشق', [
      city('Damascus', 'دمشق', 33.5138, 36.2765),
    ]),
    province('Aleppo', 'حلب', [
      city('Aleppo', 'حلب', 36.2021, 37.1343),
    ]),
    province('Homs', 'حمص', [
      city('Homs', 'حمص', 34.7268, 36.7236),
    ]),
  ]),
  country('LB', 'Lebanon', 'لبنان', [
    province('Beirut', 'بیروت', [
      city('Beirut', 'بیروت', 33.8938, 35.5018),
    ]),
    province('Mount Lebanon', 'جبل لبنان', [
      city('Jounieh', 'جونیه', 33.9806, 35.6178),
    ]),
  ]),
  country('JO', 'Jordan', 'اردن', [
    province('Amman', 'امان', [
      city('Amman', 'امان', 31.9454, 35.9284),
    ]),
    province('Aqaba', 'عقبه', [
      city('Aqaba', 'عقبه', 29.5321, 35.0063),
    ]),
  ]),
  country('QA', 'Qatar', 'قطر', [
    province('Doha', 'دوحه', [
      city('Doha', 'دوحه', 25.2854, 51.531),
    ]),
    province('Al Rayyan', 'الریان', [
      city('Al Rayyan', 'الریان', 25.2919, 51.4249),
    ]),
  ]),
  country('SA', 'Saudi Arabia', 'عربستان سعودی', [
    province('Riyadh', 'ریاض', [
      city('Riyadh', 'ریاض', 24.7136, 46.6753),
    ]),
    province('Mecca', 'مکه', [
      city('Mecca', 'مکه', 21.3891, 39.8579),
      city('Jeddah', 'جده', 21.4858, 39.1925),
      city('Taif', 'طائف', 21.2703, 40.4158),
    ]),
    province('Medina', 'مدینه', [
      city('Medina', 'مدینه', 24.5247, 39.5692),
    ]),
    province('Eastern Province', 'استان شرقی', [
      city('Dammam', 'دمام', 26.4207, 50.0888),
      city('Khobar', 'خبر', 26.2794, 50.2083),
    ]),
  ]),
  country('AM', 'Armenia', 'ارمنستان', [
    province('Yerevan', 'ایروان', [
      city('Yerevan', 'ایروان', 40.1792, 44.4991),
    ]),
    province('Shirak', 'شیراک', [
      city('Gyumri', 'گیومری', 40.7894, 43.8478),
    ]),
  ]),
  country('AZ', 'Azerbaijan', 'آذربایجان', [
    province('Baku', 'باکو', [
      city('Baku', 'باکو', 40.4093, 49.8671),
    ]),
    province('Ganja', 'گنجه', [
      city('Ganja', 'گنجه', 40.6828, 46.3606),
    ]),
  ]),
  country('GE', 'Georgia', 'گرجستان', [
    province('Tbilisi', 'تفلیس', [
      city('Tbilisi', 'تفلیس', 41.7151, 44.8271),
    ]),
    province('Adjara', 'آجاریا', [
      city('Batumi', 'باتومی', 41.6367, 41.6367),
    ]),
  ]),
  country('AF', 'Afghanistan', 'افغانستان', [
    province('Kabul', 'کابل', [
      city('Kabul', 'کابل', 34.5553, 69.2075),
    ]),
    province('Herat', 'هرات', [
      city('Herat', 'هرات', 34.3529, 62.204),
    ]),
    province('Kandahar', 'قندهار', [
      city('Kandahar', 'قندهار', 31.6289, 65.7372),
    ]),
    province('Balkh', 'بلخ', [
      city('Mazar-i-Sharif', 'مزار شریف', 36.709, 67.1109),
    ]),
  ]),
  country('PK', 'Pakistan', 'پاکستان', [
    province('Punjab', 'پنجاب', [
      city('Lahore', 'لاهور', 31.5204, 74.3587),
      city('Faisalabad', 'فیصل‌آباد', 31.4504, 73.135),
      city('Rawalpindi', 'راولپندی', 33.6007, 73.0679),
    ]),
    province('Sindh', 'سند', [
      city('Karachi', 'کراچی', 24.8607, 67.0011),
      city('Hyderabad', 'حیدرآباد', 25.396, 68.3578),
    ]),
    province('Khyber Pakhtunkhwa', 'خیبر پختونخوا', [
      city('Peshawar', 'پیشاور', 34.0151, 71.5249),
    ]),
    province('Islamabad', 'اسلام‌آباد', [
      city('Islamabad', 'اسلام‌آباد', 33.6844, 73.0479),
    ]),
  ]),
  country('IN', 'India', 'هند', [
    province('Delhi', 'دهلی', [
      city('New Delhi', 'دهلی نو', 28.6139, 77.209),
      city('Delhi', 'دهلی', 28.7041, 77.1025),
    ]),
    province('Maharashtra', 'مهاراشترا', [
      city('Mumbai', 'بمبئی', 19.076, 72.8777),
      city('Pune', 'پونه', 18.5204, 73.8567),
    ]),
    province('Karnataka', 'کارناتاکا', [
      city('Bangalore', 'بنگلور', 12.9716, 77.5946),
    ]),
    province('West Bengal', 'بنگال غربی', [
      city('Kolkata', 'کلکته', 22.5726, 88.3639),
    ]),
    province('Tamil Nadu', 'تامیل نادو', [
      city('Chennai', 'چنای', 13.0827, 80.2707),
    ]),
  ]),
  country('TH', 'Thailand', 'تایلند', [
    province('Bangkok', 'بانکوک', [
      city('Bangkok', 'بانکوک', 13.7563, 100.5018),
    ]),
    province('Chiang Mai', 'چیانگ مای', [
      city('Chiang Mai', 'چیانگ مای', 18.7883, 98.9853),
    ]),
    province('Phuket', 'پوکت', [
      city('Phuket', 'پوکت', 7.8804, 98.3923),
    ]),
  ]),
  country('SG', 'Singapore', 'سنگاپور', [
    province('Singapore', 'سنگاپور', [
      city('Singapore', 'سنگاپور', 1.3521, 103.8198),
    ]),
  ]),
  country('KR', 'South Korea', 'کره جنوبی', [
    province('Seoul', 'سئول', [
      city('Seoul', 'سئول', 37.5665, 126.978),
    ]),
    province('Busan', 'بوسان', [
      city('Busan', 'بوسان', 35.1796, 129.0756),
    ]),
    province('Incheon', 'اینچئون', [
      city('Incheon', 'اینچئون', 37.4563, 126.7052),
    ]),
  ]),
  country('AU', 'Australia', 'استرالیا', [
    province('New South Wales', 'نیو ساوت ولز', [
      city('Sydney', 'سیدنی', -33.8688, 151.2093),
    ]),
    province('Victoria', 'ویکتوریا', [
      city('Melbourne', 'ملبورن', -37.8136, 144.9631),
    ]),
    province('Queensland', 'کوئینزلند', [
      city('Brisbane', 'بریزبن', -27.4698, 153.0251),
    ]),
    province('Western Australia', 'استرالیای غربی', [
      city('Perth', 'پرت', -31.9505, 115.8605),
    ]),
  ]),
  country('NZ', 'New Zealand', 'نیوزیلند', [
    province('Auckland', 'اوکلند', [
      city('Auckland', 'اوکلند', -36.8485, 174.7633),
    ]),
    province('Wellington', 'ولینگتون', [
      city('Wellington', 'ولینگتون', -41.2865, 174.7762),
    ]),
    province('Canterbury', 'کنتربری', [
      city('Christchurch', 'کرایست‌چرچ', -43.5321, 172.6362),
    ]),
  ]),
  country('BR', 'Brazil', 'برزیل', [
    province('São Paulo', 'سائوپائولو', [
      city('São Paulo', 'سائوپائولو', -23.5558, -46.6396),
    ]),
    province('Rio de Janeiro', 'ریو دو ژانیرو', [
      city('Rio de Janeiro', 'ریو دو ژانیرو', -22.9068, -43.1729),
    ]),
    province('Bahia', 'باهیا', [
      city('Salvador', 'سالوادور', -12.9714, -38.5014),
    ]),
  ]),
  country('AR', 'Argentina', 'آرژانتین', [
    province('Buenos Aires', 'بوئنوس‌آیرس', [
      city('Buenos Aires', 'بوئنوس‌آیرس', -34.6037, -58.3816),
    ]),
    province('Córdoba', 'کوردوبا', [
      city('Córdoba', 'کوردوبا', -31.4201, -64.1888),
    ]),
    province('Mendoza', 'مندوسا', [
      city('Mendoza', 'مندوسا', -32.8895, -68.8458),
    ]),
  ]),
  country('MX', 'Mexico', 'مکزیک', [
    province('Mexico City', 'مکزیکوسیتی', [
      city('Mexico City', 'مکزیکوسیتی', 19.4326, -99.1332),
    ]),
    province('Jalisco', 'خالیسکو', [
      city('Guadalajara', 'گوادالاخارا', 20.6597, -103.3496),
    ]),
    province('Nuevo León', 'نوئوو لئون', [
      city('Monterrey', 'مونتری', 25.6866, -100.3161),
    ]),
  ]),
  country('UA', 'Ukraine', 'اوکراین', [
    province('Kyiv', 'کی‌یف', [
      city('Kyiv', 'کی‌یف', 50.4501, 30.5234),
    ]),
    province('Lviv', 'لویو', [
      city('Lviv', 'لویو', 49.8397, 24.0297),
    ]),
    province('Odesa', 'اودسا', [
      city('Odesa', 'اودسا', 46.4825, 30.7233),
    ]),
  ]),
  country('PT', 'Portugal', 'پرتغال', [
    province('Lisbon', 'لیسبون', [
      city('Lisbon', 'لیسبون', 38.7223, -9.1393),
    ]),
    province('Porto', 'پورتو', [
      city('Porto', 'پورتو', 41.1579, -8.6291),
    ]),
  ]),
  country('CZ', 'Czech Republic', 'چک', [
    province('Prague', 'پراگ', [
      city('Prague', 'پراگ', 50.0755, 14.4378),
    ]),
    province('South Moravia', 'موراویای جنوبی', [
      city('Brno', 'برنو', 49.1951, 16.6068),
    ]),
  ]),
  country('HU', 'Hungary', 'مجارستان', [
    province('Budapest', 'بوداپست', [
      city('Budapest', 'بوداپست', 47.4979, 19.0402),
    ]),
  ]),
]

// ---------------------------------------------------------------------------
// Lookups. Names match in either language: the Latin name (case- and
// diacritic-insensitive) or the Persian name (Arabic ي/ك normalized).
// Reverse-geocode results and stored Latin names both resolve here.
// ---------------------------------------------------------------------------

export function normalizeLatinName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036F]/g, '')
    .replace(/\s+/g, ' ')
}

export function normalizePersianName(name: string): string {
  return name.trim().replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/\s+/g, ' ')
}

/**
 * Strip the generic prefixes Nominatim prepends to Iranian state /
 * county names («استان تهران» → «تهران», «شهرستان تهران» → «تهران»)
 * so a reverse-geocoded name still matches the dataset entry.
 */
export function stripPersianAdminPrefix(name: string): string {
  return normalizePersianName(name)
    .replace(/^(استان|شهرستان|بخش)\s+/, '')
    .replace(/^شهر\s+/, '')
}

function matchesName(entryName: string, entryNameFa: string, query: string): boolean {
  const q = query.trim()
  if (!q) return false
  if (normalizeLatinName(entryName) === normalizeLatinName(q)) return true
  const qFa = normalizePersianName(q)
  if (normalizePersianName(entryNameFa) === qFa) return true
  // Reverse-geocode state names carry a prefix («استان تهران»).
  if (normalizePersianName(entryNameFa) === stripPersianAdminPrefix(q)) return true
  return false
}

/** Country whose Latin or Persian name matches (or whose ISO code matches). */
export function findCountryByName(name: string): LocationCountry | null {
  const q = name.trim()
  if (!q) return null
  for (const c of LOCATION_COUNTRIES) {
    if (c.code.toLowerCase() === q.toLowerCase()) return c
    if (matchesName(c.name, c.nameFa, q)) return c
  }
  return null
}

/** Province of a country whose Latin or Persian name matches. */
export function findProvinceByName(
  countryEntry: LocationCountry, name: string,
): LocationProvince | null {
  const q = name.trim()
  if (!q) return null
  return countryEntry.provinces.find((p) => matchesName(p.name, p.nameFa, q)) ?? null
}

/** City of a province whose Latin or Persian name matches. */
export function findCityByName(
  provinceEntry: LocationProvince, name: string,
): LocationCity | null {
  const q = name.trim()
  if (!q) return null
  return provinceEntry.cities.find((c) => matchesName(c.name, c.nameFa, q)) ?? null
}

/**
 * Resolve a stored (or reverse-geocoded) country + city pair to dataset
 * entries. The country narrows the search, so a city name that exists
 * in several countries resolves to the right one.
 */
export function findCityInCountry(
  countryName: string, cityName: string,
): { country: LocationCountry; province: LocationProvince; city: LocationCity } | null {
  const countryEntry = findCountryByName(countryName)
  if (!countryEntry) return null
  for (const p of countryEntry.provinces) {
    const c = findCityByName(p, cityName)
    if (c) return { country: countryEntry, province: p, city: c }
  }
  return null
}

/** Dataset lookup for display localization: city entry by stored name. */
export function findCityEntryByName(
  countryName: string, cityName: string,
): LocationCity | null {
  return findCityInCountry(countryName, cityName)?.city ?? null
}

/**
 * City entry by name alone (no country context — used by display
 * localization of legacy stored names). First match wins; names that
 * repeat across provinces (e.g. Nurabad in Fars and Lorestan) share
 * the same fa spelling, so the display is identical either way.
 */
export function findCityAnywhere(cityName: string): LocationCity | null {
  const q = cityName.trim()
  if (!q) return null
  for (const c of LOCATION_COUNTRIES) {
    for (const p of c.provinces) {
      const hit = findCityByName(p, q)
      if (hit) return hit
    }
  }
  return null
}

/** Stored WeatherLocation for a dataset pick (Latin names + coordinates). */
export function locationFromEntry(
  countryEntry: LocationCountry, cityEntry: LocationCity,
): WeatherLocation {
  return {
    city: cityEntry.name,
    country: countryEntry.name,
    latitude: cityEntry.latitude,
    longitude: cityEntry.longitude,
  }
}

/** Display name of an entry in the UI language (fa → Persian, anything else → Latin). */
export function displayName(
  entry: { name: string; nameFa: string }, lang: Lang,
): string {
  return lang === 'fa' ? entry.nameFa : entry.name
}
