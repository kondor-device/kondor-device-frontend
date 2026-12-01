// Telegram Ads pixel. It runs on its own, next to Google Tag Manager: GTM and the pixels
// inside it (Meta and others) are not touched. The ids come from the Telegram Ads cabinet
// ("Налаштування Pixel"); they are public, like any pixel id.
export const TELEGRAM_PIXEL_ID = "43dRPMde";

const TELEGRAM_PIXEL_EVENTS = {
  addToCart: "43dRPMde-oaSiq6s3",
  initiateCheckout: "43dRPMde-MxBG8A0O",
  purchase: "43dRPMde-WyEFOohn",
} as const;

// Only the live shop counts: test builds, localhost and *.vercel.app previews must not send
// visits or conversions to the ad cabinet. Without the pixel, trackTelegramPixel does nothing.
const LIVE_HOSTNAME = "www.kondor.ua";

// Base code from the cabinet: defines window.tgp at once (calls wait in a queue) and loads
// https://telegram.org/js/pixel.js in the background.
export const TELEGRAM_PIXEL_SCRIPT = `if(location.hostname==='${LIVE_HOSTNAME}'){(function(t,l,g,r,m){t[g]||(g=t[g]=function(){g.run?g.run.apply(g,arguments):g.queue.push(arguments)},g.queue=[],t=l.createElement(r),t.async=!0,t.src=m,l=l.getElementsByTagName(r)[0],l.parentNode.insertBefore(t,l))})(window,document,'tgp','script','https://telegram.org/js/pixel.js');tgp('init','${TELEGRAM_PIXEL_ID}');}`;

declare global {
  interface Window {
    tgp?: (...args: unknown[]) => void;
  }
}

/** Sends a conversion to Telegram Ads. Never throws: a blocked or missing pixel must not break the cart or the order. */
export function trackTelegramPixel(event: keyof typeof TELEGRAM_PIXEL_EVENTS) {
  try {
    if (typeof window !== "undefined" && typeof window.tgp === "function") {
      window.tgp("event", TELEGRAM_PIXEL_EVENTS[event]);
    }
  } catch {
    // Ad blockers and network errors are fine to ignore here
  }
}
