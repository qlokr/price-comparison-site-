/**
 * Example queries for the empty state.
 *
 * Every one was **run through `parseNaturalQuery` and returned three real
 * products** before being put on screen — an example that answers
 * «وصفك عام جداً» teaches a first-time visitor that the feature is broken.
 * Verified answers at the time of writing:
 *
 *   سماعة سوني…      → Sony WH-1000XM5 · WH-1000XM4 · WF-1000XM5
 *   لابتوب العاب…    → Lenovo LOQ 15IRH8 · MSI Katana 15 B13VFK · ASUS TUF A15 FA507NV
 *   ساعة ذكية…       → Garmin Fenix 7 Solar · Amazfit T-Rex 2 · Garmin Forerunner 265
 *   كاميرا سوني…     → Sony Alpha a7 IV · a7R V · a6700
 *   جوال ايفون…      → iPhone 16 Pro Max · 16 Pro · 15 Pro Max
 *
 * Chosen to span five categories the catalogue stocks deeply, and deliberately
 * **not** a monitor or a television: those are the two categories where a
 * description with no model in it is answered by «وصفك عام جداً», which is
 * correct behaviour and a bad first impression. An example is a promise.
 *
 * «تابلت ابل للرسم مع قلم» was tried and dropped for exactly that reason — it
 * returned nothing that stated a model.
 */
export const EXAMPLE_QUERIES = [
  "سماعة سوني عازلة للضوضاء",
  "لابتوب العاب بكرت شاشة RTX 4060 ورام 16 جيجا",
  "ساعة ذكية للرياضة مقاومة للماء",
  "كاميرا سوني بدون مرآة للتصوير",
  "جوال ايفون بكاميرا ممتازة",
];
