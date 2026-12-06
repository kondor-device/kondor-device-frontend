import { NextRequest, NextResponse } from "next/server";
import { writeClient } from "@/lib/sanityWriteClient";
import {
  isPartnerPromoAuthorized,
  isPartnerPromoConfigured,
  parsePartnerPromoRequest,
  planPartnerPromo,
  type PromoDoc,
} from "@/lib/partnerPromo";

// Двері для сайту партнерів (Kondor Partners): поставити промокоду партнера знижку 0–10%.
// Відчиняються лише секретом PARTNER_PROMO_SECRET, спільним із сайтом партнерів.
// Правила — у src/lib/partnerPromo.ts.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_CHARS = 1000;
const NO_STORE = { "Cache-Control": "no-store" };

const reply = (body: Record<string, unknown>, status: number) =>
  NextResponse.json(body, { status, headers: NO_STORE });

export async function POST(request: NextRequest) {
  const secret = process.env.PARTNER_PROMO_SECRET;
  if (!isPartnerPromoConfigured(secret)) {
    return reply({ error: "Not configured" }, 503);
  }
  if (!isPartnerPromoAuthorized(request.headers.get("authorization"), secret)) {
    return reply({ error: "Unauthorized" }, 401);
  }

  let body: unknown;
  try {
    const text = await request.text();
    if (text.length > MAX_BODY_CHARS) return reply({ error: "Invalid request" }, 400);
    body = JSON.parse(text);
  } catch {
    return reply({ error: "Invalid request" }, 400);
  }
  const input = parsePartnerPromoRequest(body);
  if (!input) return reply({ error: "Invalid request" }, 400);

  try {
    // "raw" — разом із чернетками: інакше стара знижка повернулася б, коли чернетку опублікують.
    // Читаємо всі промокоди (їх небагато), а потрібні відбирає planPartnerPromo: так знаходиться й код,
    // записаний у CMS із пробілом на кінці, якого запит із точним порівнянням не побачив би.
    const docs = await writeClient.fetch<PromoDoc[]>(
      `*[_type == "promocode"]{_id, promocode, discount}`,
      {},
      { perspective: "raw", cache: "no-store" },
    );
    const plan = planPartnerPromo(input.code, docs);
    // Промокод зі знижкою понад 10% — не партнерський: його не міняємо, щоб не зіпсувати акцію магазину
    if (plan.foreign) return reply({ error: "Conflict" }, 409);

    const transaction = writeClient.transaction();
    if (plan.createId) {
      // createIfNotExists: два одночасні запити не створять два промокоди з одним кодом
      transaction.createIfNotExists({
        _id: plan.createId,
        _type: "promocode",
        promocode: input.code,
        discount: input.discount,
      });
      transaction.patch(plan.createId, (patch) => patch.set({ discount: input.discount }));
    }
    for (const id of plan.patchIds) {
      if (id === plan.createId) continue;
      transaction.patch(id, (patch) => patch.set({ discount: input.discount }));
    }
    await transaction.commit({ visibility: "sync" });

    return reply({ ok: true, created: plan.createId !== null, previous: plan.previous }, 200);
  } catch (error) {
    console.error("[partner-promo] не вдалося змінити знижку промокоду:", error instanceof Error ? error.message : error);
    return reply({ error: "Failed" }, 502);
  }
}
