// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Base} from "./Base.t.sol";
import {RivalyRooms} from "../src/RivalyRooms.sol";

/// SPEC §12 rule 9: the contract pays exactly what the app's planSettlement
/// (src/lib/settlement/payouts.ts) says, to the cent. The cases are random
/// rooms settled by the TypeScript itself: generate them first with
///   node contracts/script/parity-cases.ts
/// Each file holds 1,000 rooms; 10 files = 10,000 rooms. Run with the parity
/// profile (raised gas and memory caps, see foundry.toml):
///   FOUNDRY_PROFILE=parity forge test --match-contract ParityTest
contract ParityTest is Base {
    uint256 internal constant PEOPLE = 120;
    User[] internal people;

    function setUp() public override {
        super.setUp();
        for (uint256 i; i < PEOPLE; ++i) {
            (address a, uint256 k) = makeAddrAndKey(string.concat("parity", vm.toString(i)));
            usdc.mint(a, 1e24);
            vm.prank(a);
            usdc.approve(PERMIT2_ADDR, type(uint256).max);
            people.push(User(a, k));
        }
    }

    function test_parity_0() public {
        _runFile(0);
    }

    function test_parity_1() public {
        _runFile(1);
    }

    function test_parity_2() public {
        _runFile(2);
    }

    function test_parity_3() public {
        _runFile(3);
    }

    function test_parity_4() public {
        _runFile(4);
    }

    function test_parity_5() public {
        _runFile(5);
    }

    function test_parity_6() public {
        _runFile(6);
    }

    function test_parity_7() public {
        _runFile(7);
    }

    function test_parity_8() public {
        _runFile(8);
    }

    function test_parity_9() public {
        _runFile(9);
    }

    function _runFile(uint256 f) internal {
        string memory path = string.concat("test/fixtures/parity/cases-", vm.toString(f), ".txt");
        uint256 rooms_;
        for (;;) {
            string memory line = vm.readLine(path);
            if (bytes(line).length == 0) break;
            _runRoom(keccak256(abi.encode(f, rooms_)), vm.split(line, ","));
            rooms_++;
        }
        assertEq(rooms_, 1_000, "every room in the file was checked");
    }

    function _runRoom(bytes32 id, string[] memory v) internal {
        uint16 rivalyBps = uint16(vm.parseUint(v[0]));
        uint16 hostBps = uint16(vm.parseUint(v[1]));
        uint8 outcome = uint8(vm.parseUint(v[2]));
        uint256 n = vm.parseUint(v[3]);
        assertEq(v.length, 4 + 2 * n + 2 + n, "line shape");

        lockAt = uint40(block.timestamp + 1 days);
        expiresAt = lockAt + 14 days;
        uint256 pool;
        for (uint256 i; i < n; ++i) {
            RivalyRooms.Stake memory s = terms(id, uint8(vm.parseUint(v[4 + 2 * i])), uint64(vm.parseUint(v[5 + 2 * i])));
            s.rivalyBps = rivalyBps;
            s.hostBps = hostBps;
            submit(people[i], signStake(people[i], s));
            pool += s.amountCents;
        }

        vm.warp(lockAt);
        resolveAs(id, RivalyRooms.Outcome(outcome));
        vm.warp(block.timestamp + rooms.CORRECTION_WINDOW());
        assertTrue(rooms.settle(id, PEOPLE));

        RivalyRooms.RoomView memory room = rooms.room(id);
        uint256 base = 4 + 2 * n;
        assertEq(room.rivalyFeeCents, vm.parseUint(v[base]), "Rivaly fee");
        assertEq(room.hostFeeCents, vm.parseUint(v[base + 1]), "host fee");
        uint256 total;
        address[] memory who = new address[](n);
        for (uint256 i; i < n; ++i) {
            uint256 expected = vm.parseUint(v[base + 2 + i]);
            assertEq(rooms.owed(id, people[i].addr), expected, "payout");
            total += expected;
            who[i] = people[i].addr;
        }
        assertEq(total + room.rivalyFeeCents + room.hostFeeCents, pool, "pool paid exactly");

        // And the money really moves: the escrow pays out exactly that.
        uint256 before = bal(address(rooms));
        rooms.claimMany(id, who);
        assertEq(before - bal(address(rooms)), total * UNITS, "paid out");
    }
}
