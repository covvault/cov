// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Covenant} from "../src/Covenant.sol";
import {CovenantBase} from "./utils/CovenantBase.sol";
import {MockERC20} from "./mocks/MockERC20.sol";
import {NoReturnERC20} from "./mocks/NoReturnERC20.sol";
import {RejectEth, Reenter} from "./mocks/Actors.sol";

contract CovenantTest is CovenantBase {
    uint8 constant PING = 0;
    uint8 constant TRANSFER_ETH = 1;
    uint8 constant TRANSFER_ERC20 = 2;
    uint8 constant SET_HEIRS = 3;
    uint8 constant SET_PERIODS = 4;
    uint8 constant ROTATE_KEY = 5;

    MockERC20 token;
    NoReturnERC20 nrToken;

    function setUp() public override {
        super.setUp();
        token = new MockERC20();
        nrToken = new NoReturnERC20();
        vm.deal(address(cov), 10 ether);
        token.mint(address(cov), 1000e6);
        nrToken.mint(address(cov), 1000e6);
    }

    // ── Construction ─────────────────────────────────────────────────────────

    function test_initialState() public view {
        assertEq(cov.keyHash(), keccak256(pk));
        assertEq(cov.nonce(), 0);
        assertEq(cov.lastProof(), block.timestamp);
        assertEq(cov.inactivity(), INACTIVITY);
        assertEq(cov.grace(), GRACE);
        assertEq(cov.claimStartedAt(), 0);
        assertEq(uint8(cov.state()), uint8(Covenant.State.Active));
        assertEq(address(cov.VERIFIER()), address(verifier));
        (address[] memory hs, uint16[] memory bs) = cov.heirs();
        assertEq(hs.length, 3);
        assertEq(hs[0], h1);
        assertEq(bs[2], 2000);
        assertEq(cov.shareOf(h2), 3000);
        assertEq(cov.shareOf(stranger), 0);
    }

    function test_constructorRejectsUnregisteredKey() public {
        vm.expectRevert(Covenant.KeyNotRegistered.selector);
        new Covenant(verifier, keccak256(_pk(99)), _heirs(), _bps(), INACTIVITY, GRACE);
    }

    function test_constructorValidatesHeirsAndPeriods() public {
        bytes32 kh = keccak256(pk);
        address[] memory none = new address[](0);
        uint16[] memory noBps = new uint16[](0);
        vm.expectRevert(Covenant.InvalidHeirs.selector);
        new Covenant(verifier, kh, none, noBps, INACTIVITY, GRACE);
        vm.expectRevert(Covenant.InvalidPeriods.selector);
        new Covenant(verifier, kh, _heirs(), _bps(), 29 days, GRACE);
        vm.expectRevert(Covenant.InvalidPeriods.selector);
        new Covenant(verifier, kh, _heirs(), _bps(), INACTIVITY, 1 days);
    }

    function test_receivesEth() public {
        vm.deal(stranger, 1 ether);
        vm.prank(stranger);
        (bool ok,) = address(cov).call{value: 1 ether}("");
        assertTrue(ok);
        assertEq(address(cov).balance, 11 ether);
    }

    // ── Digest ───────────────────────────────────────────────────────────────

    /// @dev The digest formula, computed independently of the contract (the SDK uses the same formula).
    function test_digestFormula() public view {
        bytes memory params = abi.encode(stranger, uint256(1 ether));
        uint64 until = 1_900_000_000;
        bytes32 expected = keccak256(
            abi.encode(
                keccak256("COV_V1_ACTION"), block.chainid, address(cov), uint256(0), until, TRANSFER_ETH, keccak256(params)
            )
        );
        assertEq(cov.digest(TRANSFER_ETH, params, until), expected);
    }

    // ── Owner actions ────────────────────────────────────────────────────────

    function test_pingIsProofOfLife() public {
        vm.warp(block.timestamp + 100 days);
        _exec(PING, "");
        assertEq(cov.lastProof(), block.timestamp);
        assertEq(cov.nonce(), 1);
    }

    function test_transferEth() public {
        _exec(TRANSFER_ETH, abi.encode(stranger, uint256(3 ether)));
        assertEq(stranger.balance, 3 ether);
        assertEq(address(cov).balance, 7 ether);
        assertEq(cov.nonce(), 1);
    }

    function test_transferErc20() public {
        _exec(TRANSFER_ERC20, abi.encode(address(token), stranger, uint256(250e6)));
        assertEq(token.balanceOf(stranger), 250e6);
        _exec(TRANSFER_ERC20, abi.encode(address(nrToken), stranger, uint256(1e6)));
        assertEq(nrToken.balanceOf(stranger), 1e6);
    }

    function test_transferToZeroRejected() public {
        uint64 u = _until();
        bytes memory p = abi.encode(address(0), uint256(1));
        bytes memory s = _sig(TRANSFER_ETH, p, u);
        vm.expectRevert(Covenant.ZeroAddress.selector);
        cov.execute(TRANSFER_ETH, p, u, pk, s);
    }

    function test_transferErc20ToNonContractRejected() public {
        uint64 u = _until();
        bytes memory p = abi.encode(address(0xBEEF), stranger, uint256(1));
        bytes memory s = _sig(TRANSFER_ERC20, p, u);
        vm.expectRevert(Covenant.TransferFailed.selector);
        cov.execute(TRANSFER_ERC20, p, u, pk, s);
    }

    function test_transferEthToRejectingWalletReverts() public {
        RejectEth r = new RejectEth();
        uint64 u = _until();
        bytes memory p = abi.encode(address(r), uint256(1 ether));
        bytes memory s = _sig(TRANSFER_ETH, p, u);
        vm.expectRevert(Covenant.TransferFailed.selector);
        cov.execute(TRANSFER_ETH, p, u, pk, s);
        assertEq(cov.nonce(), 0, "a reverted action does not consume the nonce");
    }

    function test_setHeirs() public {
        address[] memory a = new address[](2);
        (a[0], a[1]) = (stranger, h1);
        uint16[] memory b = new uint16[](2);
        (b[0], b[1]) = (9000, 1000);
        _exec(SET_HEIRS, abi.encode(a, b));
        assertEq(cov.shareOf(stranger), 9000);
        assertEq(cov.shareOf(h1), 1000);
        assertEq(cov.shareOf(h2), 0, "removed heir");
        assertEq(cov.shareOf(h3), 0, "removed heir");
        (address[] memory hs,) = cov.heirs();
        assertEq(hs.length, 2);
    }

    function test_setHeirsValidation() public {
        address[] memory a = new address[](2);
        uint16[] memory b = new uint16[](2);
        // zero address
        (a[0], a[1], b[0], b[1]) = (address(0), h1, 5000, 5000);
        _expectInvalidHeirs(a, b);
        // duplicate
        (a[0], a[1]) = (h1, h1);
        _expectInvalidHeirs(a, b);
        // zero share
        (a[0], a[1], b[0], b[1]) = (h1, h2, 10000, 0);
        _expectInvalidHeirs(a, b);
        // sum != 10000
        (b[0], b[1]) = (5000, 4999);
        _expectInvalidHeirs(a, b);
        // length mismatch
        uint16[] memory b1 = new uint16[](1);
        b1[0] = 10000;
        _expectInvalidHeirs(a, b1);
        // more than 8
        address[] memory nine = new address[](9);
        uint16[] memory nb = new uint16[](9);
        for (uint256 i = 0; i < 9; i++) {
            nine[i] = address(uint160(0x1000 + i));
            nb[i] = i == 0 ? 2000 : 1000;
        }
        _expectInvalidHeirs(nine, nb);
        // the vault itself can never call claim(), so its share would be stranded for good
        (a[0], a[1], b[0], b[1]) = (address(cov), h1, 5000, 5000);
        _expectInvalidHeirs(a, b);
    }

    function _expectInvalidHeirs(address[] memory a, uint16[] memory b) internal {
        uint64 u = _until();
        bytes memory p = abi.encode(a, b);
        bytes memory s = _sig(SET_HEIRS, p, u);
        vm.expectRevert(Covenant.InvalidHeirs.selector);
        cov.execute(SET_HEIRS, p, u, pk, s);
    }

    function test_eightHeirsAllowed() public {
        address[] memory a = new address[](8);
        uint16[] memory b = new uint16[](8);
        for (uint256 i = 0; i < 8; i++) {
            a[i] = address(uint160(0x2000 + i));
            b[i] = 1250;
        }
        _exec(SET_HEIRS, abi.encode(a, b));
        (address[] memory hs,) = cov.heirs();
        assertEq(hs.length, 8);
    }

    function test_setPeriods() public {
        _exec(SET_PERIODS, abi.encode(uint64(365 days), uint64(30 days)));
        assertEq(cov.inactivity(), 365 days);
        assertEq(cov.grace(), 30 days);
    }

    function test_setPeriodsBounds() public {
        _expectInvalidPeriods(29 days, 2 days);
        _expectInvalidPeriods(3651 days, 2 days);
        _expectInvalidPeriods(30 days, 2 days - 1);
        _expectInvalidPeriods(30 days, 91 days);
        _exec(SET_PERIODS, abi.encode(uint64(30 days), uint64(2 days)));
        _exec(SET_PERIODS, abi.encode(uint64(3650 days), uint64(90 days)));
    }

    function _expectInvalidPeriods(uint64 i, uint64 g) internal {
        uint64 u = _until();
        bytes memory p = abi.encode(i, g);
        bytes memory s = _sig(SET_PERIODS, p, u);
        vm.expectRevert(Covenant.InvalidPeriods.selector);
        cov.execute(SET_PERIODS, p, u, pk, s);
    }

    function test_rotateKey() public {
        bytes memory pk2 = _pk(2);
        verifier.register(pk2);
        _exec(ROTATE_KEY, abi.encode(keccak256(pk2)));
        assertEq(cov.keyHash(), keccak256(pk2));
        // the old key no longer works
        uint64 u = _until();
        bytes memory s = _sig(PING, "", u);
        vm.expectRevert(Covenant.WrongKey.selector);
        cov.execute(PING, "", u, pk, s);
        // the new one does
        _execAs(cov, pk2, PING, "");
        assertEq(cov.nonce(), 2);
    }

    function test_rotateKeyRequiresRegisteredKey() public {
        uint64 u = _until();
        bytes memory p = abi.encode(keccak256(_pk(3)));
        bytes memory s = _sig(ROTATE_KEY, p, u);
        vm.expectRevert(Covenant.KeyNotRegistered.selector);
        cov.execute(ROTATE_KEY, p, u, pk, s);
    }

    function test_unknownKindRejected() public {
        uint64 u = _until();
        bytes memory s = _sig(6, "", u);
        vm.expectRevert(Covenant.UnknownKind.selector);
        cov.execute(6, "", u, pk, s);
    }

    function test_malformedParamsRevert() public {
        uint64 u = _until();
        bytes memory p = hex"01";
        bytes memory s = _sig(TRANSFER_ETH, p, u);
        vm.expectRevert();
        cov.execute(TRANSFER_ETH, p, u, pk, s);
    }

    // ── Signature binding ────────────────────────────────────────────────────

    function test_badSignatureRejected() public {
        uint64 u = _until();
        bytes memory p = abi.encode(stranger, uint256(1 ether));
        bytes memory s = _sig(TRANSFER_ETH, p, u);
        s[100] = 0x01;
        vm.expectRevert(Covenant.BadSignature.selector);
        cov.execute(TRANSFER_ETH, p, u, pk, s);
    }

    function test_signatureBoundToParams() public {
        uint64 u = _until();
        bytes memory s = _sig(TRANSFER_ETH, abi.encode(stranger, uint256(1 ether)), u);
        vm.expectRevert(Covenant.BadSignature.selector);
        cov.execute(TRANSFER_ETH, abi.encode(stranger, uint256(9 ether)), u, pk, s);
    }

    function test_signatureBoundToKind() public {
        uint64 u = _until();
        bytes memory p = abi.encode(stranger, uint256(1 ether));
        bytes memory s = _sig(TRANSFER_ETH, p, u);
        vm.expectRevert(Covenant.BadSignature.selector);
        cov.execute(PING, p, u, pk, s);
    }

    function test_signatureBoundToValidUntil() public {
        uint64 u = _until();
        bytes memory s = _sig(PING, "", u);
        vm.expectRevert(Covenant.BadSignature.selector);
        cov.execute(PING, "", u + 1, pk, s);
    }

    function test_signatureBoundToContext() public {
        uint64 u = _until();
        bytes memory s = verifier.mockSig(pk, "", cov.digest(PING, "", u));
        vm.expectRevert(Covenant.BadSignature.selector);
        cov.execute(PING, "", u, pk, s);
        s = verifier.mockSig(pk, "VEX_V2", cov.digest(PING, "", u));
        vm.expectRevert(Covenant.BadSignature.selector);
        cov.execute(PING, "", u, pk, s);
    }

    function test_noReplay() public {
        uint64 u = _until();
        bytes memory s = _sig(PING, "", u);
        cov.execute(PING, "", u, pk, s);
        vm.expectRevert(Covenant.BadSignature.selector);
        cov.execute(PING, "", u, pk, s);
    }

    function test_noCrossCovenantReplay() public {
        Covenant other = factory.create(pk, _heirs(), _bps(), INACTIVITY, GRACE, bytes32(uint256(1)));
        vm.deal(address(other), 1 ether);
        uint64 u = _until();
        bytes memory p = abi.encode(stranger, uint256(1 ether));
        bytes memory s = _sig(TRANSFER_ETH, p, u);
        vm.expectRevert(Covenant.BadSignature.selector);
        other.execute(TRANSFER_ETH, p, u, pk, s);
    }

    function test_noCrossChainReplay() public {
        uint64 u = _until();
        bytes memory s = _sig(PING, "", u);
        vm.chainId(999);
        vm.expectRevert(Covenant.BadSignature.selector);
        cov.execute(PING, "", u, pk, s);
    }

    function test_wrongKeyRejected() public {
        bytes memory pk2 = _pk(2);
        verifier.register(pk2);
        uint64 u = _until();
        bytes memory s = verifier.mockSig(pk2, CTX, cov.digest(PING, "", u));
        vm.expectRevert(Covenant.WrongKey.selector);
        cov.execute(PING, "", u, pk2, s);
    }

    function test_expiredRejected() public {
        uint64 u = _until();
        bytes memory s = _sig(PING, "", u);
        vm.warp(u + 1);
        vm.expectRevert(Covenant.Expired.selector);
        cov.execute(PING, "", u, pk, s);
    }

    function test_validUntilIsInclusive() public {
        uint64 u = _until();
        bytes memory s = _sig(PING, "", u);
        vm.warp(u);
        cov.execute(PING, "", u, pk, s);
        assertEq(cov.nonce(), 1);
    }

    // ── Claim lifecycle ──────────────────────────────────────────────────────

    function test_startClaimNeedsInactivity() public {
        vm.warp(block.timestamp + INACTIVITY - 1);
        vm.prank(h1);
        vm.expectRevert(Covenant.NotInactive.selector);
        cov.startClaim();
        vm.warp(block.timestamp + 1);
        vm.prank(h1);
        cov.startClaim();
        assertEq(uint8(cov.state()), uint8(Covenant.State.Claiming));
        assertEq(cov.claimStartedAt(), block.timestamp);
    }

    function test_onlyHeirStartsClaim() public {
        vm.warp(block.timestamp + INACTIVITY);
        vm.prank(stranger);
        vm.expectRevert(Covenant.NotHeir.selector);
        cov.startClaim();
    }

    function test_startClaimTwiceRejected() public {
        vm.warp(block.timestamp + INACTIVITY);
        vm.prank(h1);
        cov.startClaim();
        vm.prank(h2);
        vm.expectRevert(Covenant.ClaimAlreadyStarted.selector);
        cov.startClaim();
    }

    function test_pingResetsInactivityClock() public {
        vm.warp(block.timestamp + INACTIVITY - 1);
        _exec(PING, "");
        vm.warp(block.timestamp + INACTIVITY - 1);
        vm.prank(h1);
        vm.expectRevert(Covenant.NotInactive.selector);
        cov.startClaim();
    }

    function test_ownerActionCancelsClaimDuringGrace() public {
        vm.warp(block.timestamp + INACTIVITY);
        vm.prank(h1);
        cov.startClaim();
        vm.warp(block.timestamp + GRACE - 1);
        _exec(PING, "");
        assertEq(cov.claimStartedAt(), 0);
        assertEq(uint8(cov.state()), uint8(Covenant.State.Active));
        vm.prank(h1);
        vm.expectRevert(Covenant.NotInactive.selector);
        cov.startClaim();
    }

    function test_openAfterGrace() public {
        vm.warp(block.timestamp + INACTIVITY);
        vm.prank(h1);
        cov.startClaim();
        vm.warp(block.timestamp + GRACE - 1);
        assertEq(uint8(cov.state()), uint8(Covenant.State.Claiming));
        vm.warp(block.timestamp + 1);
        assertEq(uint8(cov.state()), uint8(Covenant.State.Open));
    }

    function test_ownerLockedOutOnceOpen() public {
        _open(h1);
        uint64 u = _until();
        bytes memory s = _sig(PING, "", u);
        vm.expectRevert(Covenant.VaultOpen.selector);
        cov.execute(PING, "", u, pk, s);
    }

    function test_claimBeforeOpenRejected() public {
        vm.prank(h1);
        vm.expectRevert(Covenant.NotOpen.selector);
        cov.claim(address(0), h1);
        vm.warp(block.timestamp + INACTIVITY);
        vm.prank(h1);
        cov.startClaim();
        vm.prank(h1);
        vm.expectRevert(Covenant.NotOpen.selector);
        cov.claim(address(0), h1);
    }

    function test_claimSplitsEth() public {
        _open(h2);
        vm.prank(h1);
        cov.claim(address(0), h1);
        vm.prank(h2);
        cov.claim(address(0), h2);
        vm.prank(h3);
        cov.claim(address(0), h3);
        assertEq(h1.balance, 5 ether);
        assertEq(h2.balance, 3 ether);
        assertEq(h3.balance, 2 ether);
        assertEq(address(cov).balance, 0);
    }

    function test_claimSplitsErc20AndNoReturnToken() public {
        _open(h1);
        vm.prank(h1);
        cov.claim(address(token), h1);
        vm.prank(h3);
        cov.claim(address(nrToken), h3);
        assertEq(token.balanceOf(h1), 500e6);
        assertEq(nrToken.balanceOf(h3), 200e6);
    }

    function test_claimToOtherAddress() public {
        _open(h1);
        vm.prank(h1);
        cov.claim(address(0), stranger);
        assertEq(stranger.balance, 5 ether);
        assertEq(cov.released(address(0), h1), 5 ether);
    }

    function test_claimTwicePaysNothingMore() public {
        _open(h1);
        vm.prank(h1);
        cov.claim(address(0), h1);
        vm.prank(h1);
        vm.expectRevert(Covenant.NothingToClaim.selector);
        cov.claim(address(0), h1);
    }

    function test_strangerCannotClaim() public {
        _open(h1);
        vm.prank(stranger);
        vm.expectRevert(Covenant.NotHeir.selector);
        cov.claim(address(0), stranger);
    }

    function test_lateDepositsAreSplitToo() public {
        _open(h1);
        vm.prank(h1);
        cov.claim(address(0), h1); // 5 of 10
        vm.deal(stranger, 10 ether);
        vm.prank(stranger);
        (bool ok,) = address(cov).call{value: 10 ether}("");
        assertTrue(ok);
        assertEq(cov.pending(address(0), h1), 5 ether, "half of the new 10");
        assertEq(cov.pending(address(0), h2), 6 ether, "30% of 20 total");
        vm.prank(h2);
        cov.claim(address(0), h2);
        vm.prank(h3);
        cov.claim(address(0), h3);
        vm.prank(h1);
        cov.claim(address(0), h1);
        assertEq(h1.balance, 10 ether);
        assertEq(h2.balance, 6 ether);
        assertEq(h3.balance, 4 ether);
        assertEq(address(cov).balance, 0);
    }

    function test_rejectingHeirDoesNotBlockOthers() public {
        RejectEth r = new RejectEth();
        address[] memory a = new address[](2);
        (a[0], a[1]) = (address(r), h1);
        uint16[] memory b = new uint16[](2);
        (b[0], b[1]) = (5000, 5000);
        _exec(SET_HEIRS, abi.encode(a, b));
        _open(h1);
        vm.prank(h1);
        cov.claim(address(0), h1);
        assertEq(h1.balance, 5 ether);
        // the rejecting heir can still route its share elsewhere
        (bool ok,) = r.exec(address(cov), abi.encodeCall(Covenant.claim, (address(0), stranger)));
        assertTrue(ok);
        assertEq(stranger.balance, 5 ether);
    }

    function test_claimToZeroRejected() public {
        _open(h1);
        vm.prank(h1);
        vm.expectRevert(Covenant.ZeroAddress.selector);
        cov.claim(address(0), address(0));
    }

    function test_claimToVaultRejected() public {
        _open(h1);
        vm.prank(h1);
        vm.expectRevert(Covenant.InvalidRecipient.selector);
        cov.claim(address(0), address(cov));
    }

    function test_pendingIsZeroBeforeOpen() public view {
        assertEq(cov.pending(address(0), h1), 0);
    }

    // ── Reentrancy ───────────────────────────────────────────────────────────

    function test_reentrancyFromTransferBlocked() public {
        Reenter r = new Reenter();
        uint64 u = _until();
        // r re-enters execute with a fresh ping while receiving ETH
        bytes memory inner = abi.encodeCall(Covenant.execute, (PING, "", u, pk, _sigAtNonce(PING, "", u, 1)));
        r.arm(address(cov), inner);
        _exec(TRANSFER_ETH, abi.encode(address(r), uint256(1 ether)));
        assertFalse(r.lastOk(), "re-entry must fail");
        assertEq(cov.nonce(), 1);
    }

    function test_reentrancyFromClaimBlocked() public {
        Reenter r = new Reenter();
        address[] memory a = new address[](2);
        (a[0], a[1]) = (address(r), h1);
        uint16[] memory b = new uint16[](2);
        (b[0], b[1]) = (5000, 5000);
        _exec(SET_HEIRS, abi.encode(a, b));
        _open(h1);
        r.arm(address(cov), abi.encodeCall(Covenant.claim, (address(0), address(r))));
        (bool ok,) = r.exec(address(cov), abi.encodeCall(Covenant.claim, (address(0), address(r))));
        assertTrue(ok);
        assertFalse(r.lastOk(), "re-entering claim must fail");
        assertEq(address(r).balance, 5 ether, "paid once");
    }

    function _sigAtNonce(uint8 kind, bytes memory params, uint64 until, uint256 n) internal view returns (bytes memory) {
        bytes32 d = keccak256(
            abi.encode(keccak256("COV_V1_ACTION"), block.chainid, address(cov), n, until, kind, keccak256(params))
        );
        return verifier.mockSig(pk, CTX, d);
    }

    // ── Fuzz ─────────────────────────────────────────────────────────────────

    function testFuzz_claimNeverOverpays(uint96 eth, uint16 b1, uint16 b2, uint96 late) public {
        b1 = uint16(bound(b1, 1, 9998));
        b2 = uint16(bound(b2, 1, 9999 - b1));
        address[] memory a = new address[](3);
        (a[0], a[1], a[2]) = (h1, h2, h3);
        uint16[] memory b = new uint16[](3);
        (b[0], b[1], b[2]) = (b1, b2, 10000 - b1 - b2);
        _exec(SET_HEIRS, abi.encode(a, b));
        vm.deal(address(cov), eth);
        _open(h1);
        vm.prank(h1);
        try cov.claim(address(0), h1) {} catch {}
        vm.deal(address(cov), address(cov).balance + late);
        uint256 total = uint256(eth) + late;
        for (uint256 i = 0; i < 3; i++) {
            vm.prank(a[i]);
            try cov.claim(address(0), a[i]) {} catch {}
        }
        uint256 paid = h1.balance + h2.balance + h3.balance;
        assertLe(paid, total);
        assertLt(total - paid, 3, "dust from rounding is at most one wei per heir");
        assertEq(h1.balance, total * b1 / 10000);
    }

    function testFuzz_cannotStartClaimEarly(uint64 dt) public {
        dt = uint64(bound(dt, 0, INACTIVITY - 1));
        vm.warp(block.timestamp + dt);
        vm.prank(h1);
        vm.expectRevert(Covenant.NotInactive.selector);
        cov.startClaim();
    }

    function testFuzz_periodsWithinBounds(uint64 i, uint64 g) public {
        uint64 u = _until();
        bytes memory p = abi.encode(i, g);
        bytes memory s = _sig(SET_PERIODS, p, u);
        bool valid = i >= 30 days && i <= 3650 days && g >= 2 days && g <= 90 days;
        if (!valid) vm.expectRevert(Covenant.InvalidPeriods.selector);
        cov.execute(SET_PERIODS, p, u, pk, s);
        if (valid) assertEq(cov.inactivity(), i);
    }

    function testFuzz_transferEth(uint256 amount) public {
        amount = bound(amount, 0, 10 ether);
        _exec(TRANSFER_ETH, abi.encode(stranger, amount));
        assertEq(stranger.balance, amount);
    }

    function testFuzz_transferMoreThanBalanceReverts(uint256 amount) public {
        amount = bound(amount, 10 ether + 1, type(uint128).max);
        uint64 u = _until();
        bytes memory p = abi.encode(stranger, amount);
        bytes memory s = _sig(TRANSFER_ETH, p, u);
        vm.expectRevert(Covenant.TransferFailed.selector);
        cov.execute(TRANSFER_ETH, p, u, pk, s);
    }
}
