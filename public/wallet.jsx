import { ConnectButton, RainbowKitProvider, connectorsForWallets, lightTheme } from "@rainbow-me/rainbowkit";
import { injectedWallet, phantomWallet, rabbyWallet } from "@rainbow-me/rainbowkit/wallets";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React, { useEffect } from "react";
import { createRoot } from "react-dom/client";
import { WagmiProvider, createConfig, http, useAccount } from "wagmi";
import { arbitrum, base, mainnet, optimism, sepolia } from "wagmi/chains";
import "@rainbow-me/rainbowkit/styles.css";

const chains = [mainnet, base, arbitrum, optimism, sepolia];
// All listed connectors use browser injection. No WalletConnect relay is configured.
const connectors = connectorsForWallets(
  [{ groupName: "Browser wallets", wallets: [phantomWallet, rabbyWallet, injectedWallet] }],
  { appName: "Jar Replay", projectId: "" },
);
const config = createConfig({
  chains,
  connectors,
  transports: Object.fromEntries(chains.map((chain) => [chain.id, http()])),
});
const theme = lightTheme({ accentColor: "#851c35", accentColorForeground: "white", borderRadius: "medium", fontStack: "system" });
theme.fonts.body = '"Hanken Grotesk", system-ui, sans-serif';
const queryClient = new QueryClient();

function WalletButton() {
  const { address, isConnected } = useAccount();
  useEffect(() => {
    window.dispatchEvent(new CustomEvent("jar-wallet-change", { detail: isConnected ? address : null }));
  }, [address, isConnected]);

  return <ConnectButton.Custom>
    {({ account, chain, mounted, openAccountModal, openConnectModal, openChainModal }) => {
      if (!mounted || !account || !chain) {
        return <button className="secondary" type="button" onClick={openConnectModal} disabled={!mounted}>Connect wallet</button>;
      }
      if (chain.unsupported) {
        return <button className="secondary" type="button" onClick={openChainModal}>Switch network</button>;
      }
      return <button className="secondary mono" type="button" onClick={openAccountModal}>{account.displayName}</button>;
    }}
  </ConnectButton.Custom>;
}

createRoot(document.getElementById("wallet")).render(
  <WagmiProvider config={config}>
    <QueryClientProvider client={queryClient}>
      <RainbowKitProvider theme={theme} modalSize="compact" showRecentTransactions={false}>
        <WalletButton />
      </RainbowKitProvider>
    </QueryClientProvider>
  </WagmiProvider>,
);
