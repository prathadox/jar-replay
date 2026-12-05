import { decodeEventLog, formatUnits, parseAbi } from "viem";
import { readJarTerms, releaserAbi } from "./contracts.mjs";
import { InputError } from "./replay.mjs";

const transferAbi = parseAbi(["event Transfer(address indexed from, address indexed to, uint256 value)"]);
const txPattern = /^0x[0-9a-f]{64}$/i;
const same = (actual, expected) => actual.toLowerCase() === expected.toLowerCase();

function events(logs, address, abi, eventName) {
  return logs.filter((log) => same(log.address, address)).flatMap((log) => {
    try {
      const parsed = decodeEventLog({ abi, eventName, topics: log.topics, data: log.data });
      return [{ ...parsed.args, logIndex: log.logIndex }];
    } catch { return []; }
  });
}

export function payoutFromLogs(logs, terms) {
  const releases = events(logs, terms.releaser, releaserAbi, "Released").filter((entry) =>
    same(entry.resource, terms.token.address) && same(entry.resourceRecipient, terms.treasury));
  if (releases.length !== 1) throw new InputError("This transaction must contain exactly one release for the selected jar and treasury.");
  const [release] = releases;
  const payments = events(logs, terms.token.address, transferAbi, "Transfer").filter((entry) =>
    entry.logIndex < release.logIndex && same(entry.to, terms.treasury));
  if (payments.length !== 1 || payments[0].value !== release.threshold || release.threshold === 0n) {
    throw new InputError("The token transfer could not be uniquely matched to the release amount.");
  }
  return { amount: payments[0].value, assetsReleased: release.assets.length };
}

export async function verifyContractReceipt(context, jar, deadline, floor, transaction, parseAmount, start, archivedTerms) {
  if (typeof transaction !== "string" || !txPattern.test(transaction)) throw new InputError("Enter a valid transaction hash.");
  const receipt = await context.client.getTransactionReceipt({ hash: transaction.toLowerCase() });
  if (receipt.status !== "success") throw new InputError("This transaction did not succeed.");
  const recorded = archivedTerms?.block === receipt.blockNumber ? archivedTerms : null;
  const [terms, at] = await Promise.all([
    recorded ?? readJarTerms(context.client, jar, receipt.blockNumber),
    recorded ? Date.parse(recorded.releaseAt)
      : context.client.getBlock({ blockNumber: receipt.blockNumber }).then((block) => Number(block.timestamp) * 1000),
  ]);
  const observed = payoutFromLogs(receipt.logs, terms);
  const meetsFloor = observed.amount >= parseAmount(floor, terms.token.decimals, "the minimum payout");
  return {
    tx: receipt.transactionHash, block: receipt.blockNumber.toString(), timestamp: new Date(at).toISOString(),
    amount: formatUnits(observed.amount, terms.token.decimals), symbol: terms.token.symbol,
    assetsReleased: observed.assetsReleased, treasury: terms.treasury,
    matchesMandate: start === null ? null : meetsFloor && at >= start && at <= deadline,
    explorer: `${context.explorer}/tx/${receipt.transactionHash}`,
  };
}
