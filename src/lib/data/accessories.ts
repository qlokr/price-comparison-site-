import { accessory } from "./helpers";
import type { Product } from "../types";

const CASE = "جراب حماية";
const SCREEN = "واقي شاشة";
const CHARGER = "شاحن";
const CABLE = "كيبل";
const POWERBANK = "باور بانك";
const STAND = "حامل";
const BAG = "حقيبة";
const HUB = "موزع منافذ";
const PEN = "قلم رقمي";
const TRACKER = "جهاز تتبع";

/**
 * Accessories. These never surface for a device query like "iPhone 16" —
 * `search.ts` only reaches this family when the query itself asks for an
 * accessory ("جراب", "شاحن", "كيبل"…). Compatibility lives in `fits`, which is
 * intentionally excluded from the search index.
 */
export const ACCESSORIES: Product[] = [
  // ---------------------------------------------------------------- جرابات
  accessory("apple-silicone-case-magsafe", "Apple Silicone Case with MagSafe", "جراب ابل سيليكون مع ماج سيف", "Apple", CASE, 249, { extra: "سيليكون بملمس ناعم، مغناطيس MagSafe مدمج" }, ["جراب", "كفر", "حماية", "case", "cover"], ["iPhone 16 Pro Max", "iPhone 16 Pro", "iPhone 16"], "silicone"),
  accessory("apple-clear-case-magsafe", "Apple Clear Case with MagSafe", "جراب ابل شفاف مع ماج سيف", "Apple", CASE, 249, { extra: "بولي كربونات شفاف مقاوم للاصفرار" }, ["جراب", "كفر", "حماية", "case", "شفاف"], ["iPhone 16 Pro Max", "iPhone 16"], "clear"),
  accessory("spigen-ultra-hybrid-case", "Spigen Ultra Hybrid Clear Case", "سبايجن الترا هايبرد جراب شفاف", "Spigen", CASE, 89, { extra: "ظهر شفاف صلب مع إطار TPU ماص للصدمات" }, ["جراب", "كفر", "حماية", "case", "شفاف"], ["iPhone 16", "Galaxy S25", "Galaxy S24"], "hybrid"),
  accessory("spigen-tough-armor-case", "Spigen Tough Armor Case", "سبايجن تاف ارمور جراب", "Spigen", CASE, 119, { extra: "طبقتان حماية مع مسند خلفي، معيار عسكري" }, ["جراب", "كفر", "حماية", "case", "قوي"], ["iPhone 16 Pro", "Galaxy S25 Ultra"], "tough"),
  accessory("spigen-liquid-air-case", "Spigen Liquid Air Case", "سبايجن ليكويد اير جراب", "Spigen", CASE, 79, { extra: "نقشة هندسية مانعة للانزلاق، خفيف" }, ["جراب", "كفر", "حماية", "case"], ["iPhone 16", "Galaxy S25"], "liquid"),
  accessory("uag-monarch-case", "UAG Monarch Rugged Case", "يو ايه جي مونارك جراب واقي", "UAG", CASE, 249, { extra: "خمس طبقات حماية، إسقاط 6 متر" }, ["جراب", "كفر", "حماية", "case", "قوي"], ["iPhone 16 Pro Max", "Galaxy S25 Ultra"], "monarch"),
  accessory("otterbox-defender-case", "OtterBox Defender Series Case", "اوتر بوكس ديفندر جراب", "OtterBox", CASE, 279, { extra: "حماية ثلاثية الطبقات مع حامل حزام" }, ["جراب", "كفر", "حماية", "case", "قوي"], ["iPhone 16 Pro", "Galaxy S25+"], "defender"),
  accessory("samsung-silicone-case-grip", "Samsung Silicone Case with Grip", "سامسونج جراب سيليكون مع مقبض", "Samsung", CASE, 149, { extra: "سيليكون أصلي بمقبض جانبي" }, ["جراب", "كفر", "حماية", "case"], ["Galaxy S25 Ultra", "Galaxy S25"], "silicone"),
  accessory("samsung-clear-standing-cover", "Samsung Clear Standing Cover", "سامسونج غطاء شفاف مع حامل", "Samsung", CASE, 129, { extra: "غطاء شفاف مع حلقة حامل خلفية" }, ["جراب", "كفر", "حماية", "case", "شفاف"], ["Galaxy Z Flip6", "Galaxy S25+"], "clear"),
  accessory("apple-smart-folio-ipad", "Apple Smart Folio for iPad", "ابل سمارت فوليو للايباد", "Apple", CASE, 349, { extra: "غطاء أمامي وخلفي، وضعيات متعددة" }, ["جراب", "كفر", "حماية", "case", "ايباد"], ["iPad Pro 13", "iPad Air 11"], "folio"),
  accessory("esr-rebound-ipad-case", "ESR Rebound Magnetic iPad Case", "اي اس ار ريباوند جراب ايباد", "ESR", CASE, 129, { extra: "مغناطيسي مع مكان للقلم، وضعيات متعددة" }, ["جراب", "كفر", "حماية", "case", "ايباد"], ["iPad Pro 11", "iPad Air 11"], "rebound"),
  accessory("tomtoc-laptop-sleeve", "Tomtoc 360 Protective Laptop Sleeve", "توم توك حافظة لابتوب", "Tomtoc", BAG, 149, { extra: "بطانة إسفنجية 360 درجة، مقاومة للماء" }, ["حقيبة", "حافظة", "لابتوب", "sleeve"], ["MacBook Pro 14", "MacBook Air 13"], "protective"),

  // ------------------------------------------------------------ واقي شاشة
  accessory("belkin-screenforce-glass", "Belkin ScreenForce TemperedGlass Protector", "بيلكن واقي شاشة زجاجي", "Belkin", SCREEN, 119, { extra: "زجاج مقوى 9H مع أداة تركيب" }, ["واقي شاشة", "حماية شاشة", "screen protector", "زجاج"], ["iPhone 16 Pro", "iPhone 16"], "screenforce"),
  accessory("spigen-glastr-ez-fit", "Spigen GLAS.tR EZ Fit Screen Protector", "سبايجن جلاس تي ار واقي شاشة", "Spigen", SCREEN, 79, { extra: "قطعتان مع إطار تركيب سهل" }, ["واقي شاشة", "حماية شاشة", "screen protector", "زجاج"], ["iPhone 16", "Galaxy S25"], "glas"),
  accessory("whitestone-dome-glass", "Whitestone Dome Glass Protector", "وايت ستون دوم جلاس واقي شاشة", "Whitestone", SCREEN, 189, { extra: "لصق سائل UV للشاشات المنحنية" }, ["واقي شاشة", "حماية شاشة", "screen protector", "زجاج"], ["Galaxy S25 Ultra"], "dome"),
  accessory("paperlike-screen-protector", "Paperlike Screen Protector for iPad", "بيبر لايك واقي شاشة للايباد", "Paperlike", SCREEN, 179, { extra: "ملمس ورقي للكتابة بالقلم، قطعتان" }, ["واقي شاشة", "حماية شاشة", "screen protector", "ايباد"], ["iPad Pro 13", "iPad Air 11"], "screen"),

  // --------------------------------------------------------------- شواحن
  accessory("apple-magsafe-charger-25w", "Apple MagSafe Charger 25W", "ابل ماج سيف شاحن 25 واط", "Apple", CHARGER, 189, { connectivity: "USB-C", extra: "شحن لاسلكي مغناطيسي حتى 25 واط" }, ["شاحن", "charger", "لاسلكي", "ماج سيف"], ["iPhone 16 Pro", "iPhone 16"], "magsafe"),
  accessory("apple-20w-usbc-adapter", "Apple 20W USB-C Power Adapter", "ابل شاحن 20 واط يو اس بي سي", "Apple", CHARGER, 119, { connectivity: "USB-C", extra: "شحن سريع للهاتف والايباد" }, ["شاحن", "charger", "سريع", "ابل"], ["iPhone 16", "iPad 11"], undefined),
  accessory("apple-35w-dual-adapter", "Apple 35W Dual USB-C Port Adapter", "ابل شاحن مزدوج 35 واط", "Apple", CHARGER, 249, { connectivity: "USB-C ×2", extra: "شحن جهازين في وقت واحد" }, ["شاحن", "charger", "سريع", "ابل"], ["MacBook Air 13", "iPhone 16"], "dual"),
  accessory("anker-nano-3-30w", "Anker Nano 3 30W USB-C Charger", "انكر نانو 3 شاحن 30 واط", "Anker", CHARGER, 99, { connectivity: "USB-C", extra: "تقنية GaN، حجم مدمج جداً" }, ["شاحن", "charger", "سريع", "انكر"], ["iPhone 16", "Galaxy S25"], "nano"),
  accessory("anker-prime-100w-charger", "Anker Prime 100W GaN Charger", "انكر برايم شاحن 100 واط", "Anker", CHARGER, 299, { connectivity: "USB-C ×2, USB-A", extra: "GaN، يشحن لابتوب وهاتفين معاً" }, ["شاحن", "charger", "سريع", "انكر"], ["MacBook Pro 14", "iPad Pro 13"], "prime"),
  accessory("anker-323-charger-33w", "Anker 323 Charger 33W Dual Port", "انكر 323 شاحن 33 واط", "Anker", CHARGER, 129, { connectivity: "USB-C, USB-A", extra: "منفذان بشحن سريع" }, ["شاحن", "charger", "انكر"], ["iPhone 16", "Galaxy A56"], "charger"),
  accessory("samsung-45w-travel-adapter", "Samsung 45W Travel Adapter", "سامسونج شاحن سفر 45 واط", "Samsung", CHARGER, 149, { connectivity: "USB-C", extra: "شحن فائق السرعة 2.0 مع كيبل" }, ["شاحن", "charger", "سريع", "سامسونج"], ["Galaxy S25 Ultra", "Galaxy Tab S10"], "travel"),
  accessory("belkin-3in1-magsafe-stand", "Belkin BoostCharge Pro 3-in-1 MagSafe Stand", "بيلكن شاحن 3 في 1 ماج سيف", "Belkin", CHARGER, 599, { connectivity: "USB-C", extra: "يشحن الهاتف والساعة والسماعة معاً" }, ["شاحن", "charger", "لاسلكي", "ستاند"], ["iPhone 16 Pro", "Apple Watch Series 10", "AirPods Pro 2"], "boostcharge"),
  accessory("anker-maggo-wireless-charger", "Anker MagGo Wireless Charger Pad", "انكر ماج جو شاحن لاسلكي", "Anker", CHARGER, 179, { connectivity: "USB-C", extra: "Qi2 بقوة 15 واط، مغناطيسي" }, ["شاحن", "charger", "لاسلكي"], ["iPhone 16", "iPhone 15"], "maggo"),
  accessory("ugreen-nexode-65w", "UGREEN Nexode 65W GaN Charger", "يوجرين نيكسود شاحن 65 واط", "UGREEN", CHARGER, 189, { connectivity: "USB-C ×2, USB-A", extra: "GaN II، يشحن اللابتوب" }, ["شاحن", "charger", "سريع"], ["MacBook Air 13", "Galaxy Book4"], "nexode"),
  accessory("apple-watch-magnetic-charger", "Apple Watch Magnetic Fast Charger Cable", "ابل كيبل شحن مغناطيسي للساعة", "Apple", CHARGER, 149, { connectivity: "USB-C", extra: "شحن سريع للساعة، طول متر" }, ["شاحن", "charger", "ساعة"], ["Apple Watch Series 10", "Apple Watch Ultra 2"], "watch"),

  // ---------------------------------------------------------------- كوابل
  accessory("apple-usbc-cable-1m", "Apple USB-C Charge Cable 1m", "ابل كيبل يو اس بي سي متر", "Apple", CABLE, 89, { connectivity: "USB-C إلى USB-C", extra: "يدعم الشحن حتى 60 واط" }, ["كيبل", "cable", "شحن", "وصلة"], ["iPhone 16", "iPad Air 11"], undefined),
  accessory("apple-thunderbolt-4-cable", "Apple Thunderbolt 4 Pro Cable 1m", "ابل كيبل ثندربولت 4 برو", "Apple", CABLE, 279, { connectivity: "Thunderbolt 4", extra: "نقل 40 جيجابت/ث، طاقة 100 واط" }, ["كيبل", "cable", "ثندربولت"], ["MacBook Pro 14", "Studio Display"], "thunderbolt"),
  accessory("anker-powerline-iii-usbc", "Anker PowerLine III USB-C to USB-C 1.8m", "انكر باور لاين 3 كيبل يو اس بي سي", "Anker", CABLE, 69, { connectivity: "USB-C إلى USB-C", extra: "يتحمل 25 ألف انحناءة، 100 واط" }, ["كيبل", "cable", "شحن", "وصلة"], ["Galaxy S25", "MacBook Air 13"], "powerline"),
  accessory("anker-usbc-lightning-cable", "Anker USB-C to Lightning Cable 1.8m", "انكر كيبل يو اس بي سي الى لايتننج", "Anker", CABLE, 79, { connectivity: "USB-C إلى Lightning", extra: "معتمد MFi من Apple" }, ["كيبل", "cable", "شحن", "لايتننج"], ["iPhone 14", "iPhone 13"], "lightning"),
  accessory("ugreen-hdmi-21-cable", "UGREEN HDMI 2.1 8K Cable 2m", "يوجرين كيبل اتش دي ام اي 2.1", "UGREEN", CABLE, 89, { connectivity: "HDMI 2.1", extra: "8K/60Hz و4K/120Hz، 48 جيجابت/ث" }, ["كيبل", "cable", "hdmi", "شاشة"], ["PlayStation 5", "Xbox Series X", "LG OLED C4"], "hdmi"),
  accessory("belkin-braided-usbc-cable", "Belkin BoostCharge Braided USB-C Cable 2m", "بيلكن كيبل مجدول يو اس بي سي", "Belkin", CABLE, 99, { connectivity: "USB-C إلى USB-C", extra: "غلاف نايلون مجدول، 100 واط" }, ["كيبل", "cable", "شحن", "وصلة"], ["iPhone 16", "Galaxy S25"], "boostcharge"),

  // ------------------------------------------------------------ باور بانك
  accessory("anker-737-powerbank-24000", "Anker 737 Power Bank 24000mAh 140W", "انكر 737 باور بانك 24000 مللي امبير", "Anker", POWERBANK, 549, { battery: "24000mAh", connectivity: "USB-C ×2, USB-A", extra: "140 واط لشحن اللابتوب، شاشة رقمية" }, ["باور بانك", "powerbank", "بطارية", "شاحن متنقل"], ["MacBook Pro 14", "iPhone 16 Pro"], "power"),
  accessory("anker-maggo-powerbank-10000", "Anker MagGo Power Bank 10000mAh", "انكر ماج جو باور بانك 10000", "Anker", POWERBANK, 279, { battery: "10000mAh", connectivity: "USB-C", extra: "Qi2 مغناطيسي 15 واط مع مسند" }, ["باور بانك", "powerbank", "بطارية", "لاسلكي"], ["iPhone 16", "iPhone 15"], "maggo"),
  accessory("anker-powercore-20000", "Anker PowerCore 20000mAh 22.5W", "انكر باور كور 20000 مللي امبير", "Anker", POWERBANK, 199, { battery: "20000mAh", connectivity: "USB-C, USB-A ×2", extra: "شحن ثلاثة أجهزة معاً" }, ["باور بانك", "powerbank", "بطارية", "شاحن متنقل"], ["Galaxy S25", "iPad 11"], "powercore"),
  accessory("xiaomi-powerbank-20000", "Xiaomi 20000mAh Power Bank 3 Pro", "شاومي باور بانك 20000 مللي امبير", "Xiaomi", POWERBANK, 179, { battery: "20000mAh", connectivity: "USB-C, USB-A ×2", extra: "شحن سريع 50 واط ثنائي الاتجاه" }, ["باور بانك", "powerbank", "بطارية"], ["Redmi Note 14", "POCO X7 Pro"], "mah"),
  accessory("belkin-magsafe-powerbank-5k", "Belkin BoostCharge Magnetic Power Bank 5K", "بيلكن باور بانك مغناطيسي 5000", "Belkin", POWERBANK, 249, { battery: "5000mAh", connectivity: "USB-C", extra: "يلتصق مغناطيسياً بظهر الهاتف" }, ["باور بانك", "powerbank", "بطارية", "لاسلكي"], ["iPhone 16", "iPhone 15"], "boostcharge"),

  // ------------------------------------------------------ حوامل وموزعات
  accessory("apple-usbc-digital-av-adapter", "Apple USB-C Digital AV Multiport Adapter", "ابل موزع يو اس بي سي متعدد المنافذ", "Apple", HUB, 279, { connectivity: "HDMI, USB-A, USB-C", extra: "يدعم 4K/60Hz عبر HDMI" }, ["موزع", "hub", "محول", "adapter"], ["MacBook Air 13", "iPad Pro 13"], "multiport"),
  accessory("anker-655-usbc-hub", "Anker 655 USB-C Hub 8-in-1", "انكر 655 موزع 8 في 1", "Anker", HUB, 349, { connectivity: "HDMI, USB-A ×2, USB-C, SD, microSD, Ethernet", extra: "هيكل خشبي، 100 واط تمرير طاقة" }, ["موزع", "hub", "محول", "adapter"], ["MacBook Pro 14", "Surface Laptop 7"], "655"),
  accessory("ugreen-revodok-pro-13in1", "UGREEN Revodok Pro 13-in-1 Docking Station", "يوجرين ريفودوك برو 13 في 1", "UGREEN", HUB, 549, { connectivity: "HDMI ×2, DisplayPort, USB ×5, Ethernet, SD", extra: "يدعم ثلاث شاشات، 100 واط" }, ["موزع", "hub", "دوك", "docking"], ["MacBook Pro 16", "Dell XPS 14"], "revodok"),
  accessory("satechi-usbc-multiport-v3", "Satechi USB-C Multiport Adapter V3", "ساتيتشي موزع يو اس بي سي", "Satechi", HUB, 449, { connectivity: "HDMI 4K/60, USB-A ×2, USB-C, SD, microSD", extra: "ألمنيوم بتصميم مطابق للماك" }, ["موزع", "hub", "محول", "adapter"], ["MacBook Air 15", "iPad Air 13"], "multiport"),
  accessory("lamicall-phone-stand", "Lamicall Adjustable Phone Stand", "لاميكول حامل جوال قابل للتعديل", "Lamicall", STAND, 69, { extra: "ألمنيوم، زاوية قابلة للتعديل" }, ["حامل", "ستاند", "stand", "جوال"], ["iPhone 16", "Galaxy S25"], "phone"),
  accessory("lamicall-tablet-stand", "Lamicall Adjustable Tablet Stand", "لاميكول حامل جهاز لوحي", "Lamicall", STAND, 99, { extra: "قاعدة ثقيلة مانعة للانزلاق، دوران 360" }, ["حامل", "ستاند", "stand", "ايباد"], ["iPad Pro 13", "Galaxy Tab S10"], "tablet"),
  accessory("rain-design-mstand", "Rain Design mStand Laptop Stand", "رين ديزاين ام ستاند حامل لابتوب", "Rain Design", STAND, 379, { extra: "ألمنيوم قطعة واحدة، يرفع الشاشة 15 سم" }, ["حامل", "ستاند", "stand", "لابتوب"], ["MacBook Pro 16", "MacBook Air 15"], "rain"),
  accessory("logitech-mx-palm-rest", "Logitech MX Palm Rest", "لوجيتك مسند معصم", "Logitech", STAND, 199, { extra: "إسفنج ميموري فوم بغطاء قماشي" }, ["مسند", "حامل", "كيبورد"], ["MX Keys S", "MX Mechanical"], "palm"),
  accessory("nzxt-mouse-pad-xl", "NZXT Mouse Pad XL", "ان زد اكس تي باد ماوس كبير", "NZXT", STAND, 119, { extra: "قماش منسوج 900×350 ملم، قاعدة مطاطية" }, ["باد", "ماوس باد", "mousepad"], ["G PRO X Superlight 2", "DeathAdder V3"], "mouse"),

  // ---------------------------------------------------- حقائب وأقلام وتتبع
  accessory("apple-pencil-pro", "Apple Pencil Pro", "ابل بنسل برو", "Apple", PEN, 549, { connectivity: "بلوتوث وشحن مغناطيسي", extra: "استشعار الضغط والدوران، ردود لمسية" }, ["قلم", "pencil", "قلم رقمي"], ["iPad Pro 13", "iPad Air 11"], "pencil"),
  accessory("apple-pencil-usbc", "Apple Pencil (USB-C)", "ابل بنسل يو اس بي سي", "Apple", PEN, 299, { connectivity: "USB-C", extra: "التصاق مغناطيسي، دقة عالية" }, ["قلم", "pencil", "قلم رقمي"], ["iPad 11", "iPad mini 7"], "pencil"),
  accessory("samsung-s-pen-tab", "Samsung S Pen for Galaxy Tab", "سامسونج قلم اس بن للتاب", "Samsung", PEN, 249, { connectivity: "بلوتوث منخفض الطاقة", extra: "زمن استجابة منخفض، أوامر عن بعد" }, ["قلم", "pen", "قلم رقمي"], ["Galaxy Tab S10 Ultra", "Galaxy Tab S9 FE"], "pen"),
  accessory("apple-airtag-4pack", "Apple AirTag 4 Pack", "ابل اير تاج 4 حبات", "Apple", TRACKER, 439, { battery: "بطارية CR2032 لأكثر من سنة", connectivity: "Bluetooth, UWB", extra: "بحث دقيق عبر شبكة Find My" }, ["اير تاج", "airtag", "تتبع", "متعقب"], ["iPhone 16", "iPhone 15"], "airtag"),
  accessory("apple-airtag-single", "Apple AirTag (1 Pack)", "ابل اير تاج حبة واحدة", "Apple", TRACKER, 129, { battery: "بطارية CR2032 لأكثر من سنة", connectivity: "Bluetooth, UWB", extra: "مقاوم للماء IP67" }, ["اير تاج", "airtag", "تتبع", "متعقب"], ["iPhone 16"], "airtag"),
  accessory("samsung-galaxy-smarttag2", "Samsung Galaxy SmartTag2", "سامسونج سمارت تاج 2", "Samsung", TRACKER, 149, { battery: "حتى 500 يوم", connectivity: "Bluetooth LE, UWB", extra: "وضع البحث المعزز بالواقع" }, // `galaxy` is shared by 52 catalogue products, so requiring it required almost
  // nothing: amazon's `Galaxy A17 LTE, Dual SIM, 128GB Expandable to 2TB` scored
  // 0.750 against this tracker, with `galaxy` present and the `2` satisfied by
  // "2TB". `smarttag` is the token the product cannot be sold without.
  ["تتبع", "متعقب", "smarttag"], ["Galaxy S25", "Galaxy Tab S10"], "smarttag"),
  accessory("tomtoc-navigator-backpack", "Tomtoc Navigator-T66 Laptop Backpack", "توم توك حقيبة ظهر للابتوب", "Tomtoc", BAG, 349, { extra: "تتسع للابتوب 16 بوصة، مقاومة للماء" }, ["حقيبة", "شنطة", "backpack", "لابتوب"], ["MacBook Pro 16", "ROG Strix G16"], "navigator"),
  accessory("targus-citysmart-backpack", "Targus CitySmart Laptop Backpack 15.6", "تارجوس سيتي سمارت حقيبة ظهر", "Targus", BAG, 249, { extra: "حماية للابتوب 15.6 بوصة، أحزمة مبطنة" }, ["حقيبة", "شنطة", "backpack", "لابتوب"], ["Dell Inspiron 15", "HP Pavilion 15"], "citysmart"),
  accessory("uag-laptop-sleeve", "UAG Rugged Laptop Sleeve 13", "يو ايه جي حافظة لابتوب واقية", "UAG", BAG, 279, { extra: "مقاومة للصدمات والماء، مقاس 13 بوصة" }, ["حقيبة", "حافظة", "sleeve", "لابتوب"], ["MacBook Air 13", "Surface Laptop 7"], "rugged"),
  accessory("logitech-casepop-keyboard-case", "Logitech Combo Touch Keyboard Case", "لوجيتك كومبو تاتش جراب مع كيبورد", "Logitech", CASE, 749, { extra: "لوحة مفاتيح مضاءة مع لوحة لمس، حامل قابل للفصل" }, ["جراب", "كيبورد", "حافظة", "ايباد"], ["iPad Pro 11", "iPad Air 11"], "combo"),
  accessory("apple-magic-keyboard-ipad", "Apple Magic Keyboard for iPad Pro", "ابل ماجيك كيبورد للايباد برو", "Apple", CASE, 1499, { extra: "لوحة مفاتيح مضاءة مع لوحة لمس وصف وظائف" }, ["جراب", "كيبورد", "حافظة", "ايباد"], ["iPad Pro 13", "iPad Pro 11"], "magic"),
  accessory("anker-prime-powerbank-20000", "Anker Prime Power Bank 20000mAh 200W", "انكر برايم باور بانك 20000", "Anker", POWERBANK, 649, { battery: "20000mAh", connectivity: "USB-C ×2, USB-A", extra: "خرج 200 واط، شاشة عرض رقمية" }, ["باور بانك", "powerbank", "شحن", "انكر"], ["iPhone 17 Pro", "MacBook Air 13"], "prime"),
  accessory("ugreen-nexode-140w", "UGREEN Nexode 140W GaN Charger", "يوجرين نيكسود 140 واط", "UGREEN", CHARGER, 349, { connectivity: "USB-C ×2, USB-A", extra: "تقنية GaN، ثلاثة منافذ، 140 واط" }, ["شاحن", "charger", "يوجرين", "سريع"], ["MacBook Pro 14", "iPhone 17 Pro"], "nexode"),
];
