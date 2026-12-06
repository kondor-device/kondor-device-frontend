/**
 * Перевірка партнерського коду в магазині (src/lib/partnerRef.ts): що запам'ятовується,
 * скільки діє, що потрапляє в замовлення KeyCRM. Нічого нікуди не надсилає.
 *
 *   node scripts/test-partner-ref.mjs
 */
import assert from "node:assert/strict";
import {
  PARTNER_FIELD_UUID,
  PARTNER_REF_STORAGE_KEY,
  PARTNER_REF_TTL_MS,
  PARTNER_SKIP_STORAGE_KEY,
  buildClickBody,
  createVisitorId,
  getActivePartnerCode,
  getRefFromSearch,
  getStoredPartnerCode,
  isDefiniteRejection,
  isFreshArrival,
  isLiveShopHost,
  isPartnerCodeSuspended,
  normalizePartnerCode,
  parseStoredRef,
  partnerOrderFields,
  readActivePartnerCode,
  referrerOrigin,
  rememberPartnerRef,
  sendOrderWithPartnerCode,
  suspendPartnerCode,
} from "../src/lib/partnerRef.ts";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-12-10T12:00:00Z");

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => void data.set(k, String(v)),
    removeItem: (k) => void data.delete(k),
  };
}
const brokenStorage = {
  getItem() {
    throw new Error("сховище вимкнене");
  },
  setItem() {
    throw new Error("сховище вимкнене");
  },
  removeItem() {
    throw new Error("сховище вимкнене");
  },
};

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`ok  ${name}`);
}

await test("код: латиниця, цифри, - та _, 3–20 символів; регістр і пробіли не важливі", () => {
  assert.equal(normalizePartnerCode("MaxGame"), "maxgame");
  assert.equal(normalizePartnerCode("  max_game-7 "), "max_game-7");
  assert.equal(normalizePartnerCode("abc"), "abc");
  assert.equal(normalizePartnerCode("a".repeat(20)), "a".repeat(20));
  for (const bad of [
    "",
    "ab",
    "a".repeat(21),
    "-abc",
    "_abc",
    "макс",
    "max game",
    "max.game",
    "<script>",
    "max/../x",
    null,
    undefined,
    5,
    {},
    ["maxgame"],
  ]) {
    assert.equal(normalizePartnerCode(bad), null, `має відхилити: ${String(bad)}`);
  }
});

await test("код з адреси: поруч з UTM та іншими параметрами, перший ref", () => {
  assert.equal(getRefFromSearch("?ref=MaxGame"), "maxgame");
  assert.equal(getRefFromSearch("?utm_source=instagram&ref=maxgame&color=1047"), "maxgame");
  assert.equal(getRefFromSearch("?ref=maxgame&ref=other"), "maxgame");
  assert.equal(getRefFromSearch(""), null);
  assert.equal(getRefFromSearch("?utm_source=instagram"), null);
  assert.equal(getRefFromSearch("?ref="), null);
  assert.equal(getRefFromSearch("?ref=%3Cscript%3E"), null);
  assert.equal(getRefFromSearch("?referrer=maxgame"), null);
});

await test("перехід запам'ятовується; у сховищі лише код, час і випадковий ідентифікатор", () => {
  const storage = memoryStorage();
  const ref = rememberPartnerRef(storage, "?ref=MaxGame&utm_source=instagram", NOW);
  assert.equal(ref.code, "maxgame");
  assert.equal(ref.at, NOW);
  assert.match(ref.visitorId, /^[A-Za-z0-9_-]{8,64}$/);
  assert.deepEqual(Object.keys(JSON.parse(storage.getItem(PARTNER_REF_STORAGE_KEY))).sort(), [
    "at",
    "code",
    "visitorId",
  ]);
  assert.equal(readActivePartnerCode(storage, NOW), "maxgame");
  // UTM живе в іншій комірці — цю партнерський код не чіпає
  assert.deepEqual([...storage.data.keys()], [PARTNER_REF_STORAGE_KEY]);
});

