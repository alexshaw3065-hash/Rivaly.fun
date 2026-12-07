// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Script, console} from "forge-std/Script.sol";
import {RivalyRooms} from "../src/RivalyRooms.sol";
import {RivalyTransfers} from "../src/RivalyTransfers.sol";
import {TestUSDC} from "../src/TestUSDC.sol";
import {ISignatureTransfer} from "../src/interfaces/ISignatureTransfer.sol";
import {UsdcPermit} from "../src/interfaces/IUsdcPermit.sol";

/// End-to-end run on Elysium testnet against the deployed contracts, with
/// Test USDC only. Users never send a transaction: they sign, and the relayer
/// submits (as the app will). Four stages, because real time has to pass:
///
///   STAGE=1  now          mint, stakes (first one with the USDC permit), a refund before lock
///   STAGE=2  after lock   results: R1 yes, R2 void, R3 no (nobody backed it), R4 yes then corrected to no
///   STAGE=3  +30 minutes  settle, pay everyone, host fees, Rivaly's fee, a gasless withdraw
///   STAGE=4  +1 day       R5 (never resolved) voided by anyone after expiry, refunds; escrow ends empty
///
/// Expected payouts come from the app's planSettlement (src/lib/settlement/payouts.ts):
///   R1 yes: A 1593, B 4782, C 0, Rivaly 75, host 50   R2 void: A 500, C 500
///   R3 no:  A 700, B 300 (refund)                    R4 no:   A 0, C 1950, Rivaly 30, host 20
///   R5 void: A 400, C 600
///
/// Env: STAGE, RUN (a number naming this run's rooms), E2E_SEED (test users' keys),
///      RELAYER_KEY, RESOLVER_KEY, OWNER_KEY, ROOMS, TRANSFERS.
contract E2E is Script {
    uint256 internal constant UNITS = 10_000;
    uint256 internal constant START_CENTS = 100_000; // $1,000 each
    uint16 internal constant RIVALY_BPS = 300;
    uint16 internal constant HOST_BPS = 200;

    RivalyRooms internal rooms;
    RivalyTransfers internal transfers;
    TestUSDC internal usdc;
    ISignatureTransfer internal permit2;
    uint256 internal relayerKey;
    uint256 internal resolverKey;
    uint256 internal ownerKey;
    uint256 internal run_;
    uint256 internal seed;
    uint256 internal nonceN;
    uint40 internal lockAt_;
    uint40 internal expiresAt_;

    struct U {
        address addr;
        uint256 key;
    }

    U internal A;
    U internal B;
    U internal C;
    U internal D;
    U internal H; // the rooms' host

    function run() external {
        rooms = RivalyRooms(vm.envAddress("ROOMS"));
        transfers = RivalyTransfers(vm.envAddress("TRANSFERS"));
        usdc = TestUSDC(address(rooms.USDC()));
        permit2 = rooms.PERMIT2();
        relayerKey = vm.envUint("RELAYER_KEY");
        resolverKey = vm.envUint("RESOLVER_KEY");
        ownerKey = vm.envUint("OWNER_KEY");
        run_ = vm.envUint("RUN");
        seed = vm.envUint("E2E_SEED");
        A = _user("A");
        B = _user("B");
        C = _user("C");
        D = _user("D");
        H = _user("H");
        console.log("run", run_);
        console.log("A", A.addr);
        console.log("B", B.addr);
        console.log("C", C.addr);
        console.log("D", D.addr);
        console.log("H (host)", H.addr);

        uint256 stage = vm.envUint("STAGE");
        if (stage == 1) _stage1();
        else if (stage == 2) _stage2();
        else if (stage == 3) _stage3();
        else if (stage == 4) _stage4();
        else revert("STAGE 1-4");
    }

    // ── Stage 1: stakes ──────────────────────────────────────────────────

    function _stage1() internal {
        require(rooms.room(_id(1)).lockAt == 0, "run already used: pick a new RUN");
        uint40 lockAt = uint40(block.timestamp + 10 minutes);
        uint40 expiresAt = lockAt + 1 days;
        lockAt_ = lockAt;
        expiresAt_ = expiresAt;

        vm.startBroadcast(ownerKey);
        U[4] memory people = [A, B, C, D];
        for (uint256 i; i < 4; ++i) {
            usdc.mint(people[i].addr, START_CENTS * UNITS);
        }
        vm.stopBroadcast();

        vm.startBroadcast(relayerKey);
        // First stake of each user carries the one-time USDC permit for Permit2.
        _stake(A, 1, 1, 1000, true);
        _stake(B, 1, 1, 3000, true);
        _stake(C, 1, 2, 2500, true);
        _stake(D, 1, 1, 200, true);
        _stake(A, 2, 1, 500, false);
        _stake(C, 2, 2, 500, false);
        _stake(A, 3, 1, 700, false);
        _stake(B, 3, 1, 300, false);
        _stake(A, 4, 1, 1000, false);
        _stake(C, 4, 2, 1000, false);
        _stake(A, 5, 1, 400, false);
        _stake(C, 5, 2, 600, false);
        // D's stake "landed but couldn't be recorded": refunded before kick-off.
        rooms.refundStake(_id(1), D.addr);
        vm.stopBroadcast();

        _eq(rooms.room(_id(1)).yesCents, 4000, "R1 yes pool after refund");
        _eq(rooms.room(_id(1)).noCents, 2500, "R1 no pool");
        _eq(_cents(D.addr), START_CENTS, "D refunded in full");
        _eq(_cents(A.addr), START_CENTS - 3600, "A staked 36.00");
        _eq(rooms.liabilitiesCents(), 11500, "escrow owes every open stake");
        _eq(_cents(address(rooms)), 11500, "escrow holds every open stake");
        console.log("STAGE 1 OK. Stakes lock at (unix):", lockAt);
        console.log("R5 expires at (unix):", expiresAt);
    }

    // ── Stage 2: results ─────────────────────────────────────────────────

    function _stage2() internal {
        require(block.timestamp >= rooms.room(_id(1)).lockAt, "too early: wait for lock");
        vm.startBroadcast(resolverKey);
        rooms.resolve(_id(1), RivalyRooms.Outcome.Yes);
        rooms.resolve(_id(2), RivalyRooms.Outcome.Void);
        rooms.resolve(_id(3), RivalyRooms.Outcome.No);
        rooms.resolve(_id(4), RivalyRooms.Outcome.Yes);
        vm.stopBroadcast();

        vm.startBroadcast(ownerKey);
        rooms.correctResult(_id(4), RivalyRooms.Outcome.No);
        vm.stopBroadcast();

        require(rooms.room(_id(4)).outcome == RivalyRooms.Outcome.No && rooms.room(_id(4)).corrected, "R4 corrected");
        console.log("STAGE 2 OK. Payable from (unix):", rooms.payableAt(_id(1)));
    }

    // ── Stage 3: settle and pay ──────────────────────────────────────────

    function _stage3() internal {
        require(block.timestamp >= rooms.payableAt(_id(4)), "too early: correction window still open");
        uint256 treasuryBefore = _cents(rooms.treasury());

        vm.startBroadcast(relayerKey);
        for (uint256 n = 1; n <= 4; ++n) {
            rooms.settle(_id(n), 500);
        }
        vm.stopBroadcast();

        RivalyRooms.RoomView memory r1 = rooms.room(_id(1));
        _eq(r1.rivalyFeeCents, 75, "R1 Rivaly fee");
        _eq(r1.hostFeeCents, 50, "R1 host fee");
        _eq(rooms.owed(_id(1), A.addr), 1593, "R1 A");
        _eq(rooms.owed(_id(1), B.addr), 4782, "R1 B (gets the rounding cent)");
        _eq(rooms.owed(_id(1), C.addr), 0, "R1 C lost");
        _eq(rooms.owed(_id(4), C.addr), 1950, "R4 C after correction");
        _eq(rooms.owed(_id(4), A.addr), 0, "R4 A after correction");
        _eq(rooms.room(_id(4)).rivalyFeeCents, 30, "R4 Rivaly fee");
        _eq(rooms.room(_id(4)).hostFeeCents, 20, "R4 host fee");
        _eq(rooms.hostBalanceCents(H.addr), 70, "host balance");
        _eq(rooms.treasuryAccruedCents(), 105, "Rivaly accrued");

        vm.startBroadcast(relayerKey);
        address[] memory who = new address[](3);
        who[0] = A.addr;
        who[1] = B.addr;
        who[2] = C.addr;
        for (uint256 n = 1; n <= 4; ++n) {
            rooms.claimMany(_id(n), who);
        }
        rooms.claimHostFees(H.addr);
        rooms.collectTreasury();
        // Gasless withdraw: B signs "send $10 to D"; the relayer submits it.
        _send(B, D.addr, 1000);
        vm.stopBroadcast();

        _eq(_cents(A.addr), START_CENTS - 400 - 1000 - 1000 + 1593, "A final (R5 still open)");
        _eq(_cents(B.addr), START_CENTS + 1782 - 1000, "B final");
        _eq(_cents(C.addr), START_CENTS - 600 - 2500 + 950, "C final (R5 still open)");
        _eq(_cents(D.addr), START_CENTS + 1000, "D final");
        _eq(_cents(H.addr), 70, "host paid");
        _eq(_cents(rooms.treasury()) - treasuryBefore, 105, "Rivaly paid");
        _eq(rooms.liabilitiesCents(), 1000, "only R5 left in escrow");
        _eq(_cents(address(rooms)), 1000, "escrow holds only R5");
        console.log("STAGE 3 OK. R5 can be voided from (unix):", rooms.room(_id(5)).expiresAt);
    }

    // ── Stage 4: expiry ──────────────────────────────────────────────────

    function _stage4() internal {
        require(block.timestamp >= rooms.room(_id(5)).expiresAt, "too early: R5 not expired");
        // Anyone may void an expired room: the owner key here only because it holds gas.
        vm.startBroadcast(ownerKey);
        rooms.voidExpired(_id(5));
        address[] memory who = new address[](2);
        who[0] = A.addr;
        who[1] = C.addr;
        rooms.claimMany(_id(5), who);
        vm.stopBroadcast();

        _eq(_cents(A.addr), START_CENTS - 1000 - 1000 + 1593, "A final");
        _eq(_cents(C.addr), START_CENTS - 2500 + 950, "C final");
        _eq(rooms.liabilitiesCents(), 0, "escrow owes nothing");
        _eq(_cents(address(rooms)), 0, "escrow empty");
        console.log("STAGE 4 OK. Every room finished; escrow empty.");
    }

    // ── Helpers ──────────────────────────────────────────────────────────

    function _user(string memory name) internal view returns (U memory u) {
        u.key = uint256(keccak256(abi.encode(seed, name))) % (type(uint256).max / 2) + 1;
        u.addr = vm.addr(u.key);
    }

    function _id(uint256 n) internal view returns (bytes32) {
        return keccak256(abi.encode("rivaly-e2e", run_, n));
    }

    function _cents(address a) internal view returns (uint256) {
        return usdc.balanceOf(a) / UNITS;
    }

    function _eq(uint256 a, uint256 b, string memory what) internal pure {
        if (a != b) {
            revert(string.concat(what, ": got ", vm.toString(a), ", want ", vm.toString(b)));
        }
    }

    function _nonce() internal returns (uint256) {
        return uint256(keccak256(abi.encode("rivaly-e2e-nonce", run_, nonceN++)));
    }

    function _stake(U memory u, uint256 n, uint8 side, uint64 cents, bool first) internal {
        RivalyRooms.Stake memory s = _terms(n, side, cents);
        ISignatureTransfer.PermitTransferFrom memory p = _permit(uint256(cents) * UNITS);
        bytes32 witness = keccak256(
            abi.encode(
                rooms.STAKE_TYPEHASH(), s.roomId, s.side, s.amountCents, s.host, s.rivalyBps, s.hostBps, s.lockAt, s.expiresAt
            )
        );
        bytes memory sig = _signWitness(u.key, p, address(rooms), witness, rooms.STAKE_WITNESS_TYPE());
        if (!first) {
            rooms.stake(s, u.addr, p, sig);
            return;
        }
        UsdcPermit memory q = _usdcPermit(u);
        rooms.stakeWithUsdcPermit(s, u.addr, p, sig, q);
    }

    function _terms(uint256 n, uint8 side, uint64 cents) internal view returns (RivalyRooms.Stake memory) {
        return RivalyRooms.Stake({
            roomId: _id(n),
            side: side,
            amountCents: cents,
            host: H.addr,
            rivalyBps: RIVALY_BPS,
            hostBps: HOST_BPS,
            lockAt: lockAt_,
            expiresAt: expiresAt_
        });
    }

    function _send(U memory from, address to, uint256 cents) internal {
        ISignatureTransfer.PermitTransferFrom memory p = _permit(cents * UNITS);
        bytes memory sig = _signWitness(
            from.key, p, address(transfers), keccak256(abi.encode(transfers.SEND_TYPEHASH(), to)), transfers.SEND_WITNESS_TYPE()
        );
        transfers.send(p, from.addr, to, sig);
    }

    function _permit(uint256 amount) internal returns (ISignatureTransfer.PermitTransferFrom memory) {
        return ISignatureTransfer.PermitTransferFrom({
            permitted: ISignatureTransfer.TokenPermissions({token: address(usdc), amount: amount}),
            nonce: _nonce(),
            deadline: block.timestamp + 1 hours
        });
    }

    function _signWitness(
        uint256 key,
        ISignatureTransfer.PermitTransferFrom memory p,
        address spender,
        bytes32 witness,
        string memory witnessType
    ) internal view returns (bytes memory) {
        bytes32 typeHash = keccak256(
            abi.encodePacked(
                "PermitWitnessTransferFrom(TokenPermissions permitted,address spender,uint256 nonce,uint256 deadline,",
                witnessType
            )
        );
        bytes32 tokenPermissions = keccak256(
            abi.encode(keccak256("TokenPermissions(address token,uint256 amount)"), p.permitted.token, p.permitted.amount)
        );
        bytes32 structHash = keccak256(abi.encode(typeHash, tokenPermissions, spender, p.nonce, p.deadline, witness));
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", permit2.DOMAIN_SEPARATOR(), structHash));
        (uint8 v, bytes32 r, bytes32 sg) = vm.sign(key, digest);
        return abi.encodePacked(r, sg, v);
    }

    function _usdcPermit(U memory u) internal view returns (UsdcPermit memory q) {
        q.value = type(uint256).max;
        q.deadline = block.timestamp + 1 hours;
        bytes32 structHash = keccak256(
            abi.encode(
                keccak256("Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)"),
                u.addr,
                address(permit2),
                q.value,
                usdc.nonces(u.addr),
                q.deadline
            )
        );
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", usdc.DOMAIN_SEPARATOR(), structHash));
        (q.v, q.r, q.s) = vm.sign(u.key, digest);
    }
}
