const byId = (id) => document.getElementById(id);
const mandate = byId("mandate");
const setup = byId("setup-form");
const receipts = byId("receipt-form");
const payButton = byId("research");
const headings = { setup: "Set up your workspace", payout: "Payout desk", assets: "Jar assets", receipts: "Payout receipts" };
const format = new Intl.NumberFormat("en-US", { maximumFractionDigits: 6 });
const utc = new Intl.DateTimeFormat("en-GB", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
let linked = loadLocal("jar-replay.jar", null);
let history = loadLocal("jar-replay.receipts", []);
let account;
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
  const [whole, fractional = ""] = String(value).split(".");
  const decimals = fractional.slice(0, 8).replace(/0+$/, "");
  if (whole === "0" && !decimals && /[1-9]/.test(fractional)) return "<0.00000001";
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (decimals ? `.${decimals}` : "");
}
const amount = (value, symbol) => `${tokenNumber(value)} ${symbol}`;

function hashText(id, value) {
  const element = byId(id);
  element.textContent = shortHash(value);
  element.title = value;
}

function showBalance(result) {
  say("balance-value", amount(result.gross, result.token.symbol));
  say("balance-asof", `Block ${format.format(result.block)}`);
}

function say(id, value, error = false) {
  const element = byId(id);
  element.textContent = value;
  element.classList.toggle("error", error);
}

function setPage() {
  const name = location.hash.slice(1);
  const page = Object.hasOwn(headings, name) ? name : linked ? "payout" : "setup";
  for (const view of Object.keys(headings)) byId(view).hidden = view !== page;
  for (const link of document.querySelectorAll(".tabs a")) {
    const current = link.hash === `#${page}`;
    link.classList.toggle("active", current);
    if (current) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  say("page-heading", headings[page]);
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
  say("wallet", account ? `${account.slice(0, 6)}…${account.slice(-4)}` : "Connect wallet");
  if (!linked) return;
  const manages = [linked.owner, linked.configSetter].some((address) => address?.toLowerCase() === account);
  say("saved-access", !account ? "Viewer · connect wallet to check operator role" : manages ? "Jar operator" : "Viewer");
}

function renderLinked() {
  if (!linked) return;
  byId("saved-jar").hidden = false;
  say("saved-network", linked.chain);
  say("saved-token", linked.token.symbol);
  hashText("saved-address", linked.jar);
  hashText("saved-treasury", linked.treasury);
  updateWallet(account);
}

function resetAnalysis() {
  revision++;
  activityRevision++;
  activeTerms = undefined;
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
  say("agent-note", "Analysis details appear here.");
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
    cell.textContent = value;
    row.append(cell);
  }
  container.append(row);
}

function renderAnalysis(result) {
  const token = result.token.symbol;
  showBalance(result);
  const note = result.historical ? "Archival snapshot" : "Current snapshot";
  say("token-hint", `${token} payout`);
  say("replay-status", `${note} · ${time(result.at)} · Block ${format.format(result.block)}`);
  const names = { keep: "Keep current threshold", review: "Proposed threshold", hold: "Decision" };
  say("verdict-label", names[result.action]);
  say("verdict", result.recommended === null ? "Hold for review" : amount(result.recommended, token));
  say("explanation", result.action === "hold"
    ? "The quoted inventory and cost reserve do not support this mandate at the snapshot."
    : "Supported by the quoted inventory at this block, after the cost reserve and protocol fee.");
  byId("evidence-head").replaceChildren();
  byId("prices").replaceChildren();
  cells(byId("evidence-head"), ["Current threshold", "Quoted proceeds", "After costs"], "th");
  cells(byId("prices"), [amount(result.current, token), amount(result.gross, token), amount(result.ceiling, token)]);
  byId("empty").hidden = true;
  byId("analysis").hidden = false;
  say("asset-source", result.chain);
  say("asset-status", `${result.inventorySource} · block ${format.format(result.block)}${result.omitted ? ` · ${result.omitted} beyond the quote limit` : ""}`);
  byId("asset-rows").replaceChildren();
  for (const asset of result.rows) {
    cells(byId("asset-rows"), [
      "", asset.amount === null ? "Unavailable" : tokenNumber(asset.amount),
      asset.output === null ? "Unpriced or excluded" : amount(asset.output, token),
    ]);
    const cell = byId("asset-rows").lastElementChild.firstElementChild;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "asset-button";
    button.textContent = asset.symbol;
    button.title = asset.address;
    button.addEventListener("click", () => openActivity(result, asset));
    cell.append(button);
  }
  say("agent-note", result.agent.note);
  currentOffer = result.purchase;
  payButton.hidden = !currentOffer?.canPay;
  if (currentOffer) {
    say("research-note", `${currentOffer.provider}: ${format.format(currentOffer.price / 100_000_000)} test HBAR.`);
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
      cells(events, [log.direction, amount(log.amount, log.symbol), format.format(log.block), ""]);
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
    link.textContent = `${amount(receipt.amount, receipt.symbol)} · ${time(receipt.timestamp)} ↗`;
    row.append(link);
    return row;
  });
  byId("history").replaceChildren(...entries);
}

byId("wallet").addEventListener("click", async () => {
  if (!window.ethereum?.request) {
    say("wallet-status", "Open Jar Replay in a browser with an Ethereum wallet to connect.", true);
    return;
  }
  try {
    const accounts = await window.ethereum.request({ method: "eth_requestAccounts" });
    updateWallet(accounts[0]);
    say("wallet-status", account ? "Wallet connected" : "No account was selected.");
  } catch {
    say("wallet-status", "Wallet connection was not completed.", true);
  }
});
window.ethereum?.on?.("accountsChanged", (accounts) => updateWallet(accounts[0]));
window.ethereum?.request?.({ method: "eth_accounts" }).then((accounts) => updateWallet(accounts[0])).catch(() => {});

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
byId("sample").addEventListener("click", async () => {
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
  } catch (error) {
    say("setup-status", error.message, true);
  }
});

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
  say("replay-status", "Reading jar balances and quotes…");
  try {
    const result = await api("/api/live", terms);
    if (runRevision !== revision) return;
    activeTerms = { ...terms, after: result.at };
    renderAnalysis(result);
  } catch (error) {
    if (runRevision === revision) say("replay-status", error.message, true);
  } finally {
    button.disabled = false;
  }
});

payButton.addEventListener("click", async () => {
  const offer = currentOffer;
  if (!offer?.canPay || !window.confirm(`Pay ${format.format(offer.price / 100_000_000)} test HBAR to ${offer.provider} (${offer.payee}) for a quote?`)) return;
  payButton.disabled = true;
  try {
    const { report } = await api("/api/research", { id: offer.id, confirm: true });
    if (offer !== currentOffer) return;
    say("research-note", `Signed quote received. Cost: ${format.format(report.price / 100_000_000)} test HBAR.`);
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
    say("paid", amount(receipt.amount, receipt.symbol));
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

if (linked) {
  setup.elements.jar.value = linked.jar;
  setup.elements.chainId.value = linked.chainId;
  renderLinked();
  fillJar(linked);
}
window.addEventListener("hashchange", setPage);
setPage();
renderHistory();
