// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {DemoERC20} from "../src/DemoERC20.sol";
import {DemoExchangeReleaser} from "../src/DemoExchangeReleaser.sol";
import {DemoFeeController} from "../src/DemoFeeController.sol";
import {DemoTokenJar} from "../src/DemoTokenJar.sol";

contract DemoExchangeReleaserTest {
    function testReleasePaysTreasuryAndSweepsJarAsset() external {
        address treasury = address(0xBEEF);
        address searcher = address(this);
        DemoERC20 resource = new DemoERC20("Demo USD", "JUSD", 6, searcher);
        DemoERC20 asset = new DemoERC20("Demo Asset", "JRA", 18, searcher);
        DemoFeeController fees = new DemoFeeController(searcher);
        DemoTokenJar jar = new DemoTokenJar(searcher);
        DemoExchangeReleaser releaser = new DemoExchangeReleaser(
            address(resource), 1_000_000_000, 12, address(jar), treasury, address(fees), searcher
        );
        jar.setReleaser(address(releaser));
        resource.mint(searcher, 1_000_000_000);
        asset.mint(address(jar), 5 ether);
        require(resource.approve(address(releaser), 1_000_000_000), "approval failed");

        address[] memory assets = new address[](1);
        assets[0] = address(asset);
        releaser.release(0, assets, searcher, 0);

        require(resource.balanceOf(treasury) == 1_000_000_000, "threshold missed treasury");
        require(asset.balanceOf(searcher) == 5 ether, "jar assets not delivered");
        require(asset.balanceOf(address(jar)) == 0, "jar was not swept");
        require(releaser.nonce() == 1, "nonce not advanced");
    }

    function testConfigChangeInvalidatesPriorReleaseNonce() external {
        address owner = address(this);
        DemoERC20 resource = new DemoERC20("Demo USD", "JUSD", 6, owner);
        DemoFeeController fees = new DemoFeeController(owner);
        DemoTokenJar jar = new DemoTokenJar(owner);
        DemoExchangeReleaser releaser = new DemoExchangeReleaser(
            address(resource), 1_000_000, 12, address(jar), address(0xBEEF), address(fees), owner
        );
        jar.setReleaser(address(releaser));
        releaser.setConfig(address(resource), address(0xBEEF), 2_000_000, 12);
        require(releaser.nonce() == 1, "config change left stale nonce valid");
        require(releaser.threshold() == 2_000_000, "config change not applied");
    }
}
