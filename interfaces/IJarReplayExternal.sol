// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

// Read/write boundary for an existing deployment. The operator owns all writes.
interface IReplayJar {
    function releaser() external view returns (address);
}

interface IReplayExchangeReleaser {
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

    function TOKEN_JAR() external view returns (address);
    function FEE_CONTROLLER() external view returns (address);
    function resource() external view returns (address);
    function resourceRecipient() external view returns (address);
    function threshold() external view returns (uint256);
    function maxReleaseLength() external view returns (uint256);
    function nonce() external view returns (uint256);
    function releaseCost() external view returns (uint256 total, uint256 fee);
    function setConfig(address resource_, address recipient_, uint256 threshold_, uint256 maxReleaseLength_) external;
    function release(uint256 nonce_, address[] calldata assets, address recipient_, uint256 maxFee) external;
}
