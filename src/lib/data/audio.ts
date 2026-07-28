import { device } from "./helpers";
import type { Product } from "../types";

const OVER_EAR = "سماعة رأس";
const EARBUDS = "سماعة أذن لاسلكية";
const SPEAKER = "مكبر صوت";
const SOUNDBAR = "مكبر صوت للتلفزيون";

export const AUDIO: Product[] = [
  // ------------------------------------------------------------------ Apple
  device("airpods-pro-2-usbc", "Apple AirPods Pro 2 (USB-C)", "ابل ايربودز برو 2 يو اس بي سي", "Apple", "headphones", EARBUDS, 999, { battery: "حتى 6 ساعات + 30 مع العلبة", connectivity: "Bluetooth 5.3, USB-C", extra: "عزل ضوضاء نشط، صوت مكاني" }, ["ايربودز", "airpods", "سماعة"], "MTJV3", "airpods"),
  device("airpods-4-anc", "Apple AirPods 4 with ANC", "ابل ايربودز 4 مع عزل الضوضاء", "Apple", "headphones", EARBUDS, 749, { battery: "حتى 5 ساعات + 30 مع العلبة", connectivity: "Bluetooth 5.3, USB-C", extra: "عزل ضوضاء نشط" }, ["ايربودز", "airpods", "سماعة"], "MXP93", "airpods"),
  device("airpods-4", "Apple AirPods 4", "ابل ايربودز 4", "Apple", "headphones", EARBUDS, 549, { battery: "حتى 5 ساعات + 30 مع العلبة", connectivity: "Bluetooth 5.3, USB-C", extra: "صوت مكاني" }, ["ايربودز", "airpods", "سماعة"], "MXP63", "airpods"),
  device("airpods-max-usbc", "Apple AirPods Max (USB-C)", "ابل ايربودز ماكس يو اس بي سي", "Apple", "headphones", OVER_EAR, 2299, { battery: "حتى 20 ساعة", connectivity: "Bluetooth 5.0, USB-C", extra: "عزل ضوضاء نشط، صوت مكاني" }, ["ايربودز", "airpods", "سماعة راس"], "MWW93", "airpods"),
  device("apple-homepod-mini", "Apple HomePod mini", "ابل هوم بود ميني", "Apple", "headphones", SPEAKER, 449, { connectivity: "Wi-Fi, Bluetooth 5.0", extra: "مكبر ذكي مع Siri" }, ["هوم بود", "homepod", "سبيكر"], "MY5H2", "homepod"),
  device("apple-homepod-2", "Apple HomePod (2nd gen)", "ابل هوم بود الجيل الثاني", "Apple", "headphones", SPEAKER, 1399, { connectivity: "Wi-Fi 4, Bluetooth 5.0", extra: "صوت مكاني، Siri" }, ["هوم بود", "homepod", "سبيكر"], "MQJ73", "homepod"),

  // ------------------------------------------------------------------- Sony
  device("sony-wh-1000xm5", "Sony WH-1000XM5 Wireless Headphones", "سوني دبليو اتش 1000 اكس ام 5", "Sony", "headphones", OVER_EAR, 1499, { battery: "حتى 30 ساعة", connectivity: "Bluetooth 5.2, USB-C, 3.5mm", extra: "عزل ضوضاء رائد، LDAC" }, ["سوني", "sony", "سماعة راس"], "WH1000XM5", "headphones"),
  device("sony-wh-1000xm4", "Sony WH-1000XM4 Wireless Headphones", "سوني دبليو اتش 1000 اكس ام 4", "Sony", "headphones", OVER_EAR, 1099, { battery: "حتى 30 ساعة", connectivity: "Bluetooth 5.0, USB-C, 3.5mm", extra: "عزل ضوضاء نشط، LDAC" }, ["سوني", "sony", "سماعة راس"], "WH1000XM4", "headphones"),
  device("sony-wf-1000xm5", "Sony WF-1000XM5 Earbuds", "سوني دبليو اف 1000 اكس ام 5", "Sony", "headphones", EARBUDS, 1099, { battery: "حتى 8 ساعات + 16 مع العلبة", connectivity: "Bluetooth 5.3, USB-C", extra: "عزل ضوضاء نشط، LDAC" }, ["سوني", "sony", "سماعة"], "WF1000XM5", "earbuds"),
  device("sony-wf-c710n", "Sony WF-C710N Earbuds", "سوني دبليو اف سي 710 ان", "Sony", "headphones", EARBUDS, 449, { battery: "حتى 8.5 ساعة + 21 مع العلبة", connectivity: "Bluetooth 5.3, USB-C", extra: "عزل ضوضاء نشط" }, ["سوني", "sony", "سماعة"], "WFC710N", "earbuds"),
  device("sony-ult-wear", "Sony ULT WEAR Headphones", "سوني الت وير", "Sony", "headphones", OVER_EAR, 899, { battery: "حتى 30 ساعة", connectivity: "Bluetooth 5.2, USB-C, 3.5mm", extra: "زر ULT للبيس القوي" }, ["سوني", "sony", "سماعة راس"], "WHULT900N", "ult"),
  device("sony-srs-xg300", "Sony SRS-XG300 Portable Speaker", "سوني اس ار اس اكس جي 300 مكبر صوت", "Sony", "headphones", SPEAKER, 1099, { battery: "حتى 25 ساعة", connectivity: "Bluetooth 5.2, USB-C", extra: "مقاوم للماء IP67" }, ["سوني", "sony", "سبيكر", "مكبر"], "SRSXG300", "srs"),
  device("sony-ht-s2000", "Sony HT-S2000 3.1ch Soundbar", "سوني اتش تي اس 2000 ساوند بار", "Sony", "headphones", SOUNDBAR, 1699, { connectivity: "HDMI eARC, Bluetooth, Optical", extra: "Dolby Atmos، 3.1 قنوات" }, ["ساوند بار", "soundbar", "سوني"], "HTS2000", "soundbar"),

  // ------------------------------------------------------------------- Bose
  device("bose-quietcomfort-ultra", "Bose QuietComfort Ultra Headphones", "بوز كوايت كومفورت الترا", "Bose", "headphones", OVER_EAR, 1699, { battery: "حتى 24 ساعة", connectivity: "Bluetooth 5.3, USB-C, 3.5mm", extra: "صوت غامر، عزل ضوضاء" }, ["بوز", "bose", "سماعة راس"], "QC-Ultra", "quietcomfort"),
  device("bose-quietcomfort-45", "Bose QuietComfort 45 Headphones", "بوز كوايت كومفورت 45", "Bose", "headphones", OVER_EAR, 1199, { battery: "حتى 24 ساعة", connectivity: "Bluetooth 5.1, USB-C, 3.5mm", extra: "عزل ضوضاء نشط" }, ["بوز", "bose", "سماعة راس"], "QC45", "quietcomfort"),
  device("bose-ultra-open-earbuds", "Bose Ultra Open Earbuds", "بوز الترا اوبن ايربودز", "Bose", "headphones", EARBUDS, 1199, { battery: "حتى 7.5 ساعة + 19.5 مع العلبة", connectivity: "Bluetooth 5.3, USB-C", extra: "تصميم مفتوح على الأذن" }, ["بوز", "bose", "سماعة"], "UltraOpen", "open"),
  device("bose-soundlink-flex-2", "Bose SoundLink Flex (2nd gen)", "بوز ساوند لينك فليكس الجيل 2", "Bose", "headphones", SPEAKER, 749, { battery: "حتى 12 ساعة", connectivity: "Bluetooth 5.3, USB-C", extra: "مقاوم للماء IP67" }, ["بوز", "bose", "سبيكر"], "SLFlex2", "soundlink"),

  // ---------------------------------------------------------------- Samsung
  device("galaxy-buds3-pro", "Samsung Galaxy Buds3 Pro", "سامسونج جالكسي بودز 3 برو", "Samsung", "headphones", EARBUDS, 849, { battery: "حتى 6 ساعات + 20 مع العلبة", connectivity: "Bluetooth 5.4, USB-C", extra: "عزل ضوضاء نشط، ترجمة فورية" }, ["بودز", "buds", "سماعة"], "SM-R630", "galaxy"),
  device("galaxy-buds3", "Samsung Galaxy Buds3", "سامسونج جالكسي بودز 3", "Samsung", "headphones", EARBUDS, 599, { battery: "حتى 6 ساعات + 24 مع العلبة", connectivity: "Bluetooth 5.4, USB-C", extra: "عزل ضوضاء نشط" }, ["بودز", "buds", "سماعة"], "SM-R530", "galaxy"),
  device("galaxy-buds-fe", "Samsung Galaxy Buds FE", "سامسونج جالكسي بودز اف اي", "Samsung", "headphones", EARBUDS, 299, { battery: "حتى 6 ساعات + 21 مع العلبة", connectivity: "Bluetooth 5.2, USB-C", extra: "عزل ضوضاء نشط" }, ["بودز", "buds", "سماعة"], "SM-R400", "galaxy"),

  // -------------------------------------------------------------------- JBL
  device("jbl-tour-one-m2", "JBL Tour One M2 Headphones", "جي بي ال تور ون ام 2", "JBL", "headphones", OVER_EAR, 1099, { battery: "حتى 50 ساعة", connectivity: "Bluetooth 5.3, USB-C, 3.5mm", extra: "عزل ضوضاء تكيفي" }, ["جي بي ال", "jbl", "سماعة راس"], "TourOneM2", "tour"),
  device("jbl-tune-770nc", "JBL Tune 770NC Wireless Headphones", "جي بي ال تيون 770 ان سي", "JBL", "headphones", OVER_EAR, 449, { battery: "حتى 70 ساعة", connectivity: "Bluetooth 5.3, USB-C, 3.5mm", extra: "عزل ضوضاء تكيفي" }, ["جي بي ال", "jbl", "سماعة راس"], "T770NC", "tune"),
  device("jbl-tune-520bt", "JBL Tune 520BT Wireless Headphones", "جي بي ال تيون 520 بي تي", "JBL", "headphones", OVER_EAR, 189, { battery: "حتى 57 ساعة", connectivity: "Bluetooth 5.3, USB-C", extra: "صوت JBL Pure Bass" }, ["جي بي ال", "jbl", "سماعة راس"], "T520BT", "tune"),
  device("jbl-live-beam-3", "JBL Live Beam 3 Earbuds", "جي بي ال لايف بيم 3", "JBL", "headphones", EARBUDS, 649, { battery: "حتى 12 ساعة + 40 مع العلبة", connectivity: "Bluetooth 5.3, USB-C", extra: "شاشة لمس على العلبة" }, ["جي بي ال", "jbl", "سماعة"], "LiveBeam3", "live"),
  device("jbl-wave-beam", "JBL Wave Beam Earbuds", "جي بي ال ويف بيم", "JBL", "headphones", EARBUDS, 199, { battery: "حتى 8 ساعات + 24 مع العلبة", connectivity: "Bluetooth 5.2, USB-C", extra: "مقاوم للماء IP54" }, ["جي بي ال", "jbl", "سماعة"], "WaveBeam", "wave"),
  device("jbl-flip-6", "JBL Flip 6 Portable Speaker", "جي بي ال فليب 6 مكبر صوت", "JBL", "headphones", SPEAKER, 449, { battery: "حتى 12 ساعة", connectivity: "Bluetooth 5.1, USB-C", extra: "مقاوم للماء والغبار IP67" }, ["جي بي ال", "jbl", "سبيكر", "مكبر"], "Flip6", "speaker"),
  device("jbl-charge-5", "JBL Charge 5 Portable Speaker", "جي بي ال تشارج 5 مكبر صوت", "JBL", "headphones", SPEAKER, 699, { battery: "حتى 20 ساعة", connectivity: "Bluetooth 5.1, USB-C", extra: "يشحن هاتفك، IP67" }, ["jbl", "سبيكر", "مكبر"], "Charge5", "charge"),
  device("jbl-boombox-3", "JBL Boombox 3 Portable Speaker", "جي بي ال بوم بوكس 3", "JBL", "headphones", SPEAKER, 1899, { battery: "حتى 24 ساعة", connectivity: "Bluetooth 5.3, USB-C", extra: "صوت قوي 180 واط، IP67" }, ["jbl", "سبيكر", "مكبر"], "Boombox3", "boombox"),
  device("jbl-go-4", "JBL GO 4 Mini Speaker", "جي بي ال جو 4 مكبر صوت صغير", "JBL", "headphones", SPEAKER, 149, { battery: "حتى 7 ساعات", connectivity: "Bluetooth 5.3, USB-C", extra: "محمول، IP67" }, ["jbl", "سبيكر", "مكبر"], "GO4", "speaker"),
  device("jbl-bar-1000", "JBL Bar 1000 7.1.4ch Soundbar", "جي بي ال بار 1000 ساوند بار", "JBL", "headphones", SOUNDBAR, 3999, { connectivity: "HDMI eARC, Bluetooth, Wi-Fi", extra: "Dolby Atmos، مكبرات خلفية منفصلة" }, ["ساوند بار", "soundbar", "jbl"], "Bar1000", "bar"),

  // ------------------------------------------------------------ Sennheiser+
  device("sennheiser-momentum-4", "Sennheiser Momentum 4 Wireless", "سينهايزر مومينتوم 4", "Sennheiser", "headphones", OVER_EAR, 1399, { battery: "حتى 60 ساعة", connectivity: "Bluetooth 5.2, USB-C, 3.5mm", extra: "عزل ضوضاء تكيفي، aptX" }, ["سينهايزر", "sennheiser", "سماعة راس"], "M4AEBT", "momentum"),
  device("sennheiser-momentum-tw4", "Sennheiser Momentum True Wireless 4", "سينهايزر مومينتوم ترو وايرلس 4", "Sennheiser", "headphones", EARBUDS, 1199, { battery: "حتى 7.5 ساعة + 22.5 مع العلبة", connectivity: "Bluetooth 5.4, USB-C", extra: "aptX Lossless" }, ["سينهايزر", "sennheiser", "سماعة"], "MTW4", "momentum"),
  device("beats-studio-pro", "Beats Studio Pro Wireless", "بيتس ستوديو برو", "Beats", "headphones", OVER_EAR, 1399, { battery: "حتى 40 ساعة", connectivity: "Bluetooth 5.3, USB-C, 3.5mm", extra: "عزل ضوضاء نشط، صوت مكاني" }, ["بيتس", "beats", "سماعة راس"], "MQTP3", "studio"),
  device("beats-fit-pro", "Beats Fit Pro Earbuds", "بيتس فيت برو", "Beats", "headphones", EARBUDS, 849, { battery: "حتى 6 ساعات + 21 مع العلبة", connectivity: "Bluetooth 5.0, USB-C", extra: "أطراف مرنة للتثبيت الرياضي" }, ["بيتس", "beats", "سماعة"], "MK2F3", "fit"),
  device("marshall-major-v", "Marshall Major V Headphones", "مارشال ميجر 5", "Marshall", "headphones", OVER_EAR, 799, { battery: "حتى 100 ساعة", connectivity: "Bluetooth 5.3, USB-C, 3.5mm", extra: "شحن لاسلكي" }, ["مارشال", "marshall", "سماعة راس"], "MajorV", "major"),
  device("marshall-emberton-iii", "Marshall Emberton III Speaker", "مارشال امبرتون 3", "Marshall", "headphones", SPEAKER, 749, { battery: "حتى 32 ساعة", connectivity: "Bluetooth 5.3, USB-C", extra: "صوت 360 درجة، IP67" }, ["مارشال", "marshall", "سبيكر"], "EmbertonIII", "emberton"),
  device("marshall-stanmore-iii", "Marshall Stanmore III Speaker", "مارشال ستانمور 3", "Marshall", "headphones", SPEAKER, 1899, { connectivity: "Bluetooth 5.2, RCA, 3.5mm", extra: "مكبر منزلي كلاسيكي" }, ["مارشال", "marshall", "سبيكر"], "StanmoreIII", "stanmore"),

  // --------------------------------------------------------------- الباقي
  device("anker-soundcore-q30", "Anker Soundcore Life Q30", "انكر ساوند كور لايف كيو 30", "Anker", "headphones", OVER_EAR, 279, { battery: "حتى 40 ساعة", connectivity: "Bluetooth 5.0, USB-C, 3.5mm", extra: "عزل ضوضاء هجين" }, ["انكر", "anker", "سماعة راس"], "A3028", "soundcore"),
  device("anker-soundcore-space-one", "Anker Soundcore Space One", "انكر ساوند كور سبيس ون", "Anker", "headphones", OVER_EAR, 399, { battery: "حتى 40 ساعة", connectivity: "Bluetooth 5.3, USB-C", extra: "عزل ضوضاء تكيفي، LDAC" }, ["انكر", "anker", "سماعة راس"], "A3035", "soundcore"),
  device("anker-soundcore-liberty-4-nc", "Anker Soundcore Liberty 4 NC", "انكر ساوند كور ليبرتي 4 ان سي", "Anker", "headphones", EARBUDS, 349, { battery: "حتى 10 ساعات + 40 مع العلبة", connectivity: "Bluetooth 5.3, USB-C", extra: "عزل ضوضاء تكيفي، LDAC" }, ["انكر", "anker", "سماعة"], "A3947", "soundcore"),
  device("anker-soundcore-motion-300", "Anker Soundcore Motion 300 Speaker", "انكر ساوند كور موشن 300", "Anker", "headphones", SPEAKER, 329, { battery: "حتى 13 ساعة", connectivity: "Bluetooth 5.3, USB-C", extra: "IPX7، صوت هاي ريز" }, ["انكر", "anker", "سبيكر"], "A3126", "soundcore"),
  device("huawei-freebuds-pro-4", "HUAWEI FreeBuds Pro 4", "هواوي فري بودز برو 4", "Huawei", "headphones", EARBUDS, 749, { battery: "حتى 7 ساعات + 33 مع العلبة", connectivity: "Bluetooth 5.2, USB-C", extra: "عزل ضوضاء ذكي، صوت هاي ريز" }, ["هواوي", "freebuds", "سماعة"], "T0018", "freebuds"),
  device("huawei-freebuds-6i", "HUAWEI FreeBuds 6i", "هواوي فري بودز 6 اي", "Huawei", "headphones", EARBUDS, 349, { battery: "حتى 8 ساعات + 35 مع العلبة", connectivity: "Bluetooth 5.3, USB-C", extra: "عزل ضوضاء نشط" }, ["هواوي", "freebuds", "سماعة"], "T0019", "freebuds"),
  device("xiaomi-redmi-buds-6-pro", "Xiaomi Redmi Buds 6 Pro", "شاومي ريدمي بودز 6 برو", "Xiaomi", "headphones", EARBUDS, 249, { battery: "حتى 9 ساعات + 36 مع العلبة", connectivity: "Bluetooth 5.3, USB-C", extra: "عزل ضوضاء 55dB" }, ["شاومي", "ريدمي", "سماعة"], "M2308E1", "redmi"),
  device("sonos-era-100", "Sonos Era 100 Smart Speaker", "سونوس ايرا 100", "Sonos", "headphones", SPEAKER, 1099, { connectivity: "Wi-Fi 6, Bluetooth 5.0, USB-C", extra: "مكبر ذكي، ستيريو حقيقي" }, ["سونوس", "sonos", "سبيكر"], "E10G1", "era"),
  device("sonos-arc-ultra", "Sonos Arc Ultra Soundbar", "سونوس ارك الترا ساوند بار", "Sonos", "headphones", SOUNDBAR, 4299, { connectivity: "HDMI eARC, Wi-Fi 6, Bluetooth", extra: "Dolby Atmos 9.1.4" }, ["سونوس", "sonos", "ساوند بار"], "ARCULTRA", "arc"),
  device("samsung-hw-q990d", "Samsung HW-Q990D 11.1.4ch Soundbar", "سامسونج اتش دبليو كيو 990 دي", "Samsung", "headphones", SOUNDBAR, 4999, { connectivity: "HDMI eARC, Wi-Fi, Bluetooth", extra: "Dolby Atmos، سبيكر خلفي وسب ووفر" }, ["ساوند بار", "soundbar", "سامسونج"], "HW-Q990D", "soundbar"),
  device("lg-s90tr-soundbar", "LG S90TR 7.1.3ch Soundbar", "ال جي اس 90 تي ار ساوند بار", "LG", "headphones", SOUNDBAR, 3299, { connectivity: "HDMI eARC, Wi-Fi, Bluetooth", extra: "Dolby Atmos، متوافق مع تلفزيونات LG" }, ["ساوند بار", "soundbar", "ال جي"], "S90TR", "soundbar"),
  device("edifier-r1280db", "Edifier R1280DB Bookshelf Speakers", "ايديفاير ار 1280 دي بي", "Edifier", "headphones", SPEAKER, 549, { connectivity: "Bluetooth 5.1, Optical, RCA", extra: "مكبرات مكتبية 42 واط" }, ["ايديفاير", "edifier", "سبيكر"], "R1280DB", "bookshelf"),
];
