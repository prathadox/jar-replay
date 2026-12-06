const byId = (id) => document.getElementById(id);
const mandate = byId("mandate");
const setup = byId("setup-form");
const receipts = byId("receipt-form");
const priceReplay = byId("price-replay-form");
const payButton = byId("research");
const previewButton = byId("preview-quote");
const headings = { setup: "Set up your workspace", payout: "Payout desk", replay: "Historical price replay", assets: "Jar assets", receipts: "Payout receipts" };
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2, roundingMode: "ceil" });
const billions = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2, roundingMode: "ceil" });
const smallAmount = new Intl.NumberFormat("en-US", { maximumFractionDigits: 4 });
const format = new Intl.NumberFormat("en-US", { maximumFractionDigits: 6 });
const utc = new Intl.DateTimeFormat("en-GB", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
let linked = loadLocal("jar-replay.jar", null);
let history = loadLocal("jar-replay.receipts", []);
let account;
let analysis;
let activeTerms;
let currentOffer;
let revision = 0;
let activityRevision = 0;

function loadLocal(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; }
  catch { return fallback; }
}
function saveLocal(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); }
  catch { /* Still works for the current tab. */ }
}
const time = (iso) => `${utc.format(new Date(iso))} UTC`;
const shortHash = (value) => value.length > 18 ? `${value.slice(0, 8)}…${value.slice(-6)}` : value;
function tokenNumber(value) {
  const number = Number(value);
  if (number > 0 && number < 0.0001) return "<0.0001";
  if (number < 1000) return smallAmount.format(number);
  const formatted = compact.format(number);
  return formatted.endsWith("T") ? `${billions.format(number / 1_000_000_000)}B` : formatted;
}

function exactAmount(value, symbol) {
  const [whole, fraction] = String(value).split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${grouped}${fraction === undefined ? "" : `.${fraction}`} ${symbol}`;
}

function amountButton(value, symbol, showSymbol = true) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "amount-button";
  const compactValue = tokenNumber(value);
  button.textContent = showSymbol ? `${compactValue} ${symbol}` : compactValue;
  button.setAttribute("aria-label", `${compactValue} ${symbol}, show exact amount`);
  button.setAttribute("aria-haspopup", "dialog");
  button.addEventListener("click", () => {
    say("exact-amount", exactAmount(value, symbol));
    byId("amount-dialog").showModal();
  });
  return button;
}

function amountText(id, value, symbol) {
  byId(id).replaceChildren(amountButton(value, symbol));
}

function tokenMark(chainId, token) {
  const mark = document.createElement("span");
  mark.className = "token-mark";
  mark.ariaHidden = "true";
  mark.textContent = (token.symbol.match(/[A-Z0-9]/gi) || []).slice(0, 2).join("").toUpperCase() || "·";
  const img = new Image(28, 28);
  img.alt = "";
  img.loading = "lazy";
  img.addEventListener("load", () => img.classList.add("loaded"), { once: true });
  img.addEventListener("error", () => img.remove(), { once: true });
  img.src = `/api/assets/icon?chain=${chainId}&token=${encodeURIComponent(token.address)}`;
  mark.append(img);
  return mark;
}

function tokenLabel(chainId, token) {
  const label = document.createElement("span");
  label.className = "token-label";
  label.append(tokenMark(chainId, token), token.symbol);
  return label;
}

function hashText(id, value) {
  const element = byId(id);
  element.textContent = shortHash(value);
  element.title = value;
}

function showBalance(result) {
  amountText("balance-value", result.gross, result.token.symbol);
  say("balance-asof", `Block ${format.format(result.block)}`);
}

function say(id, value, error = false) {
  const element = byId(id);
  element.textContent = value;
  element.classList.toggle("error", error);
}

function setPage() {
  const name = location.hash.slice(1);
  const page = Object.hasOwn(headings, name) ? name : "setup";
  for (const view of Object.keys(headings)) byId(view).hidden = view !== page;
  for (const link of document.querySelectorAll(".tabs a")) {
    const current = link.hash === `#${page}`;
    link.classList.toggle("active", current);
    if (current) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  say("page-heading", headings[page]);
  document.title = `Jar Replay · ${headings[page]}`;
  byId("balance").hidden = !analysis || page !== "assets";
  document.body.dataset.page = page;
}

async function api(path, data) {
  const response = await fetch(path, data ? {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data),
  } : undefined);
  const body = await response.json();
  if (!response.ok) throw new Error(body.error);
  return body;
}

