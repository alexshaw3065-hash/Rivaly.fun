// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Base} from "./Base.t.sol";
import {RivalyRooms} from "../src/RivalyRooms.sol";
import {RivalyTransfers} from "../src/RivalyTransfers.sol";
import {ISignatureTransfer} from "../src/interfaces/ISignatureTransfer.sol";
import {UsdcPermit} from "../src/interfaces/IUsdcPermit.sol";

/// Gasless sends (SPEC §8) and Test USDC (§9).
contract RivalyTransfersTest is Base {
    bytes4 internal constant INVALID_SIGNER = bytes4(keccak256("InvalidSigner()"));
    bytes4 internal constant INVALID_NONCE = bytes4(keccak256("InvalidNonce()"));

    User internal alice;
    address internal dest = makeAddr("dest");

    function setUp() public override {
        super.setUp();
        alice = user("alice", 100);
    }

    function signSend(User memory u, uint256 amount, address to, uint256 nonce)
        internal
        view
        returns (ISignatureTransfer.PermitTransferFrom memory permit, bytes memory sig)
    {
        permit = ISignatureTransfer.PermitTransferFrom({
            permitted: ISignatureTransfer.TokenPermissions({token: address(usdc), amount: amount}),
            nonce: nonce,
            deadline: block.timestamp + 10 minutes
        });
        sig = signWitness(
            u.key, permit, address(transfers), keccak256(abi.encode(transfers.SEND_TYPEHASH(), to)), transfers.SEND_WITNESS_TYPE()
        );
    }

    function test_constructor() public {
        assertEq(address(transfers.USDC()), address(usdc));
        assertEq(address(transfers.PERMIT2()), PERMIT2_ADDR);
        assertEq(transfers.ROOMS(), address(rooms));
        vm.expectRevert(RivalyTransfers.BadAddress.selector);
        new RivalyTransfers(IERC20(address(usdc)), permit2, address(0));
        vm.expectRevert(RivalyTransfers.BadAddress.selector);
        new RivalyTransfers(IERC20(makeAddr("nocode")), permit2, address(rooms));
        vm.expectRevert(RivalyTransfers.BadAddress.selector);
        new RivalyTransfers(IERC20(address(usdc)), ISignatureTransfer(makeAddr("nocode")), address(rooms));
    }

    function test_send() public {
        (ISignatureTransfer.PermitTransferFrom memory p, bytes memory sig) = signSend(alice, 25 * 1e6, dest, 1);
        vm.expectEmit(address(transfers));
        emit RivalyTransfers.Sent(alice.addr, dest, 25 * 1e6);
        vm.prank(relayer); // anyone may submit; Rivaly's relayer pays the gas
        transfers.send(p, alice.addr, dest, sig);
        assertEq(bal(dest), 25 * 1e6);
        assertEq(bal(alice.addr), 75 * 1e6);
        assertEq(bal(address(transfers)), 0);
    }

    function test_send_destinationIsBound() public {
        (ISignatureTransfer.PermitTransferFrom memory p, bytes memory sig) = signSend(alice, 25 * 1e6, dest, 1);
        vm.expectRevert(INVALID_SIGNER);
        transfers.send(p, alice.addr, makeAddr("thief"), sig);
        // A bigger amount fails too.
        p.permitted.amount = 26 * 1e6;
        vm.expectRevert(INVALID_SIGNER);
        transfers.send(p, alice.addr, dest, sig);
    }

    function test_send_cannotReplay() public {
        (ISignatureTransfer.PermitTransferFrom memory p, bytes memory sig) = signSend(alice, 1e6, dest, 1);
        transfers.send(p, alice.addr, dest, sig);
        vm.expectRevert(INVALID_NONCE);
        transfers.send(p, alice.addr, dest, sig);
    }

    function test_send_refusals() public {
        (ISignatureTransfer.PermitTransferFrom memory p, bytes memory sig) = signSend(alice, 1e6, dest, 1);
        // Copies, not references: changing one must not change `p`.
        ISignatureTransfer.PermitTransferFrom memory wrong = _copy(p);
        wrong.permitted.token = address(0xBEEF);
        vm.expectRevert(RivalyTransfers.WrongToken.selector);
        transfers.send(wrong, alice.addr, dest, sig);
        wrong = _copy(p);
        wrong.permitted.amount = 0;
        vm.expectRevert(RivalyTransfers.BadAmount.selector);
        transfers.send(wrong, alice.addr, dest, sig);
        vm.expectRevert(RivalyTransfers.BadAddress.selector);
        transfers.send(p, alice.addr, address(0), sig);
        vm.expectRevert(RivalyTransfers.BadAddress.selector);
        transfers.send(p, alice.addr, address(transfers), sig);
        vm.expectRevert(RivalyTransfers.BadAddress.selector);
        transfers.send(p, alice.addr, address(rooms), sig);
    }

    function test_send_aStakeSignatureCantBeUsedToSend() public {
        RivalyRooms.Stake memory s = terms(roomId(1), 1, 1_000);
        Signed memory st = signStakeFor(alice, s, address(transfers), 9, block.timestamp + 60);
        vm.expectRevert(INVALID_SIGNER);
        transfers.send(st.permit, alice.addr, dest, st.sig);
    }

    function test_send_aSendSignatureCantBeUsedToStake() public {
        (ISignatureTransfer.PermitTransferFrom memory p, bytes memory sig) = signSend(alice, 10 * 1e6, dest, 3);
        vm.prank(relayer);
        vm.expectRevert(INVALID_SIGNER);
        rooms.stake(terms(roomId(1), 1, 1_000), alice.addr, p, sig);
    }

    function test_sendWithUsdcPermit_firstTimeUser() public {
        User memory fresh = freshUser("fresh", 50);
        (ISignatureTransfer.PermitTransferFrom memory p, bytes memory sig) = signSend(fresh, 50 * 1e6, dest, 1);
        UsdcPermit memory up = usdcPermit(fresh, type(uint256).max, block.timestamp + 1 hours);
        transfers.sendWithUsdcPermit(p, fresh.addr, dest, sig, up);
        assertEq(bal(dest), 50 * 1e6);
        // The same permit again (already used) is harmless.
        (p, sig) = signSend(fresh, 0, dest, 2);
        p.permitted.amount = 0;
        vm.expectRevert(RivalyTransfers.BadAmount.selector);
        transfers.sendWithUsdcPermit(p, fresh.addr, dest, sig, up);
    }

    function test_sendWithUsdcPermit_frontRunPermitStillSends() public {
        User memory fresh = freshUser("fresh", 50);
        (ISignatureTransfer.PermitTransferFrom memory p, bytes memory sig) = signSend(fresh, 5 * 1e6, dest, 1);
        UsdcPermit memory up = usdcPermit(fresh, type(uint256).max, block.timestamp + 1 hours);
        usdc.permit(fresh.addr, PERMIT2_ADDR, up.value, up.deadline, up.v, up.r, up.s);
        transfers.sendWithUsdcPermit(p, fresh.addr, dest, sig, up);
        assertEq(bal(dest), 5 * 1e6);
    }

    function _copy(ISignatureTransfer.PermitTransferFrom memory p)
        internal
        pure
        returns (ISignatureTransfer.PermitTransferFrom memory)
    {
        return ISignatureTransfer.PermitTransferFrom({
            permitted: ISignatureTransfer.TokenPermissions({token: p.permitted.token, amount: p.permitted.amount}),
            nonce: p.nonce,
            deadline: p.deadline
        });
    }

    // ── Test USDC ────────────────────────────────────────────────────────

    function test_testUsdc() public {
        assertEq(usdc.decimals(), 6);
        assertEq(usdc.name(), "Test USDC");
        assertEq(usdc.symbol(), "tUSDC");
        vm.prank(alice.addr);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, alice.addr));
        usdc.mint(alice.addr, 1);
        usdc.mint(dest, 7);
        assertEq(bal(dest), 7);
    }
}
