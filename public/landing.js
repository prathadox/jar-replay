const workspaceViews = new Set(["#setup", "#payout", "#assets", "#receipts"]);
if (workspaceViews.has(location.hash)) location.replace(`/dashboard${location.hash}`);
