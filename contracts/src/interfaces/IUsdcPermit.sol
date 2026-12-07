// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// @notice A user's one-time EIP-2612 permit letting Permit2 move their USDC.
/// The owner (the user) and spender (Permit2) are filled in by the contract,
/// never taken from the caller.
struct UsdcPermit {
    uint256 value;
    uint256 deadline;
    uint8 v;
    bytes32 r;
    bytes32 s;
}