function updateWallet(next) {
  account = /^0x[0-9a-f]{40}$/i.test(next || "") ? next.toLowerCase() : null;
  if (!linked) return;
  const manages = [linked.owner, linked.configSetter].some((address) => address?.toLowerCase() === account);
  say("saved-access", !account ? "Viewer · connect wallet to check operator role" : manages ? "Jar operator" : "Viewer");
}

function renderLinked() {
  if (!linked) return;
  byId("saved-jar").hidden = false;
  say("saved-network", linked.chain);
  byId("saved-token").replaceChildren(tokenLabel(linked.chainId, linked.token));
  hashText("saved-address", linked.jar);
  hashText("saved-treasury", linked.treasury);
  updateWallet(account);
}

function resetAnalysis() {
  revision++;
  activityRevision++;
  activeTerms = undefined;
  analysis = undefined;
  byId("balance").hidden = true;
  byId("review-dialog").close();
  currentOffer = undefined;
  byId("empty").hidden = false;
  byId("analysis").hidden = true;
  byId("receipt-data").hidden = true;
  byId("research-link").hidden = true;
  say("balance-value", "—");
  say("balance-asof", "");
  byId("asset-detail").hidden = true;
  payButton.hidden = true;
  byId("asset-rows").replaceChildren();
  say("asset-status", "Run an analysis to load the jar's token balances.");
  say("asset-source", "Latest analysis");
  say("replay-status", "");
  say("receipt-status", "");
  byId("evidence").hidden = true;
  byId("offer-proof").hidden = true;
  byId("signed-quote").hidden = true;
  byId("open-review").hidden = true;
  say("ai-status", "Ready to review");
  say("agent-note", "Checks for unpriced balances worth investigating.");
  say("research-note", "");
}

function syncMode() {
  const historical = mandate.elements.mode.value === "sample";
  say("analysis-mode", historical ? "Historical" : "Live");
  say("run", historical ? "Replay snapshot →" : "Analyze jar →");
  mandate.elements.chainId.disabled = historical;
  byId("inspect").hidden = historical;
}

function fillJar(jar) {
  mandate.elements.mode.value = "live";
  mandate.elements.jar.value = jar.jar;
  mandate.elements.chainId.value = jar.chainId;
  mandate.elements.deadline.value = new Date(Date.now() + 86400_000).toISOString().slice(0, 16);
  mandate.elements.floor.value = "";
  mandate.elements.reserve.value = "";
  receipts.elements.transaction.value = "";
  say("token-hint", `${jar.token.symbol} payout`);
  syncMode();
  resetAnalysis();
}

function readTerms() {
  const field = mandate.elements;
  return {
    mode: field.mode.value, jar: field.jar.value.trim(), chainId: Number(field.chainId.value),
    deadline: field.deadline.value ? `${field.deadline.value}Z` : "",
    floor: field.floor.value, reserve: field.reserve.value, assets: field.assets.value,
    researchCap: Math.round(Number(field.research.value) * 100_000_000),
  };
}

function cells(container, values, kind = "td") {
  const row = document.createElement("tr");
  for (const value of values) {
    const cell = document.createElement(kind);
    cell.append(value);
    row.append(cell);
  }
  container.append(row);
}