await test("без коду в адресі збережений перехід не змінюється", () => {
  const storage = memoryStorage();
  rememberPartnerRef(storage, "?ref=maxgame", NOW);
  const before = storage.getItem(PARTNER_REF_STORAGE_KEY);
  assert.equal(rememberPartnerRef(storage, "?utm_source=google", NOW + DAY), null);
  assert.equal(rememberPartnerRef(storage, "", NOW + DAY), null);
  assert.equal(rememberPartnerRef(storage, "?ref=!!", NOW + DAY), null);
  assert.equal(storage.getItem(PARTNER_REF_STORAGE_KEY), before);
  // Реклама після посилання партнера код не скасовує
  assert.equal(readActivePartnerCode(storage, NOW + DAY), "maxgame");
});

await test("останній перехід перемагає, 30 днів рахуються заново, ідентифікатор браузера той самий", () => {
  const storage = memoryStorage();
  const first = rememberPartnerRef(storage, "?ref=maxgame", NOW);
  const second = rememberPartnerRef(storage, "?ref=other_partner", NOW + 10 * DAY);
  assert.equal(second.code, "other_partner");
  assert.equal(second.visitorId, first.visitorId);
  assert.equal(readActivePartnerCode(storage, NOW + 39 * DAY), "other_partner");
  assert.equal(readActivePartnerCode(storage, NOW + 41 * DAY), null);
});

await test("код діє рівно 30 днів, прострочений запис прибирається", () => {
  const storage = memoryStorage();
  rememberPartnerRef(storage, "?ref=maxgame", NOW);
  assert.equal(readActivePartnerCode(storage, NOW + PARTNER_REF_TTL_MS - 1), "maxgame");
  assert.equal(readActivePartnerCode(storage, NOW + PARTNER_REF_TTL_MS), null);
  assert.equal(storage.getItem(PARTNER_REF_STORAGE_KEY), null);
});

await test("після простроченого переходу новий перехід зберігає ідентифікатор браузера", () => {
  const storage = memoryStorage();
  const first = rememberPartnerRef(storage, "?ref=maxgame", NOW);
  const later = rememberPartnerRef(storage, "?ref=maxgame", NOW + 90 * DAY);
  assert.equal(later.visitorId, first.visitorId);
  assert.equal(readActivePartnerCode(storage, NOW + 90 * DAY), "maxgame");
});

await test("зіпсований або підроблений запис у сховищі — коду немає, запис прибирається", () => {
  const visitorId = "visitor-0001";
  for (const value of [
    "не json",
    "null",
    "5",
    "[]",
    "{}",
    JSON.stringify({ code: "maxgame", at: NOW }),
    JSON.stringify({ code: "maxgame", visitorId }),
    JSON.stringify({ code: "MaxGame", at: NOW, visitorId }),
    JSON.stringify({ code: "<script>", at: NOW, visitorId }),
    JSON.stringify({ code: "maxgame", at: "учора", visitorId }),
    JSON.stringify({ code: "maxgame", at: null, visitorId }),
    JSON.stringify({ code: "maxgame", at: NOW, visitorId: "x" }),
    JSON.stringify({ code: "maxgame", at: NOW, visitorId: 12345678 }),
    // годинник перевели: перехід "з майбутнього" не дає вічного коду
    JSON.stringify({ code: "maxgame", at: NOW + 400 * DAY, visitorId }),
  ]) {
    const storage = memoryStorage({ [PARTNER_REF_STORAGE_KEY]: value });
    assert.equal(readActivePartnerCode(storage, NOW), null, value);
    assert.equal(storage.getItem(PARTNER_REF_STORAGE_KEY), null, value);
  }
  assert.equal(parseStoredRef(null), null);
  assert.equal(parseStoredRef(""), null);
});

await test("вимкнене сховище не дає помилки — коду просто немає", () => {
  assert.equal(rememberPartnerRef(brokenStorage, "?ref=maxgame", NOW), null);
  assert.equal(readActivePartnerCode(brokenStorage, NOW), null);
});

await test("сховище переповнене (читати можна, писати ні): перехід не запам'ятовується і не рахується", () => {
  const full = { ...memoryStorage(), setItem() { throw new Error("QuotaExceededError"); } };
  assert.equal(rememberPartnerRef(full, "?ref=maxgame", NOW), null);
  assert.equal(readActivePartnerCode(full, NOW), null);
});

