// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC20Permit} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Permit.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

/// @title Test USDC (testnet only, never mainnet)
/// @notice Behaves like Elysium's USDC where Rivaly touches it: 6 decimals and
/// EIP-2612 permit. Only the owner can mint (the welcome wallet, for sign-up grants).
contract TestUSDC is ERC20, ERC20Permit, Ownable {
    constructor(address owner_) ERC20("Test USDC", "tUSDC") ERC20Permit("Test USDC") Ownable(owner_) {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external onlyOwner {
        _mint(to, amount);
    }
}
