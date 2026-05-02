import type {
  CartItem,
  CompareContext,
  HandoffLink,
  PlatformId,
  PlatformInfo,
  PlatformPrice
} from "@quickiest/shared";

export type PlatformConnector = {
  info: PlatformInfo;
  /** Single line; used by compare/stream and by batch after cache + concurrency. */
  fetchPriceForItem: (
    item: CartItem,
    context: CompareContext
  ) => Promise<PlatformPrice>;
  fetchPrices: (
    items: CartItem[],
    context: CompareContext
  ) => Promise<PlatformPrice[]>;
  buildHandoffLink: (items: CartItem[]) => HandoffLink;
};

export type ConnectorMap = Record<PlatformId, PlatformConnector>;
