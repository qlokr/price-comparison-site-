import { device } from "./helpers";
import type { Product } from "../types";

const VACUUM = "مكنسة كهربائية";
const ROBOT = "مكنسة روبوت";
const KITCHEN = "جهاز مطبخ";
const COFFEE = "ماكينة قهوة";
const AIR = "منقي هواء";
const CARE = "جهاز عناية شخصية";
const SMART = "جهاز منزل ذكي";

export const HOME: Product[] = [
  device("dyson-v15-detect-absolute", "Dyson V15 Detect Absolute Vacuum", "دايسون في 15 ديتكت مكنسة لاسلكية", "Dyson", "home", VACUUM, 3199, { battery: "حتى 60 دقيقة", extra: "ليزر يكشف الغبار، شاشة LCD، فلتر HEPA" }, ["مكنسة", "vacuum", "دايسون", "تنظيف"], "446989-01", "detect"),
  device("dyson-v12-detect-slim", "Dyson V12 Detect Slim Vacuum", "دايسون في 12 ديتكت سليم", "Dyson", "home", VACUUM, 2499, { battery: "حتى 60 دقيقة", extra: "أخف من V15، ليزر كشف الغبار" }, ["مكنسة", "vacuum", "دايسون", "تنظيف"], "394496-01", "detect"),
  device("dyson-airwrap-id", "Dyson Airwrap i.d. Multi-Styler", "دايسون اير راب اي دي", "Dyson", "home", CARE, 2599, { extra: "تصفيف بالهواء دون حرارة زائدة، رؤوس متعددة" }, ["دايسون", "airwrap", "استشوار", "شعر"], "453982-01", "airwrap"),
  device("dyson-supersonic-nural", "Dyson Supersonic Nural Hair Dryer", "دايسون سوبرسونيك نورال مجفف شعر", "Dyson", "home", CARE, 2199, { extra: "يستشعر فروة الرأس ويضبط الحرارة تلقائياً" }, ["دايسون", "مجفف", "استشوار", "شعر"], "453954-01", "supersonic"),
  device("xiaomi-robot-vacuum-s20-plus", "Xiaomi Robot Vacuum S20+", "شاومي مكنسة روبوت اس 20 بلس", "Xiaomi", "home", ROBOT, 1299, { battery: "5200mAh", extra: "شفط 6000Pa، مسح بممسحة دوارة، خرائط ليزر" }, ["مكنسة", "روبوت", "vacuum", "تنظيف"], "B116", "robot"),
  device("roborock-q7-max-plus", "Roborock Q7 Max+ Robot Vacuum", "روبوروك كيو 7 ماكس بلس", "Roborock", "home", ROBOT, 2299, { battery: "5200mAh", extra: "قاعدة تفريغ ذاتي، شفط 4200Pa" }, ["مكنسة", "روبوت", "vacuum", "تنظيف"], "Q7MaxPlus", "robot"),
  device("roborock-s8-maxv-ultra", "Roborock S8 MaxV Ultra", "روبوروك اس 8 ماكس في الترا", "Roborock", "home", ROBOT, 5499, { battery: "5200mAh", extra: "ذراع ممسحة، غسل وتجفيف تلقائي، شفط 10000Pa" }, ["مكنسة", "روبوت", "vacuum", "تنظيف"], "S8MaxVUltra", "maxv"),
  device("philips-airfryer-xxl-7-3", "Philips Airfryer XXL 7.3L", "فيليبس قلاية هوائية 7.3 لتر", "Philips", "home", KITCHEN, 1199, { extra: "سعة 7.3 لتر، تقنية Rapid Air، 7 برامج" }, ["قلاية", "airfryer", "هوائية", "مطبخ"], "HD9861/99", "airfryer"),
  device("philips-airfryer-3000-4-2", "Philips Airfryer 3000 Series 4.2L", "فيليبس قلاية هوائية 4.2 لتر", "Philips", "home", KITCHEN, 599, { extra: "سعة 4.2 لتر، 13 وظيفة طهي" }, ["قلاية", "airfryer", "هوائية", "مطبخ"], "HD9243/90", "airfryer"),
  device("ninja-foodi-dual-zone-9-5", "Ninja Foodi Dual Zone Air Fryer 9.5L", "نينجا قلاية هوائية مزدوجة 9.5 لتر", "Ninja", "home", KITCHEN, 1099, { extra: "سلتان منفصلتان، وظيفة Match Cook" }, ["قلاية", "airfryer", "نينجا", "مطبخ"], "AF300", "foodi"),
  device("instant-pot-duo-7in1", "Instant Pot Duo 7-in-1 6L", "انستانت بوت ديو 7 في 1", "Instant Pot", "home", KITCHEN, 649, { extra: "قدر ضغط وطهي بطيء وطاهي أرز، 6 لتر" }, ["قدر", "ضغط", "طبخ", "مطبخ"], "Duo60", "instant"),
  device("kitchenaid-artisan-mixer", "KitchenAid Artisan Stand Mixer 4.8L", "كيتشن ايد عجانة ارتيزان 4.8 لتر", "KitchenAid", "home", KITCHEN, 2699, { extra: "300 واط، 10 سرعات، وعاء 4.8 لتر" }, ["عجانة", "خلاط", "mixer", "مطبخ"], "5KSM175PS", "artisan"),
  device("nespresso-vertuo-pop", "Nespresso Vertuo Pop Coffee Machine", "نسبريسو فيرتو بوب ماكينة قهوة", "Nespresso", "home", COFFEE, 549, { extra: "تقنية Centrifusion، 4 أحجام أكواب" }, ["قهوة", "coffee", "نسبريسو", "مطبخ"], "GCV2", "vertuo"),
  device("delonghi-magnifica-s", "De'Longhi Magnifica S Espresso Machine", "ديلونجي ماجنيفيكا اس ماكينة اسبريسو", "De'Longhi", "home", COFFEE, 2199, { extra: "مطحنة مدمجة، رغوة حليب يدوية، 15 بار" }, ["قهوة", "coffee", "اسبريسو", "مطبخ"], "ECAM22.110", "magnifica"),
  device("delonghi-dedica-arte", "De'Longhi Dedica Arte Espresso Machine", "ديلونجي ديديكا ارتي", "De'Longhi", "home", COFFEE, 999, { extra: "15 بار، عرض 15 سم فقط، مبخر حليب احترافي" }, ["قهوة", "coffee", "اسبريسو", "مطبخ"], "EC885", "dedica"),
  device("breville-barista-express", "Breville Barista Express Espresso Machine", "بريفيل باريستا اكسبرس", "Breville", "home", COFFEE, 3499, { extra: "مطحنة مخروطية مدمجة، تحكم بدرجة الحرارة PID" }, ["قهوة", "coffee", "اسبريسو", "مطبخ"], "BES870", "barista"),
  device("xiaomi-smart-air-purifier-4", "Xiaomi Smart Air Purifier 4 Pro", "شاومي منقي هواء ذكي 4 برو", "Xiaomi", "home", AIR, 1099, { extra: "يغطي 60 متر مربع، فلتر HEPA H13، شاشة OLED" }, ["منقي", "هواء", "purifier", "فلتر"], "AC-M15-SC", "purifier"),
  device("dyson-purifier-hot-cool", "Dyson Purifier Hot+Cool HP07", "دايسون منقي هواء ساخن وبارد", "Dyson", "home", AIR, 3299, { extra: "تنقية وتدفئة وتبريد، فلتر HEPA H13 مغلق" }, ["منقي", "هواء", "purifier", "مروحة", "دايسون"], "HP07", "purifier"),
  device("lg-washer-dryer-9kg", "LG Front Load Washer Dryer 9/6 kg", "ال جي غسالة نشافة 9 و 6 كيلو", "LG", "home", KITCHEN, 2799, { extra: "محرك Inverter Direct Drive، بخار، ضمان 10 سنوات" }, ["غسالة", "washer", "نشافة", "ملابس"], "F4V5RGP2T", "front"),
  device("samsung-washer-8kg", "Samsung EcoBubble Washing Machine 8kg", "سامسونج غسالة ايكو بابل 8 كيلو", "Samsung", "home", KITCHEN, 1899, { extra: "تقنية EcoBubble، محرك رقمي عاكس" }, ["غسالة", "washer", "ملابس"], "WW80T4020CE", "ecobubble"),
  device("philips-hue-starter-kit", "Philips Hue White and Color Starter Kit", "فيليبس هيو ستارتر كت اضاءة ذكية", "Philips", "home", SMART, 699, { connectivity: "Zigbee, Bluetooth, Wi-Fi عبر Bridge", extra: "ثلاث لمبات E27 مع Bridge، 16 مليون لون" }, ["اضاءة ذكية", "hue", "لمبة", "فيليبس"], "929002468805", "hue"),
  device("amazon-echo-show-8", "Amazon Echo Show 8", "امازون ايكو شو 8", "Amazon", "home", SMART, 499, { display: '8" HD شاشة لمس', connectivity: "Wi-Fi 6E, Bluetooth, Matter", extra: "أليكسا، كاميرا 13 ميجابكسل، مركز منزل ذكي" }, ["ايكو", "echo", "اليكسا", "شاشة ذكية"], "B0BLS3Y21H", "echo"),
];