function renderAnalysis(result) {
  analysis = result;
  const token = result.token.symbol;
  showBalance(result);
  byId("balance").hidden = location.hash !== "#assets";
  const note = result.historical ? "Archival snapshot" : "Current snapshot";
  say("token-hint", `${token} payout`);
  say("replay-status", `${note} · ${time(result.at)} · Block ${format.format(result.block)}`);
  const names = { keep: "Keep current threshold", review: "Proposed threshold", hold: "Decision" };
  say("verdict-label", names[result.action]);
  if (result.recommended === null) say("verdict", "Hold for review");
  else amountText("verdict", result.recommended, token);
  say("explanation", result.action === "hold"
    ? "The quoted inventory and cost reserve do not support this mandate at the snapshot."
    : "Supported by the quoted inventory at this block, after the cost reserve and protocol fee.");
  byId("evidence-head").replaceChildren();
  byId("prices").replaceChildren();
  cells(byId("evidence-head"), ["Current threshold", "Quoted proceeds", "After costs"], "th");
  cells(byId("prices"), [result.current, result.gross, result.ceiling].map((value) => amountButton(value, token)));
  byId("empty").hidden = true;
  byId("analysis").hidden = false;
  say("asset-source", result.chain);
  say("asset-status", `${result.inventorySource} · block ${format.format(result.block)}${result.omitted ? ` · ${result.omitted} beyond the quote limit` : ""}`);
  byId("asset-rows").replaceChildren();
  for (const asset of result.rows) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "asset-button";
    button.append(tokenLabel(result.chainId, asset));
    button.title = asset.address;
    button.addEventListener("click", () => openActivity(result, asset));
    cells(byId("asset-rows"), [
      button,
      asset.amount === null ? "Unavailable" : amountButton(asset.amount, asset.symbol, false),
      asset.output === null ? "Unpriced or excluded" : amountButton(asset.output, token),
    ]);
  }
  say("ai-status", result.agent.source === "Replay rules" ? "Rule-based fallback" : "AI reviewed");
  say("agent-note", result.agent.note);
  byId("open-review").hidden = false;
  currentOffer = result.purchase;
  payButton.hidden = !currentOffer?.canPay;
  previewButton.hidden = Boolean(currentOffer);
  byId("evidence").hidden = !result.agent.selected;
  if (currentOffer) {
    const { quoteId, key, provider, price, payee, signer, expiry, signature, canPay } = currentOffer;
    byId("research-note").replaceChildren(`${provider} · `, researchAmount(price),
      canPay ? "" : " · Testnet payer unavailable");
    say("offer-id", quoteId);
    say("offer-key", key);
    say("offer-signer", signer);
    say("offer-payee", payee);
    say("offer-expiry", new Date(expiry).toISOString());
    say("offer-signature", signature);
    byId("offer-proof").hidden = false;
  } else if (result.agent.selected) {
    say("research-note", `Check an onchain quote for ${result.agent.selected.symbol}.`);
    if (result.historical) previewButton.click();
  }
}

async function openActivity(result, asset) {
  const id = ++activityRevision;
  byId("asset-detail").hidden = false;
  byId("asset-events").replaceChildren();
  say("asset-detail-title", `${asset.symbol} activity`);
  if (/^0x0{40}$/.test(asset.address)) {
    say("asset-detail-status", "Native transfers are recorded in traces rather than token events.");
    return;
  }
  say("asset-detail-status", "Loading transfer logs…");
  try {
    const response = await api("/api/assets/activity", {
      chainId: result.chainId, jar: result.jar, token: asset.address,
      block: result.block, historical: result.historical,
    });
    if (activityRevision !== id) return;
    const range = `Blocks ${format.format(response.fromBlock)}–${format.format(response.toBlock)}`;
    say("asset-detail-status", response.logs.length ? range : `No transfers · ${range}`);
    const events = byId("asset-events");
    for (const log of response.logs) {
      cells(events, [log.direction, amountButton(log.amount, log.symbol), format.format(log.block), ""]);
      const link = document.createElement("a");
      link.href = log.explorer;
      link.target = "_blank";
      link.rel = "noopener";
      link.className = "mono";
      link.textContent = shortHash(log.tx);
      link.title = log.tx;
      events.lastElementChild.lastElementChild.append(link);
    }
  } catch (error) {
    if (activityRevision === id) say("asset-detail-status", error.message, true);
  }
}

function renderHistory() {
  byId("history-empty").hidden = history.length > 0;
  const entries = history.map((receipt) => {
    const row = document.createElement("li");
    const link = document.createElement("a");
    link.href = receipt.explorer;
    link.target = "_blank";
    link.rel = "noopener";
    link.textContent = `${time(receipt.timestamp)} ↗`;
    row.append(amountButton(receipt.amount, receipt.symbol), " · ", link);
    return row;
  });
  byId("history").replaceChildren(...entries);
}

