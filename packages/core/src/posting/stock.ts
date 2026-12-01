/**
 * Stock posting rules: purchases, purchase returns, transfers, adjustments, stocktakes,
 * opening stock. Pure: callers pass the current cost state of each item and receive the
 * new state, the stock movements and the journal lines.
 */
import { big, divRound, num } from '../money/round';
import { convert, type Rate } from '../money/rate';
import { type Money } from '../money/money';
import { issue, receive, type CostState } from '../money/costing';
import { type InvoiceTotals } from '../money/invoice';
import { type SettlementResult } from '../money/settlement';
import { buildEntry, type JournalLine, type LineSpec } from './journal';

export interface MovementSpec {
  readonly lineIndex: number;
  readonly itemId: string;
  readonly warehouseId: string;
  /** Signed base quantity, e3. */
  readonly qtyE3: number;
  /** Signed USD cents in/out of inventory value. */
  readonly costUsd: number;
}

export interface StockPostingResult {
  readonly movements: MovementSpec[];
  readonly journal: JournalLine[];
  /** New cost state per item (only items touched). */
  readonly costStates: Map<string, CostState>;
  /** USD cost per line (positive), e.g. for document_lines.costUsd. */
  readonly lineCosts: number[];
}

export interface StockLine {
  readonly itemId: string;
  /** Base quantity e3, positive. */
  readonly baseQtyE3: number;
}

type CostLookup = (itemId: string) => CostState;

class CostTracker {
  readonly states = new Map<string, CostState>();
  constructor(private readonly lookup: CostLookup) {}
  get(itemId: string): CostState {
    return this.states.get(itemId) ?? this.lookup(itemId);
  }
  set(itemId: string, s: CostState): void {
    this.states.set(itemId, s);
  }
}

/** Issue goods for a sale (used by the sales service before postSale). */
export function issueForSale(
  lines: readonly StockLine[],
  warehouseId: string,
  costs: CostLookup,
): { movements: MovementSpec[]; lineCosts: Money[]; costStates: Map<string, CostState> } {
  const t = new CostTracker(costs);
  const movements: MovementSpec[] = [];
  const lineCosts: Money[] = [];
  lines.forEach((l, i) => {
    const r = issue(t.get(l.itemId), l.baseQtyE3);
    t.set(l.itemId, r.state);
    movements.push({ lineIndex: i, itemId: l.itemId, warehouseId, qtyE3: -l.baseQtyE3, costUsd: -r.cost.minor });
    lineCosts.push(r.cost);
  });
  return { movements, lineCosts, costStates: t.states };
}

/** Receive goods back from a sales return at the cost they left with (or the current average). */
export function receiveForReturn(
  lines: readonly (StockLine & { readonly costUsd: number })[],
  warehouseId: string,
  costs: CostLookup,
): { movements: MovementSpec[]; lineCosts: Money[]; costStates: Map<string, CostState>; cogsAdjustment: number } {
  const t = new CostTracker(costs);
  const movements: MovementSpec[] = [];
  const lineCosts: Money[] = [];
  let cogsAdjustment = 0;
  lines.forEach((l, i) => {
    const r = receive(t.get(l.itemId), l.baseQtyE3, l.costUsd);
    t.set(l.itemId, r.state);
    cogsAdjustment += r.cogsAdjustment.minor;
    movements.push({ lineIndex: i, itemId: l.itemId, warehouseId, qtyE3: l.baseQtyE3, costUsd: l.costUsd - r.cogsAdjustment.minor });
    lineCosts.push({ currency: 'USD', minor: l.costUsd });
  });
  return { movements, lineCosts, costStates: t.states, cogsAdjustment };
}

export interface PurchaseInput {
  readonly kind: 'purchase' | 'return';
  readonly totals: InvoiceTotals; // lines in document currency; nets are costs
  readonly lines: readonly StockLine[];
  readonly warehouseId: string;
  readonly rate: Rate;
  readonly partyId: string | null;
  /** Cash paid now (tenders) and change; anything unpaid goes to the supplier's balance. */
  readonly settlement: SettlementResult;
  readonly cashBoxes: { readonly USD: string; readonly SYP: string };
  readonly costs: CostLookup;
}

