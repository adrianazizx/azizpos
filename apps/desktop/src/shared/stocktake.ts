/** A stocktake being counted, shared by the main process (keeps it) and the Stock screen (DECISIONS T85). */
export interface StocktakeLine {
  readonly id: string;
  readonly code: string;
  readonly nameAr: string;
  readonly nameEn: string | null;
  /** Counted lines: the stock at the moment of the count. Others: the stock now. */
  readonly systemQtyE3: number;
  readonly countedQtyE3: number | null;
  readonly deltaQtyE3: number | null;
  /** The difference at average cost, USD cents; null without `cost.view`. */
  readonly valueUsd: number | null;
}

export interface Stocktake {
  readonly warehouseId: string;
  readonly categoryId: string | null;
  readonly startedAt: number;
  readonly updatedAt: number;
  readonly lines: readonly StocktakeLine[];
}