function renderPriceScenario(container, scenario) {
  const status = scenario.routeEvidence === "positive" ? "Positive route evidence" : "Incomplete price coverage";
  container.replaceChildren();
  const title = document.createElement("h3");
  title.textContent = scenario.label;
  const badge = document.createElement("span");
  badge.className = `replay-status-chip ${scenario.routeEvidence}`;
  badge.textContent = status;
  container.append(title, badge);
  const metrics = document.createElement("dl");
  metrics.className = "replay-metrics";
  const items = [
    ["Asking price", `${scenario.ask} USDG`],
    ["Best sampled priced inventory", `${scenario.bestObservedPricedInventory} USDG`],
    ["Best sample after entered cost reserve", `${scenario.bestObservedNetInventory} USDG`],
    ["Priced inventory at modeled checkpoint", scenario.modeledExecution.pricedInventory === null ? "Unknown" : `${scenario.modeledExecution.pricedInventory} USDG`],
    ["Conditional modeled cash by deadline", scenario.modeledExecution.cashByDeadline === null ? "Unknown" : `${scenario.modeledExecution.cashByDeadline} USDG`],
    ["Modeled buyer surplus after reserve", scenario.modeledExecution.buyerSurplusAfterReserve === null ? "Unknown" : `${scenario.modeledExecution.buyerSurplusAfterReserve} USDG`],
  ];
  for (const [label, value] of items) {
    const row = document.createElement("div");
    const term = document.createElement("dt");
    term.textContent = label;
    const description = document.createElement("dd");
    description.textContent = value;
    row.append(term, description);
    metrics.append(row);
  }
  const note = document.createElement("p");
  note.textContent = scenario.explanation;
  const model = document.createElement("p");
  model.className = "hint replay-model-note";
  model.textContent = scenario.modeledExecution.assumption;
  const residual = document.createElement("p");
  residual.className = "replay-residual";
  const residualLabel = document.createElement("strong");
  residualLabel.textContent = "Modeled remaining assets";
  const residualValue = document.createElement("span");
  residualValue.textContent = scenario.modeledExecution.residualAssets
    ? scenario.modeledExecution.residualAssets.map((asset) => `${asset.symbol} ${asset.amount}`).join(" · ")
    : "Unknown; no execution modeled.";
  residual.append(residualLabel, residualValue);
  container.append(metrics, note, model, residual);
  if (scenario.firstPositiveSnapshot) {
    const when = document.createElement("p");
    when.className = "hint";
    when.textContent = `First sampled positive route: ${time(scenario.firstPositiveSnapshot.at)} · Block ${scenario.firstPositiveSnapshot.block}`;
    container.append(when);
  }
}

function renderPriceReplay(result) {
  byId("price-replay-results").hidden = false;
  say("price-replay-coverage", result.coverage);
  say("replay-deadline", `Deadline ${time(result.window.deadline)}`);
  renderPriceScenario(byId("price-scenario-a"), result.scenarios[0]);
  renderPriceScenario(byId("price-scenario-b"), result.scenarios[1]);

  const snapshots = byId("price-snapshots");
  snapshots.replaceChildren();
  for (const snapshot of result.snapshots) {
    cells(snapshots, [
      time(snapshot.at), format.format(snapshot.block),
      `${snapshot.balances.USDG} USDG`,
      `${snapshot.pricedRoute.amountIn} USDC → ${snapshot.pricedRoute.amountOut} USDG`,
      snapshot.pricedRoute.quoteGas, `${snapshot.pricedRoute.baseFeeGwei} gwei`, `${snapshot.pricedRoute.estimatedBaseFeeEth} ETH`,
    ]);
  }

  const release = byId("observed-release");
  release.replaceChildren();
  if (result.observedRelease) {
    const title = document.createElement("strong");
    title.textContent = `${result.observedRelease.amount} USDG actually paid`;
    const note = document.createElement("span");
    note.textContent = `${time(result.observedRelease.at)} · Block ${result.observedRelease.block} · ${result.observedRelease.transactionCost}`;
    const link = document.createElement("a");
    link.href = result.observedRelease.explorer;
    link.target = "_blank";
    link.rel = "noopener";
    link.textContent = "Open release transaction ↗";
    release.append(title, note, link);
  } else {
    release.textContent = "The recorded 10,000 USDG payout is after this deadline; no cash receipt is observed by the selected time.";
  }
  say("remaining-coverage", result.remainingAssets.coverage);
  say("remaining-after-label", result.observedRelease ? "Next block after release" : "Latest pinned checkpoint");
  const assets = byId("replay-assets");
  assets.replaceChildren();
  for (const row of result.remainingAssets.rows) cells(assets, [row.symbol, row.before, row.after]);
  const route = result.snapshots[0]?.pricedRoute;
  say("replay-pool", route?.pool ?? "Unavailable");
  say("replay-quoter", route?.quoter ?? "Unavailable");
  const releaseCost = result.evidence.releaseTransaction;
  say("release-cost", `${releaseCost.feeEth} ETH · ${format.format(releaseCost.gasUsed)} gas at ${releaseCost.effectiveGasPriceGwei} gwei. This was the jar release cost, not buyer acquisition cost.`);
}

