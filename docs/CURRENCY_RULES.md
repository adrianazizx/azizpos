# Currency rules (plain language)

This page explains how AzizPOS handles dollars and Syrian pounds. Every rule here is
enforced by code in `packages/core/src/money` and checked by tests. If a rule here is
wrong for the shop, tell us before relying on it.

## 1. How amounts are stored

- **Dollars** are stored as whole **cents**. $12.34 is stored as 1234.
- **Syrian pounds** are stored as whole **old pounds**. One new pound is 100 old pounds,
  so 288.00 new pounds is stored as 28,800.
- Because of this, switching the screen between **new pounds** (the default) and
  **old pounds** never changes or loses anything. Typing `28,800` in old-pound mode and
  `288` in new-pound mode store exactly the same number.
- Unit prices and costs keep **two more decimals** than money (e.g. an average cost of
  $2.3333). Totals are rounded to the cent / old pound.
- Quantities keep three decimals (0.250 kg is allowed later for scales).
- Nothing in the money code ever uses floating-point numbers.

## 2. The exchange rate

- The rate is **new pounds per 1 dollar**, typed by hand by someone allowed to set it,
  for example `115` or `115.25`. It is stored to 4 decimals.
- Changing the rate never changes old documents. Each posted document keeps the rate it
  used and the dollar value of every amount on it.
- Only one rate is used (buy/sell two-rate mode is postponed).

## 3. Prices and invoices

- Items are priced in **dollars**.
- An invoice is in **dollars** by default. The screen and the receipt also show the total
  in pounds at the current rate.
- When an item's dollar price is shown in pounds, it is rounded to **1.00 new pound**
  (nearest). Example **E1**: $2.50 at 115 = 287.50 → **288.00** (28,800 old pounds).
- The cashier can switch a whole invoice to pounds. Each dollar price is then converted
  and rounded to 1.00 pound, and the pound total is rounded to the cash step (below).
- Discounts (per line or on the whole invoice, percent or amount) are worked out on the
  exact amounts. An invoice discount is spread over the lines so that per-item profit
  reports add up exactly.
- Tax: prices include tax. Every item's tax rate is 0 unless set.

## 4. Taking payment

- One invoice can be paid with **dollars and pounds together**. Change can be given in
  either currency.
- **Cash rounding**: pound amounts handed over or given as change are rounded to
  **10.00 new pounds**, to the nearest. Dollar cash is not rounded (1 cent).
- An invoice counts as **paid** when what is still owed rounds to zero in pounds.
- The small difference created by cash rounding is recorded on the invoice and posted to
  the **Rounding Differences** account. Nobody has to fix it by hand.

**E2** (a 1,150.00-pound total at 115): the customer pays $5.00 (worth 575.00) and
600.00 pounds. Change is **25.00** pounds. In dollars: +5.00, +5.22, −0.22 = 10.00, the
invoice's exact value.
*With the shop's 10.00-pound cash step the change becomes 30.00, and 5.00 pounds is
recorded as a rounding loss.*

**USD invoice paid in pounds**: $10.03 at 115 = 1,153.45 pounds. With the 10-pound step
the customer pays **1,150.00**. The 3.45 pounds ($0.03) goes to Rounding Differences.

## 5. Customer debts (credit sales)

- **All customer debts are kept in dollars.** If part of an invoice is left unpaid, that
  part is converted to dollars at the sale day's rate and added to the customer's dollar
  balance.
- When the customer later pays in pounds, the payment is converted at **that day's**
  rate. There is no exchange difference, because the debt was in dollars all along.

- **Returns against a credit invoice** (DECISIONS T50): the cash handed back is at most what the
  customer paid on that invoice, less cash already refunded by its earlier returns; the rest comes
  off the dollar balance. "Paid" is counted in the invoice currency, each payment at its own day's
  rate (a dollar invoice uses the stored dollar equivalents); the cash handed back is valued at the
  return day's rate.

**E4**: a $10.00 debt paid when the rate is 125 needs **1,250.00** pounds.

**Return example**: a $54.00 invoice, $20.00 paid and $34.00 on account. Returning one $27.00 item
gives back at most $20.00 (for example 2,300.00 pounds at 115) and takes $7.00 off the balance.
Returning the second item gives back no cash: all $27.00 comes off the balance.

**E3 (changed by the owner's decision)**: the spec's example was a 1,150.00-pound credit
sale at 115, paid with 1,150.00 pounds when the rate is 125. Kept in pounds, that
payment is worth only $9.20, a **$0.80 loss**. Under the shop's rule the sale becomes a
**$10.00 debt** instead, and the customer must pay 1,250.00 pounds. The pound version of
E3 still applies to anything kept in pounds, such as an amount owed to a supplier in
pounds.

## 6. Exchange differences

- **Realised**: when a balance kept in pounds is paid at a different rate from the one it
  was recorded at (e.g. a supplier invoice in pounds), the dollar difference is a gain or
  loss on the day of payment. Partial payments release the recorded dollar value
  proportionally.
- **Unrealised**: pounds in the drawer or safe lose dollar value when the rate rises.
  **E5**: 230,000.00 pounds was worth $2,000.00 at 115 and is worth **$1,840.00** at
  125, an unrealised loss of **$160.00**. It is shown in reports. It is only posted to
  the books when someone chooses "post revaluation" at period end.

## 7. Price impact (items priced in pounds)

This only matters for items you choose to price in pounds.
**E6**: cost $2.00, fixed price 288.00 pounds. At 115 the margin is $0.50; at 125 it is
**$0.30** (15.2% of cost). The shop flags items whose margin falls below **10% of cost**,
so E6 is **not** flagged at 10%. It would be flagged with a 20% threshold.

## 8. Stock cost

- Cost is a **weighted average in dollars**. The system keeps each item's total stock
  value and quantity, so the stock report always equals the Inventory account.
- A purchase in pounds is converted to dollars at the purchase invoice's rate.
  **E7**: 10 on hand at $2.00 + 10 bought for 2,760.00 pounds at 115 ($24.00) → average
  **$2.20**.
- Selling more than is on hand is allowed (offline tills). The missing units are costed
  at the last average. When stock arrives, the difference is corrected in Cost of Goods
  Sold.
- For pricing, the **last cost** is shown beside the average (DECISIONS T51): what one
  piece cost on the newest purchase invoice, in dollars at that invoice's rate, after
  discounts and free pieces. Example: 2 bought at $5.00, then 2 at $10.00 → last cost
  **$10.00**, average **$7.50**. Sales stay costed at the average. A sale made before the
  $10.00 purchase keeps its $5.00 cost, and its higher margin, for good.

## 9. Rounding in general

- "Nearest" means a half rounds **away from zero** (2.5 → 3, −2.5 → −3), so a return
  rounds exactly like the sale it reverses.
- Every journal entry balances in dollars. Tiny conversion leftovers (fractions of a
  cent) go to Rounding Differences, never left unbalanced.
