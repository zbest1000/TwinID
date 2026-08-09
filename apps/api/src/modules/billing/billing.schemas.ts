import { z } from 'zod';

/**
 * Billing wire contracts (#16). Stripe is stubbed in MVP — these schemas describe
 * the thin request bodies our own UI sends. Real Stripe Checkout/Portal would add
 * a few optional fields (e.g. returnUrl) without changing the shape meaningfully.
 */

// Checkout has no required fields today (plan is fixed to the single Pro tier).
// A nullable optional keeps the data class non-empty and leaves room for a future
// promo/coupon code without a breaking change.
export const startCheckoutSchema = z.object({
  promoCode: z.string().trim().min(1).max(64).optional(),
});

export type StartCheckoutInput = z.infer<typeof startCheckoutSchema>;
