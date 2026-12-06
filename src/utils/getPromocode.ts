import { fetchSanityData } from "./fetchSanityData";

export async function getPromocode(query: string, code: string) {
  // Пробіли на початку й у кінці — не частина промокоду (часто потрапляють при копіюванні)
  return fetchSanityData(query, { code: code.trim() });
}