window.addEventListener("jar-wallet-change", (event) => updateWallet(event.detail));

byId("open-review").addEventListener("click", () => {
  if (!analysis) return;
  const { agent, at, block, chainId } = analysis;
  byId("review-title").textContent = agent.source === "Replay rules" ? "Evidence review" : "AI review";
  say("review-context", `Block ${format.format(block)} · ${time(at)}`);
  say("review-note", agent.note);
  const asset = agent.selected;
  const detail = byId("review-asset");
  detail.replaceChildren();
  if (asset) {
    detail.append(tokenLabel(chainId, asset), amountButton(asset.amount, asset.symbol));
  }
  byId("review-activity").hidden = !asset;
  byId("review-dialog").showModal();
});

byId("review-activity").addEventListener("click", () => {
  if (!analysis?.agent.selected) return;
  byId("review-dialog").close();
  location.hash = "assets";
  setPage();
  const detailTitle = byId("asset-detail-title");
  openActivity(analysis, analysis.agent.selected);
  detailTitle.focus();
});

setup.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = event.submitter;
  button.disabled = true;
  say("setup-status", "Checking contract…");
  const chainId = Number(setup.elements.chainId.value);
  try {
    const result = await api("/api/jar", { chainId, jar: setup.elements.jar.value.trim() });
    linked = { ...result, chainId };
    saveLocal("jar-replay.jar", linked);
    renderLinked();
    fillJar(linked);
    say("setup-status", "Jar linked.");
    location.hash = "payout";
  } catch (error) {
    say("setup-status", error.message, true);
  } finally {
    button.disabled = false;
  }
});
async function loadExample(button) {
  const status = "setup-status";
  if (button) button.disabled = true;
  say(status, "");
  try {
    const example = await api("/api/sample");
    mandate.elements.mode.value = "sample";
    mandate.elements.chainId.value = example.chainId;
    mandate.elements.jar.value = example.jar;
    mandate.elements.deadline.value = example.defaultDeadline.slice(0, 16);
    mandate.elements.floor.value = "5000";
    mandate.elements.reserve.value = "25";
    mandate.elements.assets.value = "";
    mandate.elements.research.value = "0";
    receipts.elements.transaction.value = example.tx;
    syncMode();
    resetAnalysis();
    location.hash = "payout";
    mandate.requestSubmit(byId("run"));
  } catch (error) {
    say(status, error.message, true);
  } finally {
    if (button) button.disabled = false;
  }
}
for (const button of document.querySelectorAll("[data-example]")) {
  button.addEventListener("click", () => loadExample(button));
}

mandate.addEventListener("input", (event) => {
  if (event.target.name === "mode") syncMode();
  if (event.target.name === "jar" || event.target.name === "chainId") say("token-hint", "");
  resetAnalysis();
});
byId("inspect").addEventListener("click", async () => {
  const terms = readTerms();
  say("token-hint", "Checking contract…");
  try {
    const result = await api("/api/jar", terms);
    if (readTerms().jar === terms.jar && readTerms().chainId === terms.chainId) say("token-hint", `${result.token.symbol} payout`);
  } catch (error) {
    say("token-hint", error.message, true);
  }
});
mandate.addEventListener("submit", async (event) => {
  event.preventDefault();
  const terms = readTerms();
  resetAnalysis();
  const runRevision = revision;
  const button = event.submitter;
  button.disabled = true;
  say("replay-status", "Reading balances, quotes, and reviewing evidence…");
  say("ai-status", "Reviewing…");
  try {
    const result = await api("/api/live", terms);
    if (runRevision !== revision) return;
    activeTerms = { ...terms, after: result.at };
    renderAnalysis(result);
  } catch (error) {
    if (runRevision === revision) {
      say("replay-status", error.message, true);
      say("ai-status", "Ready to review");
    }
  } finally {
    button.disabled = false;
  }
});

function showAnalystQuote(report, token) {
  amountText("analyst-amount", report.netValue, token);
  say("analyst-source", report.source);
  say("analyst-verification", report.verification);
  say("analyst-id", report.id);
  say("analyst-signer", report.signer);
  say("analyst-key", report.key);
  say("analyst-signature", report.signature);
  byId("signed-quote").hidden = false;
}

