// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Script, console} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {RivalyRooms} from "../src/RivalyRooms.sol";
import {RivalyTransfers} from "../src/RivalyTransfers.sol";
import {TestUSDC} from "../src/TestUSDC.sol";
import {ISignatureTransfer} from "../src/interfaces/ISignatureTransfer.sol";

/// Deploys Rivaly's contracts. The broadcaster becomes the owner (testnet:
/// the deployer key; mainnet: hand ownership to the Safe in two steps).
///
/// Env:
///   RELAYER, RESOLVER, TREASURY   addresses (required)
///   USDC                          token address; if unset, Test USDC is deployed (testnet only)
///
/// Caps are SPEC §3's testnet start. Mainnet sets tight caps at the audit gate.
contract Deploy is Script {
    address internal constant PERMIT2 = 0x000000000022D473030F116dDEE9F6B43aC78BA3;

    function run() external {
        address relayer = vm.envAddress("RELAYER");
        address resolver = vm.envAddress("RESOLVER");
        address treasury = vm.envAddress("TREASURY");
        address usdc = vm.envOr("USDC", address(0));
        require(PERMIT2.code.length > 0, "Permit2 missing on this chain");

        vm.startBroadcast();
        address owner = msg.sender;
        if (usdc == address(0)) {
            require(block.chainid != 99901, "no Test USDC on mainnet");
            usdc = address(new TestUSDC(owner));
        }
        RivalyRooms rooms = new RivalyRooms(
            IERC20(usdc),
            ISignatureTransfer(PERMIT2),
            owner,
            relayer,
            resolver,
            treasury,
            RivalyRooms.Caps({
                minStakeCents: 100,
                maxStakeCents: 100_000_000,
                maxPoolCents: 10_000_000_000,
                maxTotalHeldCents: type(uint64).max
            })
        );
        RivalyTransfers transfers = new RivalyTransfers(IERC20(usdc), ISignatureTransfer(PERMIT2), address(rooms));
        vm.stopBroadcast();

        console.log("chain", block.chainid);
        console.log("owner", owner);
        console.log("USDC", usdc);
        console.log("RivalyRooms", address(rooms));
        console.log("RivalyTransfers", address(transfers));
    }
}