await test("перехід «з майбутнього»: до доби вперед — розбіжність годинників, далі — запис недійсний", () => {
  const record = (at) =>
    memoryStorage({ [PARTNER_REF_STORAGE_KEY]: JSON.stringify({ code: "maxgame", at, visitorId: "visitor-0001" }) });
  assert.equal(readActivePartnerCode(record(NOW + DAY), NOW), "maxgame");
  assert.equal(readActivePartnerCode(record(NOW + DAY + 1), NOW), null);
});

await test("оновлення сторінки чинний код не чіпає, але якщо коду ще немає — запам'ятовує", () => {
  const reload = { onlyIfEmpty: true };
  // стара вкладка з ?ref=a оновилась після переходу за посиланням партнера b
  const storage = memoryStorage();
  rememberPartnerRef(storage, "?ref=partner_b", NOW);
  const before = storage.getItem(PARTNER_REF_STORAGE_KEY);
  assert.equal(rememberPartnerRef(storage, "?ref=partner_a", NOW + DAY, reload), null);
  assert.equal(rememberPartnerRef(storage, "?ref=partner_b", NOW + DAY, reload), null);
  assert.equal(storage.getItem(PARTNER_REF_STORAGE_KEY), before);

  // відвідувач оновив сторінку раніше, ніж перехід встиг зберегтись
  const empty = memoryStorage();
  assert.equal(rememberPartnerRef(empty, "?ref=partner_a", NOW, reload).code, "partner_a");

  // прострочений чи зіпсований запис — те саме, що порожньо
  const expired = memoryStorage();
  rememberPartnerRef(expired, "?ref=partner_b", NOW);
  assert.equal(rememberPartnerRef(expired, "?ref=partner_a", NOW + 31 * DAY, reload).code, "partner_a");
  const broken = memoryStorage({ [PARTNER_REF_STORAGE_KEY]: "не json" });
  assert.equal(rememberPartnerRef(broken, "?ref=partner_a", NOW, reload).code, "partner_a");
});

await test("оновлення сторінки, «назад» і відновлена вкладка — не новий перехід", () => {
  assert.equal(isFreshArrival("navigate"), true);
  assert.equal(isFreshArrival("prerender"), true);
  // старий браузер без Performance API — вважаємо переходом
  assert.equal(isFreshArrival(undefined), true);
  assert.equal(isFreshArrival("reload"), false);
  assert.equal(isFreshArrival("back_forward"), false);
});

await test("лічильник переходів — лише зі справжнього сайту", () => {
  assert.equal(isLiveShopHost("www.kondor.ua"), true);
  assert.equal(isLiveShopHost("kondor.ua"), true);
  for (const host of ["localhost", "kondor-device-frontend.vercel.app", "www.kondor.ua.evil.example", "evil-kondor.ua", ""]) {
    assert.equal(isLiveShopHost(host), false, host);
  }
});

await test("із джерела переходу лишається тільки сайт — без сторінки й параметрів", () => {
  assert.equal(referrerOrigin("https://www.instagram.com/p/XYZ/?igsh=secret"), "https://www.instagram.com");
  assert.equal(referrerOrigin("http://example.com:8080/a?b=c#d"), "http://example.com:8080");
  for (const bad of ["", "не адреса", "javascript:alert(1)", "android-app://com.instagram.android/", "about:blank"]) {
    assert.equal(referrerOrigin(bad), "", bad);
  }
});

await test("у замовлення KeyCRM код іде в поле «Партнёр»; без коду замовлення не змінюється", () => {
  assert.equal(PARTNER_FIELD_UUID, "OR_1001");
  assert.deepEqual(partnerOrderFields("maxgame"), {
    custom_fields: [{ uuid: "OR_1001", value: "maxgame" }],
  });
  assert.deepEqual(partnerOrderFields(null), {});
  assert.deepEqual(partnerOrderFields(""), {});
  const order = { source_id: 2, promocode: null, marketing: { utm_source: "instagram" } };
  assert.deepEqual({ ...order, ...partnerOrderFields(null) }, order);
  assert.deepEqual(
    { ...order, ...partnerOrderFields("maxgame") },
    { ...order, custom_fields: [{ uuid: "OR_1001", value: "maxgame" }] },
  );
});

