// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IDemoTokenJar {
    function release(address[] calldata assets, address recipient) external;
}

interface IDemoFeeController {
    function feeConfig() external view returns (uint256 bps, address recipient);
}

/// @notice Small, Sepolia-only implementation of the app's ExchangeReleaser boundary.
/// @dev It deliberately implements the interface consumed by Jar Replay, not every TJAR feature.
contract DemoExchangeReleaser {
    error Unauthorized();
    error InvalidAddress();
    error InvalidConfig();
    error InvalidNonce();
    error TooManyAssets();
    error FeeExceedsMax();
    error TransferFailed(address token);
    error ReentrantCall();

    uint256 private constant BPS = 10_000;
    address public immutable TOKEN_JAR;
    address public immutable FEE_CONTROLLER;

    address public owner;
    address public configSetter;
    address public resource;
    address public resourceRecipient;
    uint256 public threshold;
    uint256 public maxReleaseLength;
    uint256 public nonce;
    uint256 private lockState = 1;

    event Released(
        uint256 indexed nonce,
        address indexed recipient,
        address indexed resource,
        address resourceRecipient,
        uint256 threshold,
        uint256 fee,
        address feeRecipient,
        address[] assets
    );
    event ConfigSet(address resource, address resourceRecipient, uint256 threshold, uint256 maxReleaseLength);
    event ConfigSetterSet(address indexed previousSetter, address indexed newSetter);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);

    modifier nonReentrant() {
        if (lockState != 1) revert ReentrantCall();
        lockState = 2;
        _;
        lockState = 1;
    }

    modifier onlyOwner() {
        if (msg.sender != owner) revert Unauthorized();
        _;
    }

    modifier onlyConfigSetterOrOwner() {
        if (msg.sender != owner && msg.sender != configSetter) revert Unauthorized();
        _;
    }

    constructor(
        address resource_,
        uint256 threshold_,
        uint256 maxReleaseLength_,
        address tokenJar_,
        address resourceRecipient_,
        address feeController_,
        address owner_
    ) {
        if (owner_ == address(0) || tokenJar_ == address(0) || feeController_ == address(0)) {
            revert InvalidAddress();
        }
        TOKEN_JAR = tokenJar_;
        FEE_CONTROLLER = feeController_;
        owner = owner_;
        emit OwnershipTransferred(address(0), owner_);
        _setConfig(resource_, resourceRecipient_, threshold_, maxReleaseLength_);
    }

    function setConfig(address resource_, address recipient_, uint256 threshold_, uint256 maxLength_)
        external
        onlyConfigSetterOrOwner
    {
        _setConfig(resource_, recipient_, threshold_, maxLength_);
        ++nonce;
    }

    function setConfigSetter(address setter) external onlyOwner {
        emit ConfigSetterSet(configSetter, setter);
        configSetter = setter;
    }

    function transferOwnership(address next) external onlyOwner {
        if (next == address(0)) revert InvalidAddress();
        emit OwnershipTransferred(owner, next);
        owner = next;
    }

    function release(uint256 expectedNonce, address[] calldata assets, address recipient, uint256 maxFee)
        external
        nonReentrant
    {
        if (expectedNonce != nonce) revert InvalidNonce();
        if (recipient == address(0)) revert InvalidAddress();
        if (assets.length > maxReleaseLength) revert TooManyAssets();
        ++nonce;

        (uint256 feeBps, address feeRecipient_) = IDemoFeeController(FEE_CONTROLLER).feeConfig();
        uint256 fee = threshold * feeBps / BPS;
        if (fee > maxFee) revert FeeExceedsMax();
        _safeTransferFrom(resource, msg.sender, resourceRecipient, threshold);
        if (fee != 0) _safeTransferFrom(resource, msg.sender, feeRecipient_, fee);
        IDemoTokenJar(TOKEN_JAR).release(assets, recipient);
        emit Released(expectedNonce, recipient, resource, resourceRecipient, threshold, fee, feeRecipient_, assets);
    }

    function releaseCost() external view returns (uint256 total, uint256 fee) {
        (uint256 feeBps,) = IDemoFeeController(FEE_CONTROLLER).feeConfig();
        fee = threshold * feeBps / BPS;
        total = threshold + fee;
    }

    function _setConfig(address resource_, address recipient_, uint256 threshold_, uint256 maxLength_) private {
        if (resource_ == address(0) || resource_.code.length == 0 || recipient_ == address(0)
            || threshold_ == 0 || maxLength_ == 0 || recipient_ == TOKEN_JAR || recipient_ == address(this)) {
            revert InvalidConfig();
        }
        resource = resource_;
        resourceRecipient = recipient_;
        threshold = threshold_;
        maxReleaseLength = maxLength_;
        emit ConfigSet(resource_, recipient_, threshold_, maxLength_);
    }

    function _safeTransferFrom(address token, address from, address to, uint256 amount) private {
        (bool ok, bytes memory result) = token.call(
            abi.encodeWithSignature("transferFrom(address,address,uint256)", from, to, amount)
        );
        if (!ok || (result.length != 0 && !abi.decode(result, (bool)))) revert TransferFailed(token);
    }
}
