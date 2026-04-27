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
  fetchPrices: (
    items: CartItem[],
    context: CompareContext
  ) => Promise<PlatformPrice[]>;
  buildHandoffLink: (items: CartItem[]) => HandoffLink;
};

export type ConnectorMap = Record<PlatformId, PlatformConnector>;