await test("повтор без коду — лише коли KeyCRM точно відмовила (4xx)", () => {
  for (const status of [400, 401, 403, 404, 409, 422, 429, 499]) {
    assert.equal(isDefiniteRejection(status), true, String(status));
  }
  // немає відповіді, успіх чи помилка сервера — замовлення могло створитись, повторювати не можна
  for (const status of [undefined, 0, 200, 201, 302, 500, 502, 503, 504]) {
    assert.equal(isDefiniteRejection(status), false, String(status));
  }
});

// Імітація CRM: записує, що їй надіслали, і відповідає за сценарієм
function fakeCrm(...answers) {
  const sent = [];
  const send = async (order) => {
    sent.push(order);
    const answer = answers[sent.length - 1];
    if (answer === "ok") return { id: 4428 };
    throw Object.assign(new Error(`CRM: ${answer}`), { status: answer });
  };
  return { sent, send };
}
const statusOf = (error) => error.status;
const ORDER = { source_id: 2, source_uuid: "123456", marketing: { utm_source: "instagram" } };
const WITH_CODE = { ...ORDER, custom_fields: [{ uuid: "OR_1001", value: "maxgame" }] };

await test("замовлення без коду партнера: один запит, такий самий, як до партнерської програми", async () => {
  const crm = fakeCrm("ok");
  assert.deepEqual(await sendOrderWithPartnerCode(ORDER, null, crm.send, statusOf), { id: 4428 });
  assert.deepEqual(crm.sent, [ORDER]);
  assert.equal(crm.sent[0], ORDER);

  // і помилки без коду ніяк не обробляються — як раніше, без повторів
  for (const status of [422, 500, undefined]) {
    const failing = fakeCrm(status, "ok");
    await assert.rejects(sendOrderWithPartnerCode(ORDER, null, failing.send, statusOf));
    assert.equal(failing.sent.length, 1);
  }
});

await test("замовлення з кодом: один запит з полем «Партнёр», решта замовлення без змін", async () => {
  const crm = fakeCrm("ok");
  assert.deepEqual(await sendOrderWithPartnerCode(ORDER, "maxgame", crm.send, statusOf), { id: 4428 });
  assert.deepEqual(crm.sent, [WITH_CODE]);
  assert.deepEqual(ORDER, { source_id: 2, source_uuid: "123456", marketing: { utm_source: "instagram" } });
});

await test("CRM відмовила через код (4xx): замовлення йде ще раз без коду і створюється", async () => {
  for (const status of [400, 422]) {
    const crm = fakeCrm(status, "ok");
    const failures = [];
    const result = await sendOrderWithPartnerCode(ORDER, "maxgame", crm.send, statusOf, (_e, retrying) =>
      failures.push(retrying),
    );
    assert.deepEqual(result, { id: 4428 });
    assert.deepEqual(crm.sent, [WITH_CODE, ORDER]);
    assert.deepEqual(failures, [true]);
  }
});

await test("помилка в службовій позначці не зриває ні повтор, ні саме замовлення", async () => {
  const crm = fakeCrm(422, "ok");
  const boom = () => {
    throw new Error("сховище вимкнене");
  };
  assert.deepEqual(await sendOrderWithPartnerCode(ORDER, "maxgame", crm.send, statusOf, boom), { id: 4428 });
  assert.deepEqual(crm.sent, [WITH_CODE, ORDER]);
});

await test("CRM відмовила двічі: помилка, як і раніше; третього запиту немає", async () => {
  const crm = fakeCrm(422, 422, "ok");
  await assert.rejects(sendOrderWithPartnerCode(ORDER, "maxgame", crm.send, statusOf), /CRM: 422/);
  assert.equal(crm.sent.length, 2);
});

