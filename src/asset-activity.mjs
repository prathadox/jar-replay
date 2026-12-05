import { formatUnits, parseAbiItem } from "viem";
import { jarAddress, network, tokenInfo } from "./contracts.mjs";
import { InputError } from "./replay.mjs";
import { sample } from "./case.mjs";

const transfer = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)");

export async function assetActivity(input) {
  const context = network(input?.chainId, { archive: input?.historical === true });
  const jar = jarAddress(input?.jar);
  const token = jarAddress(input?.token);
  if (typeof input?.block !== "string" || !/^\d{1,14}$/.test(input.block)) {
    throw new InputError("Run an analysis before opening asset activity.");
  }
  const snapshotBlock = BigInt(input.block);
  const example = input.historical === true && context.chain.id === 1 && jar.toLowerCase() === sample.jar &&
    snapshotBlock === sample.block;
  const toBlock = example ? snapshotBlock + 1n : snapshotBlock;
  const fromBlock = toBlock > 600n ? toBlock - 600n : 0n;
  const options = { address: token, event: transfer, fromBlock, toBlock, strict: true };
  const [meta, incoming, outgoing] = await Promise.all([
    tokenInfo(context.client, toBlock, token),
    context.client.getLogs({ ...options, args: { to: jar } }),
    context.client.getLogs({ ...options, args: { from: jar } }),
  ]);
  const unique = new Map([...incoming, ...outgoing].map((log) => [`${log.transactionHash}:${log.logIndex}`, log]));
  const logs = [...unique.values()].sort((a, b) =>
    a.blockNumber === b.blockNumber ? b.logIndex - a.logIndex : a.blockNumber > b.blockNumber ? -1 : 1,
  ).slice(0, 16).map((log) => {
    const sent = log.args.from.toLowerCase() === jar.toLowerCase();
    const received = log.args.to.toLowerCase() === jar.toLowerCase();
    return {
      direction: sent && received ? "Self-transfer" : sent ? "Out" : "In",
      amount: formatUnits(log.args.value, meta.decimals), symbol: meta.symbol,
      tx: log.transactionHash, block: log.blockNumber.toString(),
      explorer: `${context.explorer}/tx/${log.transactionHash}`,
    };
  });
  return { logs, fromBlock: fromBlock.toString(), toBlock: toBlock.toString(), symbol: meta.symbol };
}
