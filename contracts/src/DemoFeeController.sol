// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice Owner-controlled zero-fee controller for the Sepolia demo releaser.
contract DemoFeeController {
    error Unauthorized();
    error InvalidAddress();
    error FeeTooHigh();
    error MissingFeeRecipient();

    address public owner;
    uint256 public feeBps;
    address public feeRecipient;

    event FeeBpsSet(uint256 previousBps, uint256 newBps);
    event FeeRecipientSet(address indexed previousRecipient, address indexed newRecipient);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);

    modifier onlyOwner() {
        if (msg.sender != owner) revert Unauthorized();
        _;
    }

    constructor(address owner_) {
        if (owner_ == address(0)) revert InvalidAddress();
        owner = owner_;
        emit OwnershipTransferred(address(0), owner_);
    }

    function feeConfig() external view returns (uint256 bps, address recipient) {
        return (feeBps, feeRecipient);
    }

    function setFeeBps(uint256 nextBps) external onlyOwner {
        if (nextBps > 1_000) revert FeeTooHigh();
        if (nextBps != 0 && feeRecipient == address(0)) revert MissingFeeRecipient();
        emit FeeBpsSet(feeBps, nextBps);
        feeBps = nextBps;
    }

    function setFeeRecipient(address nextRecipient) external onlyOwner {
        if (nextRecipient == address(0)) revert InvalidAddress();
        emit FeeRecipientSet(feeRecipient, nextRecipient);
        feeRecipient = nextRecipient;
    }

    function transferOwnership(address next) external onlyOwner {
        if (next == address(0)) revert InvalidAddress();
        emit OwnershipTransferred(owner, next);
        owner = next;
    }
}
