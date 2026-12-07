// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Permit} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Permit.sol";
import {ISignatureTransfer} from "./interfaces/ISignatureTransfer.sol";
import {UsdcPermit} from "./interfaces/IUsdcPermit.sol";

/// @title Rivaly gasless sends
/// @notice Moves a user's USDC to the address they signed for, so withdrawals
/// cost the user no gas. Never holds money, has no owner and no settings.
/// A plain Permit2 permit leaves the destination to whoever submits it; here
/// the `Send(address to)` witness binds it to the user's signature.
contract RivalyTransfers {
    bytes32 public constant SEND_TYPEHASH = keccak256("Send(address to)");
    string public constant SEND_WITNESS_TYPE = "Send witness)Send(address to)TokenPermissions(address token,uint256 amount)";

    IERC20 public immutable USDC;
    ISignatureTransfer public immutable PERMIT2;
    /// @notice The escrow: money sent straight to it would be stray, so it's refused as a destination.
    address public immutable ROOMS;

    event Sent(address indexed owner, address indexed to, uint256 amount);

    error WrongToken();
    error BadAddress();
    error BadAmount();

    // `rooms` must have code, which also rules out the zero address.
    // forge-lint: disable-next-line(missing-zero-check)
    constructor(IERC20 usdc, ISignatureTransfer permit2, address rooms) {
        if (address(usdc).code.length == 0 || address(permit2).code.length == 0 || rooms.code.length == 0) revert BadAddress();
        USDC = usdc;
        PERMIT2 = permit2;
        ROOMS = rooms;
    }

    /// @notice Sends the whole permitted amount from `owner` to `to`. Anyone may submit it.
    function send(
        ISignatureTransfer.PermitTransferFrom calldata permit,
        address owner,
        address to,
        bytes calldata signature
    ) external {
        _check(permit, owner, to);
        _move(permit, owner, to, signature);
    }

    /// @notice As `send`, with the user's one-time USDC permit for Permit2 submitted first.
    function sendWithUsdcPermit(
        ISignatureTransfer.PermitTransferFrom calldata permit,
        address owner,
        address to,
        bytes calldata signature,
        UsdcPermit calldata usdcPermit
    ) external {
        _check(permit, owner, to);
        try IERC20Permit(address(USDC)).permit(
            owner, address(PERMIT2), usdcPermit.value, usdcPermit.deadline, usdcPermit.v, usdcPermit.r, usdcPermit.s
        ) {} catch {}
        _move(permit, owner, to, signature);
    }

    /// Every check, and the event, before any outside call. The transfer that
    /// follows (`_move`) reverts all of it if it fails.
    function _check(ISignatureTransfer.PermitTransferFrom calldata permit, address owner, address to) internal {
        if (permit.permitted.token != address(USDC)) revert WrongToken();
        if (permit.permitted.amount == 0) revert BadAmount();
        if (to == address(0) || to == address(this) || to == ROOMS) revert BadAddress();
        emit Sent(owner, to, permit.permitted.amount);
    }

    function _move(
        ISignatureTransfer.PermitTransferFrom calldata permit,
        address owner,
        address to,
        bytes calldata signature
    ) internal {
        PERMIT2.permitWitnessTransferFrom(
            permit,
            ISignatureTransfer.SignatureTransferDetails({to: to, requestedAmount: permit.permitted.amount}),
            owner,
            keccak256(abi.encode(SEND_TYPEHASH, to)),
            SEND_WITNESS_TYPE,
            signature
        );
    }
}
