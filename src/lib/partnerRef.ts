// Партнерська програма Kondor Partners: відвідувач приходить за посиланням партнера (?ref=код),
// магазин пам'ятає код 30 днів і дописує його в замовлення KeyCRM (поле "Партнёр").
//
// Головне правило: партнерський код ніколи не має заважати замовленню. Усе тут мовчки повертає
// "коду немає", якщо щось пішло не так, — тоді замовлення йде так само, як до партнерської програми.
//
// Файл без залежностей, щоб його можна було перевірити окремо: node scripts/test-partner-ref.mjs

/** Системне ім'я поля "Партнёр" у замовленні KeyCRM (Налаштування → Додатково → Користувацькі поля). */
export const PARTNER_FIELD_UUID = "OR_1001";

/** Скільки діє перехід за посиланням партнера. */
export const PARTNER_REF_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export const PARTNER_REF_STORAGE_KEY = "kondor-partner-ref";

/** Позначка "у цій вкладці замовлення з кодом партнера не вдалося — далі надсилати без коду". */
export const PARTNER_SKIP_STORAGE_KEY = "kondor-partner-ref-skip";

/** Справжні адреси магазину: лише з них повідомляємо сайт партнерів про перехід. */
const LIVE_HOSTNAMES = new Set(["www.kondor.ua", "kondor.ua"]);

/** Куди магазин повідомляє про перехід (лише лічильник для статистики партнера). */
export const PARTNER_CLICK_URL = "https://kondor-partners.vercel.app/api/click";

const DAY_MS = 24 * 60 * 60 * 1000;
const CODE_RE = /^[a-z0-9][a-z0-9_-]{2,19}$/;
const VISITOR_RE = /^[A-Za-z0-9_-]{8,64}$/;

export type StoredPartnerRef = {
  code: string;
  /** Коли був перехід, мілісекунди. */
  at: number;
  /** Випадковий ідентифікатор браузера — щоб повторні переходи не рахувались як нові. Особистих даних не містить. */
  visitorId: string;
};

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** Код партнера в тому ж вигляді, що й на сайті партнерів: латиниця, цифри, "-" та "_", 3–20 символів. */
export function normalizePartnerCode(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const code = raw.trim().toLowerCase();
  return CODE_RE.test(code) ? code : null;
}

/** Код із рядка параметрів адреси ("?ref=maxgame&utm_source=…"). */
export function getRefFromSearch(search: string): string | null {
  try {
    return normalizePartnerCode(new URLSearchParams(search).get("ref"));
  } catch {
    return null;
  }
}

/** Розбирає збережений запис. Зіпсований запис — null. Строк дії тут не перевіряється. */
export function parseStoredRef(json: string | null): StoredPartnerRef | null {
  if (!json) return null;
  try {
    const raw: unknown = JSON.parse(json);
    if (typeof raw !== "object" || raw === null) return null;
    const { code, at, visitorId } = raw as Record<string, unknown>;
    const normalized = normalizePartnerCode(code);
    if (!normalized || normalized !== code) return null;
    if (typeof at !== "number" || !Number.isFinite(at)) return null;
    if (typeof visitorId !== "string" || !VISITOR_RE.test(visitorId)) return null;
    return { code: normalized, at, visitorId };
  } catch {
    return null;
  }
}

/** Чи діє ще перехід: не старший за 30 днів і не "з майбутнього" (переведений годинник). */
export function isRefActive(ref: StoredPartnerRef, nowMs: number): boolean {
  return nowMs - ref.at < PARTNER_REF_TTL_MS && ref.at <= nowMs + DAY_MS;
}

export function createVisitorId(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
  } catch {
    // старий браузер — нижче запасний варіант
  }
  let id = "";
  while (id.length < 24) id += Math.random().toString(36).slice(2);
  return id.slice(0, 24);
}

/**
 * Запам'ятовує перехід за посиланням партнера. Останній перехід перемагає: новий код замінює старий
 * і 30 днів рахуються заново. Ідентифікатор браузера зберігається той самий.
 * Повертає збережений запис або null, якщо коду в адресі немає чи сховище недоступне.
 *
 * onlyIfEmpty — для оновлення сторінки й повернення "назад": це не новий перехід, тому чинний код
 * не чіпаємо; але якщо коду ще немає (відвідувач оновив сторінку раніше, ніж перехід встиг
 * зберегтись), запам'ятовуємо.
 */
export function rememberPartnerRef(
  storage: StorageLike,
  search: string,
  nowMs: number,
  options?: { onlyIfEmpty?: boolean },
): StoredPartnerRef | null {
  try {
    const code = getRefFromSearch(search);
    if (!code) return null;
    const previous = parseStoredRef(storage.getItem(PARTNER_REF_STORAGE_KEY));
    if (options?.onlyIfEmpty && previous && isRefActive(previous, nowMs)) return null;
    const ref: StoredPartnerRef = {
      code,
      at: nowMs,
      visitorId: previous?.visitorId ?? createVisitorId(),
    };
    storage.setItem(PARTNER_REF_STORAGE_KEY, JSON.stringify(ref));
    return ref;
  } catch {
    return null;
  }
}

