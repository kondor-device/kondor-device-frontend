// Знижка промокоду партнера (Kondor Partners).
//
// Партнер у своєму кабінеті обирає, яку знижку дає покупцям його промокод: від 0 до 10%.
// Сайт партнерів сам у Sanity не пише — він просить про це магазин через /api/partner-promo,
// і ці "двері" вміють лише одне: поставити промокоду з кодом партнера знижку 0–10%
// (а якщо такого промокоду ще немає — створити його). Нічого іншого через них зробити не можна.
//
// Тут лише правила без звернень до мережі — їх перевіряє scripts/test-partner-promo.mjs.
import { createHash, timingSafeEqual } from "node:crypto";

/** Більшу знижку через ці двері поставити не можна. */
export const PARTNER_PROMO_MAX_DISCOUNT = 10;
/** Коротший секрет вважаємо не заданим. */
export const PARTNER_PROMO_MIN_SECRET_LENGTH = 32;

// Такий самий вигляд має код партнера на сайті партнерів: латиниця, цифри, "_" і "-", 3–20 знаків.
const CODE_PATTERN = /^[a-z0-9][a-z0-9_-]{2,19}$/;

const digest = (value: string) => createHash("sha256").update(value).digest();

/** Чи задано секрет на сервері. */
export function isPartnerPromoConfigured(secret: string | undefined): secret is string {
  return typeof secret === "string" && secret.length >= PARTNER_PROMO_MIN_SECRET_LENGTH;
}

/** Перевіряє заголовок "Authorization: Bearer <секрет>". Порівняння не видає довжину й вміст секрету. */
export function isPartnerPromoAuthorized(header: string | null, secret: string | undefined): boolean {
  if (!isPartnerPromoConfigured(secret) || !header) return false;
  const match = /^Bearer (.+)$/.exec(header);
  if (!match) return false;
  return timingSafeEqual(digest(match[1]), digest(secret));
}

export interface PartnerPromoRequest {
  /** Код партнера малими літерами. */
  code: string;
  /** Знижка у відсотках, ціле число 0–10. */
  discount: number;
}

/** Розбирає запит. Усе, що не "код партнера + ціла знижка 0–10", — null. */
export function parsePartnerPromoRequest(body: unknown): PartnerPromoRequest | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const { code, discount } = body as Record<string, unknown>;
  if (typeof code !== "string") return null;
  const normalized = code.trim().toLowerCase();
  if (!CODE_PATTERN.test(normalized)) return null;
  if (typeof discount !== "number" || !Number.isInteger(discount)) return null;
  if (discount < 0 || discount > PARTNER_PROMO_MAX_DISCOUNT) return null;
  return { code: normalized, discount };
}

export interface PromoDoc {
  _id: string;
  promocode: string;
  discount: number | null;
}

/** Чернетки й версії Sanity: покупець їх не бачить, але знижку в них теж треба виправити. */
const isUnpublished = (id: string) => id.startsWith("drafts.") || id.startsWith("versions.");

/** Номер документа для промокоду, який створюємо самі. Без крапок: документи з крапкою в номері не публічні. */
export const partnerPromoDocId = (code: string) => `partner-promo-${code}`;

export interface PartnerPromoPlan {
  /** Документи, у яких треба поставити нову знижку (усі написання коду, разом із чернетками). */
  patchIds: string[];
  /** Якщо опублікованого промокоду немає — його треба створити з цим номером. */
  createId: string | null;
  /** Найбільша знижка, яку покупці мали за цим кодом досі; null — промокоду не було. */
  previous: number | null;
  /**
   * true — за цим кодом уже є промокод зі знижкою, більшою за дозволену для партнерів. Це не партнерський промокод
   * (акція магазину чи окрема домовленість), і через ці двері його не чіпаємо.
   */
  foreign: boolean;
}

/**
 * Що зробити в Sanity. docs — промокоди магазину (можна всі: зайві відсіюються тут, без урахування регістру
 * й пробілів по краях). У магазині код не залежить від регістру, тож усі написання ("Ximik", "ximik", "XIMIK")
 * отримують одну знижку.
 */
export function planPartnerPromo(code: string, docs: PromoDoc[]): PartnerPromoPlan {
  const same = docs.filter((doc) => typeof doc.promocode === "string" && doc.promocode.trim().toLowerCase() === code);
  const published = same.filter((doc) => !isUnpublished(doc._id));
  const discounts = published
    .map((doc) => doc.discount)
    .filter((value): value is number => typeof value === "number" && Number.isFinite(value));
  const previous = published.length === 0 ? null : discounts.length ? Math.max(...discounts) : 0;
  return {
    patchIds: same.map((doc) => doc._id),
    createId: published.length === 0 ? partnerPromoDocId(code) : null,
    previous,
    foreign: previous !== null && previous > PARTNER_PROMO_MAX_DISCOUNT,
  };
}
