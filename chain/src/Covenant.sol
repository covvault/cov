// SPDX-License-Identifier: MIT
pragma solidity 0.8.37;

import {IMlDsa65Verifier} from "./interfaces/IMlDsa65Verifier.sol";
import {SafeTransfer} from "./libraries/SafeTransfer.sol";

/// @title Covenant: a post-quantum inheritance vault
/// @notice One vault per owner. The owner controls it with an ML-DSA-65 key (FIPS 204), verified on-chain. Every
/// signed owner action is proof of life. If the owner stays silent for `inactivity`, any heir can start a claim; a
/// `grace` period follows in which one owner action cancels it. After the grace period the vault is open for good:
/// owner actions stop and each heir pulls its share (basis points) of ETH and of any ERC-20 the vault holds.
///
/// No owner address, no admin, no upgrade, no fee. Anyone may submit a signed action (a relayer, or the owner from
/// any wallet): only the ML-DSA signature authorizes it.
///
/// Owner action digest (signed with FIPS 204 context "COV_V1"):
///   keccak256(abi.encode(keccak256("COV_V1_ACTION"), chainid, address(this), nonce, validUntil, kind, keccak256(params)))
///
/// Kinds and params (abi.encode):
///   0 Ping           ()                                   proof of life only
///   1 TransferETH    (address to, uint256 amount)
///   2 TransferERC20  (address token, address to, uint256 amount)
///   3 SetHeirs       (address[] heirs, uint16[] bps)       1-8 heirs, unique, non-zero, not the vault, bps > 0, sum 10,000
///   4 SetPeriods     (uint64 inactivity, uint64 grace)     30-3,650 days; 2-90 days
///   5 RotateKey      (bytes32 newKeyHash)                  the new key must be registered at the verifier
///
/// Claims use PaymentSplitter math: an heir's due for a token is (balance + totalReleased) * bps / 10,000 minus what it
/// already received, so funds that arrive after the vault opens are split too, and a heir whose wallet rejects a
/// transfer blocks nobody but itself. Fee-on-transfer, rebasing and two-address tokens (one balance behind two
/// contract addresses) are not supported for claims.
contract Covenant {
    using SafeTransfer for address;

    enum State {
        Active, // the owner is in control
        Claiming, // an heir started a claim; the owner can still cancel it with any action
        Open // final: heirs claim, the owner can no longer act
    }

    uint8 internal constant PING = 0;
    uint8 internal constant TRANSFER_ETH = 1;
    uint8 internal constant TRANSFER_ERC20 = 2;
    uint8 internal constant SET_HEIRS = 3;
    uint8 internal constant SET_PERIODS = 4;
    uint8 internal constant ROTATE_KEY = 5;

    bytes32 internal constant ACTION_TAG = keccak256("COV_V1_ACTION");
    bytes internal constant CONTEXT = "COV_V1";

    uint256 public constant MAX_HEIRS = 8;
    uint16 public constant TOTAL_BPS = 10_000;
    uint64 public constant MIN_INACTIVITY = 30 days;
    uint64 public constant MAX_INACTIVITY = 3650 days;
    uint64 public constant MIN_GRACE = 2 days;
    uint64 public constant MAX_GRACE = 90 days;

    /// @notice The ML-DSA-65 verifier (no admin, permissionless key registration).
    IMlDsa65Verifier public immutable VERIFIER;

    /// @notice keccak256 of the owner's ML-DSA-65 public key (1,952 bytes).
    bytes32 public keyHash;
    /// @notice Number of owner actions executed; part of every digest, so a signature works once.
    uint256 public nonce;
    /// @notice Time of the last owner action (or of creation).
    uint64 public lastProof;
    /// @notice Owner silence after which an heir may start a claim.
    uint64 public inactivity;
    /// @notice Time between the start of a claim and the vault opening.
    uint64 public grace;
    /// @notice When the pending claim started, 0 if none.
    uint64 public claimStartedAt;

    address[] internal _heirs;
    /// @notice An heir's share in basis points, 0 for anyone else.
    mapping(address heir => uint16 bps) public shareOf;
    /// @notice Total paid out to heirs per token (address(0) = ETH).
    mapping(address token => uint256) public totalReleased;
    /// @notice Paid out to each heir per token.
    mapping(address token => mapping(address heir => uint256)) public released;

    bool transient _locked;

    event Executed(uint256 indexed nonce, uint8 indexed kind);
    event HeirsSet(address[] heirs, uint16[] bps);
    event PeriodsSet(uint64 inactivity, uint64 grace);
    event KeyRotated(bytes32 indexed newKeyHash);
    event ClaimStarted(address indexed by, uint64 at);
    event ClaimCancelled();
    event Claimed(address indexed token, address indexed heir, address to, uint256 amount);
    event Received(address indexed from, uint256 amount);

    error KeyNotRegistered();
    error InvalidHeirs();
    error InvalidPeriods();
    error VaultOpen();
    error Expired();
    error WrongKey();
    error BadSignature();
    error UnknownKind();
    error ZeroAddress();
    error TransferFailed();
    error NotHeir();
    error NotInactive();
    error ClaimAlreadyStarted();
    error NotOpen();
    error NothingToClaim();
    error Reentrancy();
    error InvalidRecipient();

    modifier nonReentrant() {
        if (_locked) revert Reentrancy();
        _locked = true;
        _;
        _locked = false;
    }

    constructor(
        IMlDsa65Verifier verifier,
        bytes32 keyHash_,
        address[] memory heirs_,
        uint16[] memory bps_,
        uint64 inactivity_,
        uint64 grace_
    ) {
        VERIFIER = verifier;
        if (!verifier.isRegistered(keyHash_)) revert KeyNotRegistered();
        keyHash = keyHash_;
        _setHeirs(heirs_, bps_);
        _setPeriods(inactivity_, grace_);
        lastProof = uint64(block.timestamp);
    }

    receive() external payable {
        emit Received(msg.sender, msg.value);
    }

    // ── Owner ────────────────────────────────────────────────────────────────

    /// @notice Runs an owner action signed with the owner's ML-DSA-65 key. Callable by anyone; the signature is the
    /// authorization. Every action is proof of life and cancels a pending claim.
    function execute(uint8 kind, bytes calldata params, uint64 validUntil, bytes calldata pk, bytes calldata sig)
        external
        nonReentrant
    {
        if (state() == State.Open) revert VaultOpen();
        if (block.timestamp > validUntil) revert Expired();
        if (keccak256(pk) != keyHash) revert WrongKey();
        uint256 n = nonce;
        if (!VERIFIER.verifyWithContext(pk, CONTEXT, _digest(n, kind, params, validUntil), sig)) revert BadSignature();

        nonce = n + 1;
        lastProof = uint64(block.timestamp);
        if (claimStartedAt != 0) {
            claimStartedAt = 0;
            emit ClaimCancelled();
        }
        emit Executed(n, kind);
        _run(kind, params);
    }

    /// @notice The digest the owner signs for an action at the current nonce.
    function digest(uint8 kind, bytes calldata params, uint64 validUntil) external view returns (bytes32) {
        return _digest(nonce, kind, params, validUntil);
    }

    function _digest(uint256 n, uint8 kind, bytes calldata params, uint64 validUntil) internal view returns (bytes32) {
        return keccak256(abi.encode(ACTION_TAG, block.chainid, address(this), n, validUntil, kind, keccak256(params)));
    }

    function _run(uint8 kind, bytes calldata params) internal {
        if (kind == PING) {
            return;
        } else if (kind == TRANSFER_ETH) {
            (address to, uint256 amount) = abi.decode(params, (address, uint256));
            if (to == address(0)) revert ZeroAddress();
            _sendEth(to, amount);
        } else if (kind == TRANSFER_ERC20) {
            (address token, address to, uint256 amount) = abi.decode(params, (address, address, uint256));
            if (to == address(0)) revert ZeroAddress();
            if (!token.safeTransfer(to, amount)) revert TransferFailed();
        } else if (kind == SET_HEIRS) {
            (address[] memory heirs_, uint16[] memory bps_) = abi.decode(params, (address[], uint16[]));
            _setHeirs(heirs_, bps_);
        } else if (kind == SET_PERIODS) {
            (uint64 i, uint64 g) = abi.decode(params, (uint64, uint64));
            _setPeriods(i, g);
        } else if (kind == ROTATE_KEY) {
            bytes32 newKeyHash = abi.decode(params, (bytes32));
            if (!VERIFIER.isRegistered(newKeyHash)) revert KeyNotRegistered();
            keyHash = newKeyHash;
            emit KeyRotated(newKeyHash);
        } else {
            revert UnknownKind();
        }
    }

    function _setHeirs(address[] memory heirs_, uint16[] memory bps_) internal {
        uint256 len = heirs_.length;
        if (len == 0 || len > MAX_HEIRS || len != bps_.length) revert InvalidHeirs();
        address[] memory old = _heirs;
        for (uint256 i = 0; i < old.length; i++) {
            delete shareOf[old[i]];
        }
        uint256 sum = 0;
        for (uint256 i = 0; i < len; i++) {
            address h = heirs_[i];
            uint16 b = bps_[i];
            // The vault itself can never call claim(): its share would be stranded for good.
            if (h == address(0) || h == address(this) || b == 0 || shareOf[h] != 0) revert InvalidHeirs();
            shareOf[h] = b;
            sum += b;
        }
        if (sum != TOTAL_BPS) revert InvalidHeirs();
        _heirs = heirs_;
        emit HeirsSet(heirs_, bps_);
    }

    function _setPeriods(uint64 i, uint64 g) internal {
        if (i < MIN_INACTIVITY || i > MAX_INACTIVITY || g < MIN_GRACE || g > MAX_GRACE) revert InvalidPeriods();
        inactivity = i;
        grace = g;
        emit PeriodsSet(i, g);
    }

    // ── Heirs ────────────────────────────────────────────────────────────────

    /// @notice Starts a claim once the owner has been silent for `inactivity`. Heirs only.
    function startClaim() external {
        if (shareOf[msg.sender] == 0) revert NotHeir();
        if (claimStartedAt != 0) revert ClaimAlreadyStarted();
        if (block.timestamp < uint256(lastProof) + inactivity) revert NotInactive();
        claimStartedAt = uint64(block.timestamp);
        emit ClaimStarted(msg.sender, uint64(block.timestamp));
    }

    /// @notice Pays the caller's due share of `token` (address(0) = ETH) to `to`. Heirs only, once the vault is open.
    function claim(address token, address to) external nonReentrant returns (uint256 amount) {
        if (state() != State.Open) revert NotOpen();
        uint16 s = shareOf[msg.sender];
        if (s == 0) revert NotHeir();
        if (to == address(0)) revert ZeroAddress();
        // Paying the vault would only re-split the caller's share among everyone.
        if (to == address(this)) revert InvalidRecipient();
        amount = _due(token, msg.sender, s);
        if (amount == 0) revert NothingToClaim();
        released[token][msg.sender] += amount;
        totalReleased[token] += amount;
        emit Claimed(token, msg.sender, to, amount);
        if (token == address(0)) {
            _sendEth(to, amount);
        } else if (!token.safeTransfer(to, amount)) {
            revert TransferFailed();
        }
    }

    /// @notice What `heir` could claim of `token` now (0 before the vault is open).
    function pending(address token, address heir) external view returns (uint256) {
        uint16 s = shareOf[heir];
        if (s == 0 || state() != State.Open) return 0;
        return _due(token, heir, s);
    }

    function _due(address token, address heir, uint16 s) internal view returns (uint256) {
        uint256 received = _balance(token) + totalReleased[token];
        // floor(received * s / 10000) without overflow
        uint256 due = (received / TOTAL_BPS) * s + ((received % TOTAL_BPS) * s) / TOTAL_BPS;
        uint256 paid = released[token][heir];
        return due > paid ? due - paid : 0;
    }

    function _balance(address token) internal view returns (uint256) {
        if (token == address(0)) return address(this).balance;
        return token.balanceOfSelf();
    }

    function _sendEth(address to, uint256 amount) internal {
        (bool ok,) = to.call{value: amount}("");
        if (!ok) revert TransferFailed();
    }

    // ── Views ────────────────────────────────────────────────────────────────

    function state() public view returns (State) {
        uint64 c = claimStartedAt;
        if (c == 0) return State.Active;
        if (block.timestamp >= uint256(c) + grace) return State.Open;
        return State.Claiming;
    }

    function heirs() external view returns (address[] memory list, uint16[] memory bps) {
        list = _heirs;
        bps = new uint16[](list.length);
        for (uint256 i = 0; i < list.length; i++) {
            bps[i] = shareOf[list[i]];
        }
    }

    /// @notice When an heir may start a claim (if the owner stays silent).
    function claimableAt() external view returns (uint256) {
        return uint256(lastProof) + inactivity;
    }

    /// @notice When the vault opens, 0 if no claim is pending.
    function opensAt() external view returns (uint256) {
        uint64 c = claimStartedAt;
        return c == 0 ? 0 : uint256(c) + grace;
    }
}
