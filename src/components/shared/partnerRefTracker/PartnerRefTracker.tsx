"use client";
import { useEffect } from "react";
import {
  PARTNER_CLICK_URL,
  buildClickBody,
  isFreshArrival,
  isLiveShopHost,
  rememberPartnerRef,
} from "@/lib/partnerRef";

// Один раз на завантаження сторінки: перемикання мови чи повторний запуск ефекту не має
// рахуватись як ще один перехід.
let handledInThisDocument = false;

/**
 * Партнерська програма: якщо відвідувач прийшов за посиланням партнера (?ref=код),
 * запам'ятовує код на 30 днів і повідомляє сайт партнерів про перехід (лічильник для статистики).
 * Нічого не рендерить і ніколи не заважає сторінці: будь-яка помилка тут мовчки ігнорується.
 */
export default function PartnerRefTracker() {
  useEffect(() => {
    try {
      if (handledInThisDocument) return;
      handledInThisDocument = true;

      // Сторінку магазину вбудували в чужий сайт — такий "перехід" не рахуємо
      if (window.top !== window.self) return;

      // Оновлення сторінки, "назад" чи відновлена вкладка — не новий перехід: чинний код не чіпаємо
      const navigation =
        typeof performance !== "undefined" &&
        typeof performance.getEntriesByType === "function"
          ? (performance.getEntriesByType("navigation")[0] as
              | PerformanceNavigationTiming
              | undefined)
          : undefined;

      const ref = rememberPartnerRef(
        window.localStorage,
        window.location.search,
        Date.now(),
        { onlyIfEmpty: !isFreshArrival(navigation?.type) },
      );
      if (!ref) return;

      // Лічильник переходів — тільки зі справжнього сайту (не з тестових адрес)
      if (!isLiveShopHost(window.location.hostname)) return;

      // Без заголовка Content-Type: application/json — так браузер не робить попередній запит (preflight)
      fetch(PARTNER_CLICK_URL, {
        method: "POST",
        body: buildClickBody(ref, window.location.pathname, document.referrer),
        keepalive: true,
        credentials: "omit",
      }).catch(() => {});
    } catch {
      // сховище вимкнене або старий браузер — партнерський код просто не запам'ятається
    }
  }, []);

  return null;
}
