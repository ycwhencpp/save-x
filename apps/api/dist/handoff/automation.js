export const runAutomation = async (platform, items) => {
    return {
        platform,
        supported: false,
        message: "Automation is not configured yet. Configure Playwright to enable one-click cart handoff.",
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