await test("обрив зв'язку чи помилка сервера: повтору немає — замовлення могло створитись, був би дубль", async () => {
  for (const status of [undefined, 500, 502, 504]) {
    const crm = fakeCrm(status, "ok");
    const failures = [];
    await assert.rejects(
      sendOrderWithPartnerCode(ORDER, "maxgame", crm.send, statusOf, (_e, retrying) => failures.push(retrying)),
    );
    assert.equal(crm.sent.length, 1, String(status));
    // але про невдачу повідомлено — щоб наступна спроба покупця пішла без коду
    assert.deepEqual(failures, [false]);
  }
});

await test("повідомлення про перехід: код, ідентифікатор, сторінка, джерело — і більше нічого", () => {
  const ref = { code: "maxgame", at: NOW, visitorId: "visitor-0001" };
  assert.deepEqual(
    JSON.parse(buildClickBody(ref, "/catalog/keyboards", "https://www.instagram.com/p/XYZ/?igsh=secret")),
    {
      code: "maxgame",
      visitorId: "visitor-0001",
      path: "/catalog/keyboards",
      referrer: "https://www.instagram.com",
    },
  );
  assert.equal(JSON.parse(buildClickBody(ref, "/", "")).referrer, "");
});

await test("ідентифікатор браузера випадковий і придатний для сайту партнерів", () => {
  const a = createVisitorId();
  const b = createVisitorId();
  assert.match(a, /^[A-Za-z0-9_-]{8,64}$/);
  assert.notEqual(a, b);
});

// ---- Те саме "як у браузері": window зі сховищами. Ці перевірки останні — позначка невдачі лишається в пам'яті.

await test("у браузері: на сервері, без сховища або зі сховищем, що кидає помилку, — коду немає і помилки немає", () => {
  assert.equal(typeof globalThis.window, "undefined");
  assert.equal(getActivePartnerCode(), null);
  globalThis.window = {};
  assert.equal(getActivePartnerCode(), null);
  globalThis.window = {
    get localStorage() {
      throw new Error("SecurityError");
    },
    get sessionStorage() {
      throw new Error("SecurityError");
    },
  };
  assert.equal(getActivePartnerCode(), null);
  assert.equal(getStoredPartnerCode(), null);
  assert.equal(isPartnerCodeSuspended(), false);
  delete globalThis.window;
  assert.equal(getStoredPartnerCode(), null);
});

await test("у браузері: невдала спроба з кодом — наступна спроба покупця йде без коду, і замовлення проходить", async () => {
  const localStorage = memoryStorage();
  const sessionStorage = memoryStorage();
  globalThis.window = { localStorage, sessionStorage };
  rememberPartnerRef(localStorage, "?ref=maxgame", Date.now());
  assert.equal(getActivePartnerCode(), "maxgame");

  // CRM "падає" на замовленні з кодом (помилка сервера) і приймає замовлення без коду
  const sent = [];
  const send = async (order) => {
    sent.push(order);
    if (order.custom_fields) throw Object.assign(new Error("CRM: 500"), { status: 500 });
    return { id: 4428 };
  };
  const attempt = () =>
    sendOrderWithPartnerCode(ORDER, getActivePartnerCode(), send, statusOf, () => suspendPartnerCode());

  await assert.rejects(attempt(), /CRM: 500/);
  assert.equal(sessionStorage.getItem(PARTNER_SKIP_STORAGE_KEY), "1");
  assert.equal(getActivePartnerCode(), null);
  // а в повідомленні менеджерам код лишається — слід, за яким начислення можна відновити
  assert.equal(getStoredPartnerCode(), "maxgame");
  // покупець натискає "оформити" ще раз
  assert.deepEqual(await attempt(), { id: 4428 });
  assert.deepEqual(sent, [WITH_CODE, ORDER]);
  // сам перехід при цьому не стерто: у новій вкладці код знову спрацює
  assert.equal(readActivePartnerCode(localStorage, Date.now()), "maxgame");

  // позначка тримається і без сховища вкладки — у пам'яті сторінки
  globalThis.window = { localStorage, sessionStorage: brokenStorage };
  assert.equal(getActivePartnerCode(), null);
  delete globalThis.window;
});

console.log(`\n${passed} перевірок пройдено`);