/**
 * Purchase invoice: stock in at net line cost converted to USD at the document rate (E7);
 * Dr Inventory, Cr Cash / Cr Payable (supplier balance in the document currency).
 * Purchase return: stock out at weighted-average cost; the difference against the
 * refund value goes to COGS.
 */
export function postPurchase(input: PurchaseInput): StockPostingResult {
  const { totals, rate } = input;
  const t = new CostTracker(input.costs);
  const movements: MovementSpec[] = [];
  const specs: LineSpec[] = [];
  const lineCosts: number[] = [];
  const isPurchase = input.kind === 'purchase';
  const valueSide = isPurchase ? 'dr' : 'cr';
  const paySide = isPurchase ? 'cr' : 'dr';

  let inventoryDelta = 0; // signed USD cents
  let cogsDelta = 0;
  totals.lines.forEach((lt, i) => {
    const line = input.lines[i];
    if (!line) throw new Error('Line count mismatch');
    const netUsd = convert(lt.net, 'USD', rate).minor;
    if (isPurchase) {
      const r = receive(t.get(line.itemId), line.baseQtyE3, netUsd);
      t.set(line.itemId, r.state);
      const intoStock = netUsd - r.cogsAdjustment.minor;
      inventoryDelta += intoStock;
      cogsDelta += r.cogsAdjustment.minor;
      movements.push({ lineIndex: i, itemId: line.itemId, warehouseId: input.warehouseId, qtyE3: line.baseQtyE3, costUsd: intoStock });
      lineCosts.push(netUsd);
    } else {
      const r = issue(t.get(line.itemId), line.baseQtyE3);
      t.set(line.itemId, r.state);
      inventoryDelta -= r.cost.minor;
      // Refund value above average cost reduces COGS (a gain); below it adds to COGS.
      cogsDelta += r.cost.minor - netUsd;
      movements.push({ lineIndex: i, itemId: line.itemId, warehouseId: input.warehouseId, qtyE3: -line.baseQtyE3, costUsd: -r.cost.minor });
      lineCosts.push(r.cost.minor);
    }
  });

  if (inventoryDelta !== 0) {
    specs.push({ role: 'inventory', amount: { currency: 'USD', minor: Math.abs(inventoryDelta) }, side: inventoryDelta > 0 ? 'dr' : 'cr' });
  }
  if (cogsDelta !== 0) {
    specs.push({ role: 'cogs', amount: { currency: 'USD', minor: Math.abs(cogsDelta) }, side: cogsDelta > 0 ? 'dr' : 'cr' });
  }
  for (const tender of input.settlement.tenders) {
    specs.push({ role: 'cash', cashBoxId: input.cashBoxes[tender.money.currency], amount: tender.money, side: paySide });
  }
  if (input.settlement.change) {
    specs.push({ role: 'cash', cashBoxId: input.cashBoxes[input.settlement.change.money.currency], amount: input.settlement.change.money, side: valueSide });
  }
  if (input.settlement.debt) {
    specs.push({ role: 'payable', partyId: input.partyId, amount: input.settlement.debt.money, side: paySide });
  }
  // The value side was booked in USD (inventory/COGS); balance the document's own value
  // against what was paid or owed: residue goes to rounding.
  return { movements, journal: buildEntry(specs, rate), costStates: t.states, lineCosts };
}

export interface TransferInput {
  readonly lines: readonly StockLine[];
  readonly fromWarehouseId: string;
  readonly toWarehouseId: string;
  readonly costs: CostLookup;
}

