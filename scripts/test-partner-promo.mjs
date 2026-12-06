/**
 * Перевірка "дверей" для сайту партнерів (src/lib/partnerPromo.ts, /api/partner-promo):
 * хто може змінити знижку промокоду, що саме дозволено і що буде зроблено в Sanity.
 * Нічого нікуди не надсилає й нічого не записує.
 *
 *   node scripts/test-partner-promo.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  PARTNER_PROMO_MAX_DISCOUNT,
  isPartnerPromoAuthorized,
  isPartnerPromoConfigured,
  parsePartnerPromoRequest,
  partnerPromoDocId,
  planPartnerPromo,
} from "../src/lib/partnerPromo.ts";

let passed = 0;
const test = (name, fn) => {
  fn();
  passed += 1;
  console.log(`  ok  ${name}`);
};

const SECRET = "a".repeat(20) + "B".repeat(20);

test("секрет: без нього або з коротким двері зачинені для всіх", () => {
  assert.equal(isPartnerPromoConfigured(undefined), false);
  assert.equal(isPartnerPromoConfigured(""), false);
  assert.equal(isPartnerPromoConfigured("short"), false);
  assert.equal(isPartnerPromoConfigured(SECRET), true);
  for (const secret of [undefined, "", "short"]) {
    assert.equal(isPartnerPromoAuthorized(`Bearer ${secret ?? ""}`, secret), false);
    assert.equal(isPartnerPromoAuthorized("Bearer ", secret), false);
    assert.equal(isPartnerPromoAuthorized(null, secret), false);
  }
});

test("секрет: проходить лише точний збіг у заголовку Bearer", () => {
  assert.equal(isPartnerPromoAuthorized(`Bearer ${SECRET}`, SECRET), true);
  assert.equal(isPartnerPromoAuthorized(null, SECRET), false);
  assert.equal(isPartnerPromoAuthorized("", SECRET), false);
  assert.equal(isPartnerPromoAuthorized(SECRET, SECRET), false);
  assert.equal(isPartnerPromoAuthorized(`bearer ${SECRET}`, SECRET), false);
  assert.equal(isPartnerPromoAuthorized(`Bearer ${SECRET}x`, SECRET), false);
  assert.equal(isPartnerPromoAuthorized(`Bearer ${SECRET.slice(0, -1)}`, SECRET), false);
  assert.equal(isPartnerPromoAuthorized(`Bearer ${SECRET.toLowerCase()}`, SECRET), false);
  assert.equal(isPartnerPromoAuthorized(`Bearer  ${SECRET}`, SECRET), false);
});

test("запит: код партнера приводиться до малих літер, знижка — ціле число 0–10", () => {
  assert.deepEqual(parsePartnerPromoRequest({ code: "MaxGame", discount: 7 }), { code: "maxgame", discount: 7 });
  assert.deepEqual(parsePartnerPromoRequest({ code: " gamer_max-2 ", discount: 0 }), { code: "gamer_max-2", discount: 0 });
  assert.deepEqual(parsePartnerPromoRequest({ code: "abc", discount: PARTNER_PROMO_MAX_DISCOUNT }), { code: "abc", discount: 10 });
  // Зайві поля не заважають і нікуди не потрапляють
  assert.deepEqual(parsePartnerPromoRequest({ code: "abc", discount: 5, _id: "x", promocode: "SALE" }), { code: "abc", discount: 5 });
});

test("запит: усе інше відхиляється", () => {
  const bad = [
    null,
    undefined,
    "abc",
    [],
    [{ code: "abc", discount: 5 }],
    {},
    { code: "abc" },
    { discount: 5 },
    { code: "abc", discount: "5" },
    { code: "abc", discount: 5.5 },
    { code: "abc", discount: -1 },
    { code: "abc", discount: 11 },
    { code: "abc", discount: 100 },
    { code: "abc", discount: Number.NaN },
    { code: "abc", discount: Number.POSITIVE_INFINITY },
    { code: "abc", discount: null },
    { code: "ab", discount: 5 },
    { code: "a".repeat(21), discount: 5 },
    { code: "_abc", discount: 5 },
    { code: "-abc", discount: 5 },
    { code: "макс", discount: 5 },
    { code: "max game", discount: 5 },
    { code: 'abc" || true || "', discount: 5 },
    { code: "abc*", discount: 5 },
    { code: "abc.def", discount: 5 },
    { code: 12345, discount: 5 },
    { code: ["abc"], discount: 5 },
  ];
  for (const body of bad) assert.equal(parsePartnerPromoRequest(body), null, JSON.stringify(body));
});

test("план: промокоду ще немає — створюється один, з номером без крапок", () => {
  const plan = planPartnerPromo("maxgame", []);
  assert.deepEqual(plan, { patchIds: [], createId: "partner-promo-maxgame", previous: null, foreign: false });
  assert.equal(partnerPromoDocId("gamer_max-2").includes("."), false);
});

test("план: усі написання одного коду отримують одну знижку; попередня — найбільша з них", () => {
  const plan = planPartnerPromo("ximik", [
    { _id: "a", promocode: "Ximik", discount: 5 },
    { _id: "b", promocode: "ximik", discount: 7 },
    { _id: "c", promocode: "XIMIK", discount: 5 },
  ]);
  assert.deepEqual(plan, { patchIds: ["a", "b", "c"], createId: null, previous: 7, foreign: false });
});

test("план: чернетка виправляється разом з опублікованим, але попередню знижку не визначає", () => {
  const plan = planPartnerPromo("ximik", [
    { _id: "a", promocode: "Ximik", discount: 5 },
    { _id: "drafts.a", promocode: "Ximik", discount: 50 },
  ]);
  assert.deepEqual(plan, { patchIds: ["a", "drafts.a"], createId: null, previous: 5, foreign: false });
});

test("план: є лише чернетка — покупці промокоду не мали, тож він створюється", () => {
  const plan = planPartnerPromo("ximik", [{ _id: "drafts.a", promocode: "ximik", discount: 5 }]);
  assert.deepEqual(plan, { patchIds: ["drafts.a"], createId: "partner-promo-ximik", previous: null, foreign: false });
});

test("план: чужі промокоди не зачіпаються, навіть якщо потрапили в список", () => {
  const plan = planPartnerPromo("ximik", [
    { _id: "a", promocode: "ximik2", discount: 5 },
    { _id: "b", promocode: "SALE10", discount: 10 },
    { _id: "c", promocode: null, discount: 10 },
    { _id: "d", promocode: " Ximik ", discount: 3 },
  ]);
  assert.deepEqual(plan, { patchIds: ["d"], createId: null, previous: 3, foreign: false });
});

test("план: промокод без знижки в CMS — попередня знижка 0", () => {
  const plan = planPartnerPromo("ximik", [{ _id: "a", promocode: "ximik", discount: null }]);
  assert.deepEqual(plan, { patchIds: ["a"], createId: null, previous: 0, foreign: false });
});

test("план: промокод зі знижкою понад 10% — не партнерський, його не чіпаємо", () => {
  assert.equal(planPartnerPromo("sale30", [{ _id: "a", promocode: "SALE30", discount: 30 }]).foreign, true);
  assert.equal(planPartnerPromo("ximik", [{ _id: "a", promocode: "ximik", discount: 10 }]).foreign, false);
  // Одне з написань має більшу знижку — не чіпаємо жодного
  assert.equal(
    planPartnerPromo("ximik", [
      { _id: "a", promocode: "ximik", discount: 5 },
      { _id: "b", promocode: "Ximik ", discount: 15 },
    ]).foreign,
    true,
  );
  // Велика знижка лише в чернетці покупцям не діє — це ще не акція
  assert.equal(
    planPartnerPromo("ximik", [
      { _id: "a", promocode: "ximik", discount: 5 },
      { _id: "drafts.a", promocode: "ximik", discount: 50 },
    ]).foreign,
    false,
  );
});

// Маршрут і сторінки магазину: те, що не можна перевірити без мережі, перевіряємо хоча б за текстом.
const route = readFileSync(new URL("../src/app/api/partner-promo/route.ts", import.meta.url), "utf8");
const queries = readFileSync(new URL("../src/lib/queries.ts", import.meta.url), "utf8");
const submit = readFileSync(new URL("../src/utils/handleSubmitForm.ts", import.meta.url), "utf8");

test("маршрут: спершу секрет, потім усе інше; у Sanity змінюється лише поле знижки", () => {
  const auth = route.indexOf("isPartnerPromoAuthorized(");
  const read = route.indexOf("request.text()");
  const write = route.indexOf("writeClient.");
  assert.ok(auth > 0 && read > auth && write > read, "порядок перевірок");
  // Відмова для непартнерського промокоду — до будь-якого запису
  const refuse = route.indexOf("plan.foreign");
  assert.ok(refuse > 0 && refuse < route.indexOf("writeClient.transaction()"), "відмова до запису");
  const sets = route.match(/patch\.set\(\{[^}]*\}\)/g) ?? [];
  assert.ok(sets.length >= 2);
  for (const set of sets) assert.equal(set, "patch.set({ discount: input.discount })");
  assert.ok(!/\.delete\(|createOrReplace|\.unset\(/.test(route), "нічого не видаляє й не перезаписує");
  assert.ok(!/export async function (GET|PUT|DELETE|PATCH)/.test(route), "лише POST");
});

test("магазин шукає промокод без урахування регістру й не падає, якщо його вже немає", () => {
  assert.ok(queries.includes('lower(promocode) == lower($code)'));
  assert.ok(!queries.includes('&& promocode == $code]'));
  assert.ok(!submit.includes("allPromocodes[0]"), "звернення до першого промокоду лише через ?.");
  assert.ok(submit.includes("allPromocodes?.[0]"));
});

console.log(`\n${passed} перевірок пройдено`);
