import type { CartItem, HandoffLink, PlatformId } from "@quickiest/shared";

export type AutomationResult = {
  platform: PlatformId;
  supported: boolean;
  message: string;
  handoff?: HandoffLink;
};

export const runAutomation = async (
  platform: PlatformId,
  items: CartItem[]
): Promise<AutomationResult> => {
  return {
    platform,
    supported: false,
    message:
      "Automation is not configured yet. Configure Playwright to enable one-click cart handoff.",
    handoff: items.length
      ? {
          platform,
          url: "about:blank",
          method: "automation",
          note: "Replace with an automated checkout session link."
        }
      : undefined
  };
};