/** Код партнера, який діє зараз, або null. Прострочений чи зіпсований запис прибирає. */
export function readActivePartnerCode(storage: StorageLike, nowMs: number): string | null {
  try {
    const json = storage.getItem(PARTNER_REF_STORAGE_KEY);
    if (!json) return null;
    const ref = parseStoredRef(json);
    if (ref && isRefActive(ref, nowMs)) return ref.code;
    storage.removeItem(PARTNER_REF_STORAGE_KEY);
    return null;
  } catch {
    return null;
  }
}

let suspendedInMemory = false;

/**
 * Після невдалої спроби надіслати замовлення з кодом партнера наступні спроби в цій вкладці йдуть
 * без коду. Інакше покупець, у якого замовлення з кодом чомусь не проходить, не зміг би оформити
 * його й з другої спроби — хоча без коду воно пройшло б.
 */
export function suspendPartnerCode(): void {
  suspendedInMemory = true;
  try {
    window.sessionStorage.setItem(PARTNER_SKIP_STORAGE_KEY, "1");
  } catch {
    // сховище вимкнене — лишається позначка в пам'яті сторінки
  }
}

export function isPartnerCodeSuspended(): boolean {
  if (suspendedInMemory) return true;
  try {
    return window.sessionStorage.getItem(PARTNER_SKIP_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

/**
 * Код партнера, за посиланням якого прийшов відвідувач, — для повідомлення менеджерам. На відміну від
 * getActivePartnerCode, не зважає на позначку невдалої спроби: якщо замовлення зрештою пішло в CRM
 * без коду, у повідомленні лишається слід, за яким начислення можна відновити вручну.
 */
export function getStoredPartnerCode(): string | null {
  try {
    if (typeof window === "undefined") return null;
    return readActivePartnerCode(window.localStorage, Date.now());
  } catch {
    return null;
  }
}

/** Код партнера для замовлення в браузері. На сервері, при вимкненому сховищі чи після невдалої спроби — null. */
export function getActivePartnerCode(): string | null {
  try {
    if (typeof window === "undefined") return null;
    if (isPartnerCodeSuspended()) return null;
    return readActivePartnerCode(window.localStorage, Date.now());
  } catch {
    return null;
  }
}

/**
 * Чи це справжній новий прихід на сайт. Оновлення сторінки, повернення "назад" чи відновлена
 * браузером вкладка — не новий перехід: інакше стара вкладка з ?ref= могла б перебити пізніший
 * перехід за посиланням іншого партнера. type — тип навігації з Performance API.
 */
export function isFreshArrival(navigationType: string | undefined): boolean {
  return navigationType !== "reload" && navigationType !== "back_forward";
}

export function isLiveShopHost(hostname: string): boolean {
  return LIVE_HOSTNAMES.has(hostname);
}

/** З адреси, звідки прийшов відвідувач, лишаємо тільки сайт (https://www.instagram.com) — без сторінки й параметрів. */
export function referrerOrigin(referrer: string): string {
  try {
    const url = new URL(referrer);
    return url.protocol === "https:" || url.protocol === "http:" ? url.origin : "";
  } catch {
    return "";
  }
}

/** Частина замовлення KeyCRM з кодом партнера. Без коду — порожньо, замовлення не змінюється. */
export function partnerOrderFields(
  code: string | null,
): { custom_fields?: { uuid: string; value: string }[] } {
  return code ? { custom_fields: [{ uuid: PARTNER_FIELD_UUID, value: code }] } : {};
}

/**
 * Чи KeyCRM точно НЕ створила замовлення: вона відповіла відмовою (4xx).
 * Лише тоді замовлення можна надіслати ще раз без коду партнера. Якщо відповіді не було
 * (обрив, тайм-аут) або помилка сервера (5xx) — замовлення могло створитись, повтор дав би дубль.
 */
export function isDefiniteRejection(status: number | undefined): boolean {
  return typeof status === "number" && status >= 400 && status < 500;
}

/**
 * Надсилає замовлення в CRM з кодом партнера так, щоб код не міг зірвати замовлення.
 * - Без коду: один запит, точнісінько як до партнерської програми.
 * - З кодом: якщо CRM відповіла відмовою (4xx), замовлення точно не створене — надсилаємо його
 *   ще раз уже без коду. Будь-яку іншу помилку віддаємо далі без повтору (див. isDefiniteRejection).
 * - Про будь-яку невдачу спроби з кодом повідомляє onCodeFailure (retrying — чи буде повтор без коду),
 *   щоб наступні спроби покупця йшли без коду.
 */
export async function sendOrderWithPartnerCode<T extends object, R>(
  order: T,
  code: string | null,
  send: (order: T) => Promise<R>,
  statusOf: (error: unknown) => number | undefined,
  onCodeFailure?: (error: unknown, retrying: boolean) => void,
): Promise<R> {
  if (!code) return send(order);
  try {
    return await send({ ...order, ...partnerOrderFields(code) });
  } catch (error: unknown) {
    const retrying = isDefiniteRejection(statusOf(error));
    try {
      onCodeFailure?.(error, retrying);
    } catch {
      // службова позначка не має заважати замовленню
    }
    if (!retrying) throw error;
    return send(order);
  }
}

/** Тіло повідомлення про перехід для сайту партнерів: код, ідентифікатор браузера, сторінка входу, сайт-джерело. */
export function buildClickBody(ref: StoredPartnerRef, path: string, referrer: string): string {
  return JSON.stringify({
    code: ref.code,
    visitorId: ref.visitorId,
    path,
    referrer: referrerOrigin(referrer),
  });
}
