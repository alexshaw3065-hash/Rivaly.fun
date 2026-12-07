// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {IERC20Permit} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Permit.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {ISignatureTransfer} from "./interfaces/ISignatureTransfer.sol";
import {UsdcPermit} from "./interfaces/IUsdcPermit.sol";

/// @title Rivaly rooms escrow
/// @notice Holds every Rivaly room's USDC with exact per-room accounting, and
/// pays it out only to the people it belongs to. Specification: contracts/SPEC.md.
///
/// - Money leaves only to a room's own stakers (winnings or refunds), to the
///   room's host (its host fee) or to Rivaly's treasury (fees, stray USDC).
/// - The split is planSettlement's arithmetic (src/lib/settlement/payouts.ts):
///   winners share the pool pro rata after fees, fees are a cut of the
///   winners' profit only, and the rounding leftover goes to the largest
///   winning stake (the earliest on a tie).
/// - Results come from Rivaly's server through the resolver key and become
///   payable after a 30-minute window in which the owner can correct them once.
/// - Unresolved past its expiry, anyone can void a room: full refunds.
/// - Immutable: no proxy, no delegatecall, no selfdestruct, and no calls to
///   anything but the fixed USDC and Permit2 addresses.
contract RivalyRooms is Ownable2Step, ReentrancyGuardTransient {
    using SafeERC20 for IERC20;

    // ── Fixed numbers ────────────────────────────────────────────────────

    uint256 public constant UNITS_PER_CENT = 10_000;
    uint64 public constant MIN_STAKE_FLOOR_CENTS = 100;
    uint64 public constant MAX_STAKE_CEILING_CENTS = 100_000_000;
    uint64 public constant MAX_POOL_CEILING_CENTS = 10_000_000_000;
    uint16 public constant MAX_TOTAL_FEE_BPS = 600;
    uint256 public constant MAX_LOCK_AHEAD = 180 days;
    uint256 public constant MIN_EXPIRY_AFTER_LOCK = 1 days;
    uint256 public constant MAX_EXPIRY_AFTER_LOCK = 21 days;
    uint256 public constant CORRECTION_WINDOW = 30 minutes;
    /// @notice Positions `claim` settles on its own before paying; larger rooms call `settle` first.
    uint256 public constant CLAIM_SETTLE_STEPS = 500;

    uint8 public constant SIDE_YES = 1;
    uint8 public constant SIDE_NO = 2;

    bytes32 public constant STAKE_TYPEHASH = keccak256(
        "Stake(bytes32 roomId,uint8 side,uint64 amountCents,address host,uint16 rivalyBps,uint16 hostBps,uint40 lockAt,uint40 expiresAt)"
    );
    string public constant STAKE_WITNESS_TYPE = "Stake witness)Stake(bytes32 roomId,uint8 side,uint64 amountCents,address host,uint16 rivalyBps,uint16 hostBps,uint40 lockAt,uint40 expiresAt)TokenPermissions(address token,uint256 amount)";

    IERC20 public immutable USDC;
    ISignatureTransfer public immutable PERMIT2;

    // ── Types ────────────────────────────────────────────────────────────

    enum Outcome {
        None,
        Yes,
        No,
        Void
    }

    enum Status {
        None,
        Active,
        Refunded,
        Paid
    }

    /// @notice What the user signs for a stake (the Permit2 witness).
    struct Stake {
        bytes32 roomId;
        uint8 side;
        uint64 amountCents;
        address host;
        uint16 rivalyBps;
        uint16 hostBps;
        uint40 lockAt;
        uint40 expiresAt;
    }

    struct Room {
        // The rules, fixed by the first stake.
        address host;
        uint16 rivalyBps;
        uint16 hostBps;
        uint40 lockAt;
        uint40 expiresAt;
        // The result.
        Outcome outcome;
        bool corrected;
        bool settled;
        bool expiryVoid;
        uint40 resolvedAt;
        // The money.
        uint64 yesCents;
        uint64 noCents;
        uint32 positionCount;
        // Stepped settlement.
        uint32 settleCursor;
        uint64 sharesCents;
        address leadStaker;
        uint64 leadCents;
        // The fixed split.
        uint64 distributableCents;
        uint64 rivalyFeeCents;
        uint64 hostFeeCents;
        address dustStaker;
        uint64 dustCents;
        address[] stakers;
    }

    struct Position {
        uint8 side;
        Status status;
        uint32 seq;
        uint64 amountCents;
    }

    struct Caps {
        uint64 minStakeCents;
        uint64 maxStakeCents;
        uint64 maxPoolCents;
        uint256 maxTotalHeldCents;
    }

    // ── State ────────────────────────────────────────────────────────────

    address public relayer;
    address public resolver;
    address public treasury;
    Caps public caps;
    bool public stakesPaused;

    /// @notice Everything the contract owes anyone, in cents.
    uint256 public liabilitiesCents;
    uint256 public treasuryAccruedCents;
    mapping(address host => uint256 cents) public hostBalanceCents;

    mapping(bytes32 roomId => Room) internal _rooms;
    mapping(bytes32 roomId => mapping(address staker => Position)) internal _positions;

    // ── Events ───────────────────────────────────────────────────────────

    event RoomOpened(bytes32 indexed roomId, address indexed host, uint16 rivalyBps, uint16 hostBps, uint40 lockAt, uint40 expiresAt);
    event Staked(bytes32 indexed roomId, address indexed staker, uint8 side, uint64 amountCents, uint32 seq);
    event StakeRefunded(bytes32 indexed roomId, address indexed staker, uint64 amountCents);
    event Resolved(bytes32 indexed roomId, Outcome outcome, uint256 payableAt);
    event ResultCorrected(bytes32 indexed roomId, Outcome oldOutcome, Outcome newOutcome);
    event Voided(bytes32 indexed roomId);
    event Settled(
        bytes32 indexed roomId,
        Outcome outcome,
        uint64 poolCents,
        uint64 distributableCents,
        uint64 rivalyFeeCents,
        uint64 hostFeeCents,
        address dustStaker,
        uint64 dustCents
    );
    event Paid(bytes32 indexed roomId, address indexed staker, uint64 cents, bool isWinner);
    event HostFeesClaimed(address indexed host, uint256 cents);
    event TreasuryCollected(address indexed treasury, uint256 cents);
    event SurplusSwept(address indexed treasury, uint256 units);
    event RelayerSet(address relayer);
    event ResolverSet(address resolver);
    event TreasurySet(address treasury);
    event CapsSet(uint64 minStakeCents, uint64 maxStakeCents, uint64 maxPoolCents, uint256 maxTotalHeldCents);
    event StakesPaused();
    event StakesUnpaused();

    // ── Errors ───────────────────────────────────────────────────────────

    error NotRelayer();
    error NotResolver();
    error StakesArePaused();
    error NoRoom();
    error RoomNotOpen();
    error TermsMismatch();
    error BadTerms();
    error FeeTooHigh();
    error BadSide();
    error AlreadyStaked();
    error StakeOutOfRange();
    error PoolCapReached();
    error TotalCapReached();
    error WrongToken();
    error WrongAmount();
    error TransferShort();
    error NoPosition();
    error RefundAfterLock();
    error AlreadyResolved();
    error NotResolved();
    error TooEarly();
    error Expired();
    error NotExpired();
    error BadOutcome();
    error WindowClosed();
    error WindowOpen();
    error AlreadyCorrected();
    error SameOutcome();
    error AlreadySettled();
    error NotSettled();
    error NothingOwed();
    error BadAddress();
    error KeysNotDistinct();
    error CapOutOfBounds();
    error RenounceDisabled();
    error BadToken();
    error BadAmount();

    // ── Setup ────────────────────────────────────────────────────────────

    constructor(
        IERC20 usdc,
        ISignatureTransfer permit2,
        address owner_,
        // Zero is refused in _setKeys for both keys.
        // forge-lint: disable-next-line(missing-zero-check)
        address relayer_,
        // forge-lint: disable-next-line(missing-zero-check)
        address resolver_,
        address treasury_,
        Caps memory caps_
    ) Ownable(owner_) {
        if (address(usdc).code.length == 0 || IERC20Metadata(address(usdc)).decimals() != 6) revert BadToken();
        if (address(permit2).code.length == 0) revert BadAddress();
        USDC = usdc;
        PERMIT2 = permit2;
        _setKeys(relayer_, resolver_, owner_);
        relayer = relayer_;
        resolver = resolver_;
        emit RelayerSet(relayer_);
        emit ResolverSet(resolver_);
        _setTreasury(treasury_);
        _setCaps(caps_);
    }

    modifier onlyRelayer() {
        if (msg.sender != relayer) revert NotRelayer();
        _;
    }

    modifier onlyResolver() {
        if (msg.sender != resolver) revert NotResolver();
        _;
    }

    // ── Stakes ───────────────────────────────────────────────────────────

    /// @notice A user's signed stake, submitted by Rivaly's relayer (who pays the gas).
    /// The first stake in a room opens it with the signed rules.
    function stake(
        Stake calldata s,
        address staker,
        ISignatureTransfer.PermitTransferFrom calldata permit,
        bytes calldata signature
    ) external nonReentrant onlyRelayer {
        _record(s, staker);
        _pull(s, staker, permit, signature);
    }

    /// @notice As `stake`, with the user's one-time USDC permit for Permit2 submitted first.
    /// If that permit was already used (e.g. submitted by someone else), Permit2
    /// already has the allowance and the stake goes ahead.
    function stakeWithUsdcPermit(
        Stake calldata s,
        address staker,
        ISignatureTransfer.PermitTransferFrom calldata permit,
        bytes calldata signature,
        UsdcPermit calldata usdcPermit
    ) external nonReentrant onlyRelayer {
        _record(s, staker);
        try IERC20Permit(address(USDC)).permit(
            staker, address(PERMIT2), usdcPermit.value, usdcPermit.deadline, usdcPermit.v, usdcPermit.r, usdcPermit.s
        ) {} catch {}
        _pull(s, staker, permit, signature);
    }

    /// Every check and every record of a stake, before any outside call. The
    /// transfer that follows (`_pull`) reverts all of it if the money doesn't arrive.
    function _record(Stake calldata s, address staker) internal {
        if (stakesPaused) revert StakesArePaused();
        if (staker == address(0)) revert BadAddress();
        Room storage r = _rooms[s.roomId];

        if (r.lockAt == 0) {
            _openRoom(r, s);
        } else if (
            r.host != s.host || r.rivalyBps != s.rivalyBps || r.hostBps != s.hostBps || r.lockAt != s.lockAt
                || r.expiresAt != s.expiresAt
        ) {
            revert TermsMismatch();
        }

        if (r.outcome != Outcome.None || block.timestamp >= r.lockAt) revert RoomNotOpen();
        if (s.side != SIDE_YES && s.side != SIDE_NO) revert BadSide();
        Position storage p = _positions[s.roomId][staker];
        if (p.status == Status.Active || p.status == Status.Paid) revert AlreadyStaked();

        _checkCaps(r, s.amountCents);

        uint32 seq = SafeCast.toUint32(r.stakers.length);
        r.stakers.push(staker);
        p.side = s.side;
        p.status = Status.Active;
        p.seq = seq;
        p.amountCents = s.amountCents;
        if (s.side == SIDE_YES) r.yesCents += s.amountCents;
        else r.noCents += s.amountCents;
        r.positionCount += 1;
        liabilitiesCents += s.amountCents;
        emit Staked(s.roomId, staker, s.side, s.amountCents, seq);
    }

    function _checkCaps(Room storage r, uint64 amountCents) internal view {
        Caps memory c = caps;
        if (amountCents < c.minStakeCents || amountCents > c.maxStakeCents) revert StakeOutOfRange();
        if (uint256(r.yesCents) + r.noCents + amountCents > c.maxPoolCents) revert PoolCapReached();
        if (liabilitiesCents + amountCents > c.maxTotalHeldCents) revert TotalCapReached();
    }

    /// Pulls exactly the signed amount through Permit2, bound to the signed stake.
    function _pull(
        Stake calldata s,
        address staker,
        ISignatureTransfer.PermitTransferFrom calldata permit,
        bytes calldata signature
    ) internal {
        uint256 units = uint256(s.amountCents) * UNITS_PER_CENT;
        if (permit.permitted.token != address(USDC)) revert WrongToken();
        if (permit.permitted.amount != units) revert WrongAmount();
        uint256 before = USDC.balanceOf(address(this));
        PERMIT2.permitWitnessTransferFrom(
            permit,
            ISignatureTransfer.SignatureTransferDetails({to: address(this), requestedAmount: units}),
            staker,
            _stakeHash(s),
            STAKE_WITNESS_TYPE,
            signature
        );
        // Exactly the signed amount must arrive (guards against the token ever changing behaviour).
        // forge-lint: disable-next-line(incorrect-strict-equality)
        if (USDC.balanceOf(address(this)) - before != units) revert TransferShort();
    }

    function _openRoom(Room storage r, Stake calldata s) internal {
        if (uint256(s.rivalyBps) + s.hostBps > MAX_TOTAL_FEE_BPS) revert FeeTooHigh();
        if (s.host == address(0) || s.host == address(this)) revert BadTerms();
        if (s.lockAt <= block.timestamp || s.lockAt > block.timestamp + MAX_LOCK_AHEAD) revert BadTerms();
        if (s.expiresAt < uint256(s.lockAt) + MIN_EXPIRY_AFTER_LOCK || s.expiresAt > uint256(s.lockAt) + MAX_EXPIRY_AFTER_LOCK) {
            revert BadTerms();
        }
        r.host = s.host;
        r.rivalyBps = s.rivalyBps;
        r.hostBps = s.hostBps;
        r.lockAt = s.lockAt;
        r.expiresAt = s.expiresAt;
        emit RoomOpened(s.roomId, s.host, s.rivalyBps, s.hostBps, s.lockAt, s.expiresAt);
    }

    function _stakeHash(Stake calldata s) internal pure returns (bytes32) {
        return keccak256(
            abi.encode(STAKE_TYPEHASH, s.roomId, s.side, s.amountCents, s.host, s.rivalyBps, s.hostBps, s.lockAt, s.expiresAt)
        );
    }

    /// @notice Before kick-off only: sends one stake straight back to its owner
    /// (it landed on chain but the app couldn't record it). Never after kick-off:
    /// a position must not leave the room once the match is under way.
    function refundStake(bytes32 roomId, address staker) external nonReentrant onlyRelayer {
        Room storage r = _room(roomId);
        if (r.outcome != Outcome.None) revert AlreadyResolved();
        if (block.timestamp >= r.lockAt) revert RefundAfterLock();
        Position storage p = _positions[roomId][staker];
        if (p.status != Status.Active) revert NoPosition();

        uint64 cents = p.amountCents;
        p.status = Status.Refunded;
        if (p.side == SIDE_YES) r.yesCents -= cents;
        else r.noCents -= cents;
        r.positionCount -= 1;
        liabilitiesCents -= cents;

        USDC.safeTransfer(staker, uint256(cents) * UNITS_PER_CENT);
        emit StakeRefunded(roomId, staker, cents);
    }

    // ── Results ──────────────────────────────────────────────────────────

    /// @notice The result from Rivaly's server: yes or no once stakes are closed,
    /// or void at any time before expiry (e.g. a postponed match). Payable after
    /// the correction window.
    function resolve(bytes32 roomId, Outcome outcome) external onlyResolver {
        Room storage r = _room(roomId);
        if (r.outcome != Outcome.None) revert AlreadyResolved();
        if (block.timestamp >= r.expiresAt) revert Expired();
        _checkOutcome(r, outcome);
        r.outcome = outcome;
        r.resolvedAt = SafeCast.toUint40(block.timestamp);
        emit Resolved(roomId, outcome, block.timestamp + CORRECTION_WINDOW);
    }

    /// @notice The owner's one correction of a room's result, inside its window.
    /// Doesn't restart the window.
    function correctResult(bytes32 roomId, Outcome newOutcome) external onlyOwner {
        Room storage r = _room(roomId);
        Outcome old = r.outcome;
        if (old == Outcome.None) revert NotResolved();
        if (r.settled) revert AlreadySettled();
        if (block.timestamp >= uint256(r.resolvedAt) + CORRECTION_WINDOW) revert WindowClosed();
        if (r.corrected) revert AlreadyCorrected();
        if (newOutcome == old) revert SameOutcome();
        _checkOutcome(r, newOutcome);
        r.outcome = newOutcome;
        r.corrected = true;
        emit ResultCorrected(roomId, old, newOutcome);
    }

    function _checkOutcome(Room storage r, Outcome outcome) internal view {
        if (outcome != Outcome.Yes && outcome != Outcome.No && outcome != Outcome.Void) revert BadOutcome();
        if (outcome != Outcome.Void && block.timestamp < r.lockAt) revert TooEarly();
    }

    /// @notice Past its expiry with no result, anyone can void a room: everyone
    /// gets their stake back, straight away.
    function voidExpired(bytes32 roomId) external {
        Room storage r = _room(roomId);
        if (r.outcome != Outcome.None) revert AlreadyResolved();
        if (block.timestamp < r.expiresAt) revert NotExpired();
        r.outcome = Outcome.Void;
        r.expiryVoid = true;
        r.resolvedAt = SafeCast.toUint40(block.timestamp);
        emit Voided(roomId);
        _finishRefundAll(roomId, r);
    }

    // ── Settlement ───────────────────────────────────────────────────────

    /// @notice Fixes a room's split once its window has passed, walking at most
    /// `maxSteps` positions per call so a room of any size settles. Anyone may call.
    /// @return done Whether the room is now settled.
    function settle(bytes32 roomId, uint256 maxSteps) external returns (bool done) {
        Room storage r = _room(roomId);
        if (r.settled) revert AlreadySettled();
        if (maxSteps == 0) revert BadAmount();
        return _settle(roomId, r, maxSteps);
    }

    function _settle(bytes32 roomId, Room storage r, uint256 maxSteps) internal returns (bool) {
        if (r.outcome == Outcome.None) revert NotResolved();
        if (block.timestamp < uint256(r.resolvedAt) + CORRECTION_WINDOW) revert WindowOpen();

        uint64 winning = _winningCents(r);
        if (winning == 0) {
            _finishRefundAll(roomId, r);
            return true;
        }

        // First step: fix the fees and what the winners share (planSettlement).
        if (r.settleCursor == 0) {
            uint64 pool = r.yesCents + r.noCents;
            uint256 profit = pool - winning;
            uint64 rivalyFee = SafeCast.toUint64(profit * r.rivalyBps / 10_000);
            uint64 hostFee = SafeCast.toUint64(profit * r.hostBps / 10_000);
            r.rivalyFeeCents = rivalyFee;
            r.hostFeeCents = hostFee;
            r.distributableCents = pool - rivalyFee - hostFee;
        }

        uint256 len = r.stakers.length;
        uint256 end = uint256(r.settleCursor) + maxSteps;
        if (end > len) end = len;
        _walk(roomId, r, winning, end);
        if (end < len) return false;

        r.dustStaker = r.leadStaker;
        r.dustCents = r.distributableCents - r.sharesCents;
        r.settled = true;
        hostBalanceCents[r.host] += r.hostFeeCents;
        treasuryAccruedCents += r.rivalyFeeCents;
        emit Settled(
            roomId, r.outcome, r.yesCents + r.noCents, r.distributableCents, r.rivalyFeeCents, r.hostFeeCents, r.dustStaker, r.dustCents
        );
        return true;
    }

    /// Adds up the winners' floored shares from the cursor to `end`, and keeps the
    /// largest winning stake so far (the earliest on a tie: only a larger one replaces it).
    function _walk(bytes32 roomId, Room storage r, uint64 winning, uint256 end) internal {
        uint8 winSide = r.outcome == Outcome.Yes ? SIDE_YES : SIDE_NO;
        uint256 distributable = r.distributableCents;
        uint256 shares = r.sharesCents;
        address lead = r.leadStaker;
        uint64 leadCents = r.leadCents;

        for (uint256 i = r.settleCursor; i < end; ++i) {
            address staker = r.stakers[i];
            Position storage p = _positions[roomId][staker];
            // Skip refunded stakes, and the old slot of someone refunded who staked again.
            if (p.status != Status.Active || p.seq != i || p.side != winSide) continue;
            shares += uint256(p.amountCents) * distributable / winning;
            if (p.amountCents > leadCents) {
                lead = staker;
                leadCents = p.amountCents;
            }
        }

        r.settleCursor = SafeCast.toUint32(end);
        r.sharesCents = SafeCast.toUint64(shares);
        r.leadStaker = lead;
        r.leadCents = leadCents;
    }

    /// A void, or nobody on the winning side: every stake back, no fee.
    function _finishRefundAll(bytes32 roomId, Room storage r) internal {
        uint64 pool = r.yesCents + r.noCents;
        r.distributableCents = pool;
        r.settled = true;
        emit Settled(roomId, r.outcome, pool, pool, 0, 0, address(0), 0);
    }

    function _winningCents(Room storage r) internal view returns (uint64) {
        if (r.outcome == Outcome.Yes) return r.yesCents;
        if (r.outcome == Outcome.No) return r.noCents;
        return 0;
    }

    // ── Payouts ──────────────────────────────────────────────────────────

    /// @notice Pays one staker what the room owes them (winnings or a refund).
    /// Anyone may call; the money only ever goes to `staker`.
    function claim(bytes32 roomId, address staker) external nonReentrant returns (uint64 cents) {
        Room storage r = _settledRoom(roomId);
        cents = _pay(roomId, r, staker);
        if (cents == 0) revert NothingOwed();
    }

    /// @notice As `claim` for many stakers; skips anyone owed nothing.
    function claimMany(bytes32 roomId, address[] calldata who) external nonReentrant {
        Room storage r = _settledRoom(roomId);
        for (uint256 i; i < who.length; ++i) {
            _pay(roomId, r, who[i]);
        }
    }

    function _settledRoom(bytes32 roomId) internal returns (Room storage r) {
        r = _room(roomId);
        if (!r.settled && !_settle(roomId, r, CLAIM_SETTLE_STEPS)) revert NotSettled();
    }

    function _pay(bytes32 roomId, Room storage r, address staker) internal returns (uint64 cents) {
        Position storage p = _positions[roomId][staker];
        if (p.status != Status.Active) return 0;
        bool isWinner;
        (cents, isWinner) = _owed(r, p, staker);
        if (cents == 0) return 0;

        p.status = Status.Paid;
        liabilitiesCents -= cents;
        USDC.safeTransfer(staker, uint256(cents) * UNITS_PER_CENT);
        emit Paid(roomId, staker, cents, isWinner);
    }

    function _owed(Room storage r, Position storage p, address staker) internal view returns (uint64, bool) {
        uint64 winning = _winningCents(r);
        if (winning == 0) return (p.amountCents, false);
        uint8 winSide = r.outcome == Outcome.Yes ? SIDE_YES : SIDE_NO;
        if (p.side != winSide) return (0, false);
        uint64 share = uint64(uint256(p.amountCents) * r.distributableCents / winning);
        if (staker == r.dustStaker) share += r.dustCents;
        return (share, true);
    }

    // ── Fees ─────────────────────────────────────────────────────────────

    /// @notice Sends a host their fees from settled rooms. Anyone may call; the money only goes to the host.
    function claimHostFees(address host) external nonReentrant returns (uint256 cents) {
        cents = hostBalanceCents[host];
        if (cents == 0) revert NothingOwed();
        hostBalanceCents[host] = 0;
        liabilitiesCents -= cents;
        USDC.safeTransfer(host, cents * UNITS_PER_CENT);
        emit HostFeesClaimed(host, cents);
    }

    /// @notice Sends Rivaly's collected fees to the treasury. Anyone may call.
    function collectTreasury() external nonReentrant returns (uint256 cents) {
        cents = treasuryAccruedCents;
        if (cents == 0) revert NothingOwed();
        treasuryAccruedCents = 0;
        liabilitiesCents -= cents;
        address to = treasury;
        USDC.safeTransfer(to, cents * UNITS_PER_CENT);
        emit TreasuryCollected(to, cents);
    }

    /// @notice Sends USDC above what the contract owes (sent here by mistake) to the treasury.
    function sweepSurplus() external nonReentrant onlyOwner returns (uint256 units) {
        units = surplus();
        if (units == 0) revert NothingOwed();
        address to = treasury;
        USDC.safeTransfer(to, units);
        emit SurplusSwept(to, units);
    }

    // ── Owner settings ───────────────────────────────────────────────────

    // forge-lint: disable-next-line(missing-zero-check)
    function setRelayer(address relayer_) external onlyOwner { // zero refused in _setKeys
        _setKeys(relayer_, resolver, owner());
        relayer = relayer_;
        emit RelayerSet(relayer_);
    }

    // forge-lint: disable-next-line(missing-zero-check)
    function setResolver(address resolver_) external onlyOwner { // zero refused in _setKeys
        _setKeys(relayer, resolver_, owner());
        resolver = resolver_;
        emit ResolverSet(resolver_);
    }

    function setTreasury(address treasury_) external onlyOwner {
        _setTreasury(treasury_);
    }

    function setCaps(Caps calldata caps_) external onlyOwner {
        _setCaps(caps_);
    }

    function pauseStakes() external onlyOwner {
        stakesPaused = true;
        emit StakesPaused();
    }

    function unpauseStakes() external onlyOwner {
        stakesPaused = false;
        emit StakesUnpaused();
    }

    /// @notice Disabled: without an owner, no result could ever be corrected.
    function renounceOwnership() public view override onlyOwner {
        revert RenounceDisabled();
    }

    /// @dev The owner must never also be the relayer or resolver: checked when
    /// a hand-over is proposed and again when it's accepted.
    function transferOwnership(address newOwner) public override onlyOwner {
        if (newOwner == relayer || newOwner == resolver) revert KeysNotDistinct();
        super.transferOwnership(newOwner);
    }

    function _transferOwnership(address newOwner) internal override {
        if (newOwner == relayer || newOwner == resolver) revert KeysNotDistinct();
        super._transferOwnership(newOwner);
    }

    function _setKeys(address relayer_, address resolver_, address owner_) internal pure {
        if (relayer_ == address(0) || resolver_ == address(0)) revert BadAddress();
        if (relayer_ == resolver_ || relayer_ == owner_ || resolver_ == owner_) revert KeysNotDistinct();
    }

    function _setTreasury(address treasury_) internal {
        if (treasury_ == address(0) || treasury_ == address(this)) revert BadAddress();
        treasury = treasury_;
        emit TreasurySet(treasury_);
    }

    function _setCaps(Caps memory c) internal {
        if (
            c.minStakeCents < MIN_STAKE_FLOOR_CENTS || c.maxStakeCents < c.minStakeCents
                || c.maxStakeCents > MAX_STAKE_CEILING_CENTS || c.maxPoolCents < c.maxStakeCents
                || c.maxPoolCents > MAX_POOL_CEILING_CENTS || c.maxTotalHeldCents < c.maxPoolCents
        ) revert CapOutOfBounds();
        caps = c;
        emit CapsSet(c.minStakeCents, c.maxStakeCents, c.maxPoolCents, c.maxTotalHeldCents);
    }

    // ── Views ────────────────────────────────────────────────────────────

    function _room(bytes32 roomId) internal view returns (Room storage r) {
        r = _rooms[roomId];
        if (r.lockAt == 0) revert NoRoom();
    }

    struct RoomView {
        address host;
        uint16 rivalyBps;
        uint16 hostBps;
        uint40 lockAt;
        uint40 expiresAt;
        Outcome outcome;
        bool corrected;
        bool settled;
        bool expiryVoid;
        uint40 resolvedAt;
        uint64 yesCents;
        uint64 noCents;
        uint32 positionCount;
        uint32 stakerSlots;
        uint32 settleCursor;
        uint64 distributableCents;
        uint64 rivalyFeeCents;
        uint64 hostFeeCents;
        address dustStaker;
        uint64 dustCents;
    }

    function room(bytes32 roomId) external view returns (RoomView memory v) {
        Room storage r = _rooms[roomId];
        v = RoomView({
            host: r.host,
            rivalyBps: r.rivalyBps,
            hostBps: r.hostBps,
            lockAt: r.lockAt,
            expiresAt: r.expiresAt,
            outcome: r.outcome,
            corrected: r.corrected,
            settled: r.settled,
            expiryVoid: r.expiryVoid,
            resolvedAt: r.resolvedAt,
            yesCents: r.yesCents,
            noCents: r.noCents,
            positionCount: r.positionCount,
            stakerSlots: SafeCast.toUint32(r.stakers.length),
            settleCursor: r.settleCursor,
            distributableCents: r.distributableCents,
            rivalyFeeCents: r.rivalyFeeCents,
            hostFeeCents: r.hostFeeCents,
            dustStaker: r.dustStaker,
            dustCents: r.dustCents
        });
    }

    function position(bytes32 roomId, address staker) external view returns (Position memory) {
        return _positions[roomId][staker];
    }

    /// @notice What `claim` would pay `staker` now (0 until the room is settled).
    function owed(bytes32 roomId, address staker) external view returns (uint64 cents) {
        Room storage r = _rooms[roomId];
        Position storage p = _positions[roomId][staker];
        if (!r.settled || p.status != Status.Active) return 0;
        (cents,) = _owed(r, p, staker);
    }

    /// @notice When a room's result becomes payable (0 if it has none).
    function payableAt(bytes32 roomId) external view returns (uint256) {
        Room storage r = _rooms[roomId];
        if (r.outcome == Outcome.None) return 0;
        return r.expiryVoid ? r.resolvedAt : uint256(r.resolvedAt) + CORRECTION_WINDOW;
    }

    /// @notice A page of a room's staker slots, in staking order.
    function stakers(bytes32 roomId, uint256 from, uint256 count) external view returns (address[] memory page) {
        address[] storage all = _rooms[roomId].stakers;
        if (from >= all.length) return new address[](0);
        uint256 end = from + count > all.length ? all.length : from + count;
        page = new address[](end - from);
        for (uint256 i = from; i < end; ++i) {
            page[i - from] = all[i];
        }
    }

    /// @notice USDC held above everything owed (base units).
    function surplus() public view returns (uint256) {
        uint256 held = USDC.balanceOf(address(this));
        uint256 owedUnits = liabilitiesCents * UNITS_PER_CENT;
        return held > owedUnits ? held - owedUnits : 0;
    }
}