previewButton.addEventListener("click", async () => {
  const run = analysis;
  const asset = run?.agent.selected;
  if (!asset) return;
  previewButton.disabled = true;
  say("research-note", `Quoting ${asset.symbol} at block ${format.format(run.block)}…`);
  try {
    const report = await api("/api/analyst/preview", {
      chainId: run.chainId, block: run.block, jar: run.jar, asset: asset.address,
      balance: asset.amount, resource: run.token.address,
    });
    if (run !== analysis) return;
    showAnalystQuote(report, run.token.symbol);
    say("research-note", "Preview signed by the local analyst.");
    previewButton.hidden = true;
  } catch (error) {
    if (run === analysis) say("research-note", error.message, true);
  } finally {
    previewButton.disabled = false;
  }
});

function researchAmount(tinybars) {
  return amountButton((tinybars / 100_000_000).toFixed(8).replace(/\.?0+$/, ""), "test HBAR");
}

payButton.addEventListener("click", async () => {
  const offer = currentOffer;
  if (!offer?.canPay || !window.confirm(`Pay ${exactAmount((offer.price / 100_000_000).toFixed(8), "test HBAR")} to ${offer.provider} (${offer.payee}) for a quote?`)) return;
  payButton.disabled = true;
  try {
    const { report } = await api("/api/research", { id: offer.id, confirm: true });
    if (offer !== currentOffer) return;
    showAnalystQuote(report, analysis.token.symbol);
    byId("research-note").replaceChildren(`${report.provider} · `, researchAmount(report.price));
    byId("research-link").href = report.explorer;
    byId("research-link").hidden = false;
  } catch (error) {
    if (offer === currentOffer) say("research-note", error.message, true);
  } finally {
    payButton.disabled = false;
    if (offer === currentOffer) payButton.hidden = true;
  }
});

receipts.addEventListener("submit", async (event) => {
  event.preventDefault();
  const transaction = receipts.elements.transaction.value.trim();
  const terms = activeTerms ?? readTerms();
  const receiptRevision = revision;
  const button = event.submitter;
  button.disabled = true;
  byId("receipt-data").hidden = true;
  say("receipt-status", "Reading the transaction receipt…");
  try {
    const receipt = await api("/api/receipt", { ...terms, transaction });
    if (receiptRevision !== revision || receipts.elements.transaction.value.trim() !== transaction) return;
    say("receipt-status", receipt.matchesMandate === null ? "Verified transfer" : receipt.matchesMandate
      ? "Matches the payout mandate" : "Outside the payout mandate");
    amountText("paid", receipt.amount, receipt.symbol);
    say("receipt-summary", `${time(receipt.timestamp)} · Block ${format.format(receipt.block)}`);
    hashText("receipt-hash", receipt.tx);
    byId("receipt-link").href = receipt.explorer;
    byId("receipt-data").hidden = false;
    history = [receipt, ...history.filter((item) => item.explorer !== receipt.explorer)].slice(0, 20);
    saveLocal("jar-replay.receipts", history);
    renderHistory();
  } catch (error) {
    if (receiptRevision === revision && receipts.elements.transaction.value.trim() === transaction) {
      say("receipt-status", error.message, true);
    }
  } finally {
    button.disabled = false;
  }
});

priceReplay.addEventListener("submit", async (event) => {
  event.preventDefault();
  const fields = priceReplay.elements;
  const button = byId("run-price-replay");
  const request = {
    priceA: fields.priceA.value,
    priceB: fields.priceB.value,
    buyerCost: fields.buyerCost.value,
    deadline: `${fields.deadline.value}:00Z`,
  };
  button.disabled = true;
  byId("price-replay-results").hidden = true;
  say("price-replay-status", "Comparing the pinned snapshots…");
  try {
    const result = await api("/api/price-replay", request);
    renderPriceReplay(result);
    say("price-replay-status", "Historical comparison complete.");
  } catch (error) {
    say("price-replay-status", error.message, true);
  } finally {
    button.disabled = false;
  }
});

if (linked) {
  setup.elements.jar.value = linked.jar;
  setup.elements.chainId.value = linked.chainId;
  renderLinked();
  fillJar(linked);
}
document.querySelector(".skip").addEventListener("click", (event) => {
  event.preventDefault();
  byId("workspace").focus();
});
window.addEventListener("hashchange", setPage);
setPage();
renderHistory();
if (location.hash === "#example") loadExample();