/** Transfer between warehouses: cost is per item (all warehouses), so no journal lines. */
export function postTransfer(input: TransferInput): StockPostingResult {
  const t = new CostTracker(input.costs);
  const movements: MovementSpec[] = [];
  const lineCosts: number[] = [];
  input.lines.forEach((l, i) => {
    // Cost is kept per item across warehouses, so a transfer moves value between
    // warehouses without changing the item's quantity, value or average.
    const out = issue(t.get(l.itemId), l.baseQtyE3);
    movements.push({ lineIndex: i, itemId: l.itemId, warehouseId: input.fromWarehouseId, qtyE3: -l.baseQtyE3, costUsd: -out.cost.minor });
    movements.push({ lineIndex: i, itemId: l.itemId, warehouseId: input.toWarehouseId, qtyE3: l.baseQtyE3, costUsd: out.cost.minor });
    lineCosts.push(out.cost.minor);
  });
  return { movements, journal: [], costStates: t.states, lineCosts };
}

export interface AdjustmentLine {
  readonly itemId: string;
  /** Signed base quantity e3: positive = found/added, negative = lost/written off. */
  readonly deltaQtyE3: number;
  /** For increases: USD cents value to add. Defaults to quantity x current average. */
  readonly costUsd?: number | null;
}

export interface AdjustmentInput {
  readonly kind: 'adjustment' | 'opening';
  readonly lines: readonly AdjustmentLine[];
  readonly warehouseId: string;
  readonly rate: Rate;
  readonly costs: CostLookup;
}

/**
 * Stock adjustment / stocktake variance / opening stock.
 * Adjustment: Dr/Cr Inventory against Stock Adjustments. Opening: Cr Opening Balances.
 */
export function postAdjustment(input: AdjustmentInput): StockPostingResult {
  const t = new CostTracker(input.costs);
  const movements: MovementSpec[] = [];
  const lineCosts: number[] = [];
  let delta = 0;
  input.lines.forEach((l, i) => {
    if (l.deltaQtyE3 === 0) {
      lineCosts.push(0);
      return;
    }
    const s = t.get(l.itemId);
    if (l.deltaQtyE3 > 0) {
      const avg =
        s.qtyE3 > 0
          ? num(divRound(big(s.valueMinor) * big(l.deltaQtyE3), big(s.qtyE3)))
          : num(divRound(big(s.lastUnitCostE4) * big(l.deltaQtyE3), 100_000n));
      const value = l.costUsd ?? avg;
      const r = receive(s, l.deltaQtyE3, value);
      t.set(l.itemId, r.state);
      const intoStock = value - r.cogsAdjustment.minor;
      delta += intoStock;
      // A COGS true-up on found stock is part of the adjustment.
      movements.push({ lineIndex: i, itemId: l.itemId, warehouseId: input.warehouseId, qtyE3: l.deltaQtyE3, costUsd: intoStock });
      lineCosts.push(value);
    } else {
      const r = issue(s, -l.deltaQtyE3);
      t.set(l.itemId, r.state);
      delta -= r.cost.minor;
      movements.push({ lineIndex: i, itemId: l.itemId, warehouseId: input.warehouseId, qtyE3: l.deltaQtyE3, costUsd: -r.cost.minor });
      lineCosts.push(r.cost.minor);
    }
  });
  const specs: LineSpec[] = [];
  if (delta !== 0) {
    const amt: Money = { currency: 'USD', minor: Math.abs(delta) };
    specs.push({ role: 'inventory', amount: amt, side: delta > 0 ? 'dr' : 'cr' });
    specs.push({ role: input.kind === 'opening' ? 'opening_balance' : 'stock_adjustment', amount: amt, side: delta > 0 ? 'cr' : 'dr' });
  }
  return { movements, journal: buildEntry(specs, input.rate), costStates: t.states, lineCosts };
}

/** Stocktake: turn counted quantities into adjustment lines (variance = counted - system). */
export function stocktakeVariance(
  counts: readonly { readonly itemId: string; readonly systemQtyE3: number; readonly countedQtyE3: number }[],
): AdjustmentLine[] {
  return counts.map((c) => ({ itemId: c.itemId, deltaQtyE3: c.countedQtyE3 - c.systemQtyE3 }));
}

