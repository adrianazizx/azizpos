/** Cart and payment shapes shared by the renderer (types) and the main process (validation). */
import { z } from 'zod';

export const currencySchema = z.enum(['USD', 'SYP']);

export const discountSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('percent'), bps: z.number().int().min(0).max(10_000) }),
  z.object({ kind: z.literal('amount'), minor: z.number().int().nonnegative() }),
]);

export const cartLineSchema = z.object({
  itemId: z.string().min(1),
  unitId: z.string().min(1),
  qtyE3: z.number().int().positive(),
  /** Manual unit price in the document currency (needs sale.price_override). */
  priceOverrideE4: z.number().int().nonnegative().nullable().optional(),
  discount: discountSchema.nullable().optional(),
  /** Batch to sell from (batch-tracked items). Empty: the first batch to expire (FEFO). */
  batchNo: z.string().trim().max(60).nullable().optional(),
  /** Serial numbers sold on this line (serial-tracked items): one per piece. */
  serials: z.array(z.string().max(80)).max(1000).nullable().optional(),
});

export const cartSchema = z.object({
  draftId: z.string().nullable().optional(),
  currency: currencySchema,
  partyId: z.string().nullable().optional(),
  priceLevelId: z.string().nullable().optional(),
  lines: z.array(cartLineSchema).max(500),
  discount: discountSchema.nullable().optional(),
  notes: z.string().max(1000).nullable().optional(),
});
export type Cart = z.infer<typeof cartSchema>;
export type CartLine = z.infer<typeof cartLineSchema>;

export const paymentSchema = z.object({
  tenders: z.array(z.object({ currency: currencySchema, minor: z.number().int().nonnegative() })).max(10),
  changeCurrency: currencySchema,
  /** Leave the unpaid balance on the customer's account (in USD). */
  credit: z.boolean().default(false),
});
export type Payment = z.infer<typeof paymentSchema>;

export const returnSchema = z.object({
  originalId: z.string().min(1),
  /** `serials`: which of the line's serial numbers come back (lines sold with serials). */
  lines: z.array(z.object({ originalLineId: z.string().min(1), qtyE3: z.number().int().positive(), serials: z.array(z.string().max(80)).max(1000).nullable().optional() })).min(1),
  /** Refund in cash (tenders = what the shop pays out) or to the customer's account. */
  refund: z.object({
    tenders: z.array(z.object({ currency: currencySchema, minor: z.number().int().nonnegative() })).max(10),
    changeCurrency: currencySchema,
    toAccount: z.boolean().default(false),
  }),
  reason: z.string().max(500).nullable().optional(),
});
export type ReturnInput = z.infer<typeof returnSchema>;

/** Lines to check against cost (DECISIONS T62): a price the cashier is typing, or the cart's changed lines. */
export const priceCheckSchema = z.object({
  currency: currencySchema,
  lines: z
    .array(
      z.object({
        itemId: z.string().min(1),
        unitId: z.string().min(1),
        qtyE3: z.number().int().positive(),
        /** Unit price in the document currency, before the line discount. */
        unitPriceE4: z.number().int().nonnegative(),
        discount: discountSchema.nullable().optional(),
      }),
    )
    .max(500),
});
export type PriceCheckInput = z.infer<typeof priceCheckSchema>;
