// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice Minimal Sepolia demo jar with the Uniswap Token Jar read/release boundary.
/// @dev This fixture has no production fee-source integrations or rescue authority.
contract DemoTokenJar {
    error Unauthorized();
    error InvalidAddress();
    error AssetCallFailed(address asset);

    address public owner;
    address public releaser;

    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);
    event ReleaserSet(address indexed previousReleaser, address indexed newReleaser);

    modifier onlyOwner() {
        if (msg.sender != owner) revert Unauthorized();
        _;
    }

    modifier onlyReleaser() {
        if (msg.sender != releaser) revert Unauthorized();
        _;
    }

    constructor(address owner_) {
        if (owner_ == address(0)) revert InvalidAddress();
        owner = owner_;
        emit OwnershipTransferred(address(0), owner_);
    }

    function setReleaser(address next) external onlyOwner {
        if (next == address(0) || next.code.length == 0) revert InvalidAddress();
        emit ReleaserSet(releaser, next);
        releaser = next;
    }

    function transferOwnership(address next) external onlyOwner {
        if (next == address(0)) revert InvalidAddress();
        emit OwnershipTransferred(owner, next);
        owner = next;
    }

    function release(address[] calldata assets, address recipient) external onlyReleaser {
        if (recipient == address(0)) revert InvalidAddress();
        for (uint256 i; i < assets.length; ++i) {
            address asset = assets[i];
            (bool readOk, bytes memory balanceData) = asset.staticcall(
                abi.encodeWithSignature("balanceOf(address)", address(this))
            );
            if (!readOk || balanceData.length < 32) revert AssetCallFailed(asset);
            uint256 balance = abi.decode(balanceData, (uint256));
            if (balance == 0) continue;
            (bool sent, bytes memory result) = asset.call(
                abi.encodeWithSignature("transfer(address,uint256)", recipient, balance)
            );
            if (!sent || (result.length != 0 && !abi.decode(result, (bool)))) {
                revert AssetCallFailed(asset);
            }
        }
    }
}
