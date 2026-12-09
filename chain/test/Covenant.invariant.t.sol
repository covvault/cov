// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {Covenant} from "../src/Covenant.sol";
import {CovenantFactory} from "../src/CovenantFactory.sol";
import {MockMlDsa} from "./utils/MockMlDsa.sol";

/// @notice Drives a Covenant through random owner actions, deposits, time jumps, claims and claim starts.
contract CovenantHandler is Test {
    Covenant public cov;
    MockMlDsa public verifier;
    bytes public pk;
    address[4] public pool;

    uint256 public deposited;
    uint256 public ownerOut;
    bool public everOpen;
    uint256 public nonceAtOpen;
    uint256 public calls;

    constructor(Covenant c, MockMlDsa v, bytes memory k) {
        cov = c;
        verifier = v;
        pk = k;
        for (uint256 i = 0; i < 4; i++) {
            pool[i] = address(uint160(0xBEE0 + i));
        }
    }

    function poolAt(uint256 i) external view returns (address) {
        return pool[i];
    }

    function _note() internal {
        calls++;
        if (!everOpen && cov.state() == Covenant.State.Open) {
            everOpen = true;
            nonceAtOpen = cov.nonce();
        }
    }

    function _sign(uint8 kind, bytes memory params, uint64 until) internal view returns (bytes memory) {
        return verifier.mockSig(pk, "COV_V1", cov.digest(kind, params, until));
    }

    function _owner(uint8 kind, bytes memory params) internal returns (bool ok) {
        uint64 until = uint64(block.timestamp + 1 hours);
        bytes memory sig = _sign(kind, params, until);
        try cov.execute(kind, params, until, pk, sig) {
            ok = true;
        } catch {}
    }

    function ping() external {
        _owner(0, "");
        _note();
    }

    function transferEth(uint256 amount) external {
        amount = bound(amount, 0, address(cov).balance);
        if (_owner(1, abi.encode(address(0xD00D), amount))) ownerOut += amount;
        _note();
    }

    function setHeirs(uint256 seed) external {
        uint256 n = bound(seed, 1, 4);
        address[] memory a = new address[](n);
        uint16[] memory b = new uint16[](n);
        uint16 left = 10_000;
        for (uint256 i = 0; i < n; i++) {
            a[i] = pool[(seed + i) % 4];
            b[i] = i == n - 1 ? left : uint16(bound(uint256(keccak256(abi.encode(seed, i))), 1, left - (n - 1 - i)));
            left -= b[i];
        }
        _owner(3, abi.encode(a, b));
        _note();
    }

    function deposit(uint256 amount) external {
        amount = bound(amount, 0, 100 ether);
        vm.deal(address(this), amount);
        (bool ok,) = address(cov).call{value: amount}("");
        if (ok) deposited += amount;
        _note();
    }

    function warp(uint256 dt) external {
        vm.warp(block.timestamp + bound(dt, 0, 200 days));
        _note();
    }

    function startClaim(uint256 i) external {
        vm.prank(pool[i % 4]);
        try cov.startClaim() {} catch {}
        _note();
    }

    function claim(uint256 i) external {
        address h = pool[i % 4];
        vm.prank(h);
        try cov.claim(address(0), h) {} catch {}
        _note();
    }

    receive() external payable {}
}

contract CovenantInvariantTest is Test {
    CovenantHandler handler;
    Covenant cov;

    function setUp() public {
        vm.warp(1_800_000_000);
        MockMlDsa v = new MockMlDsa();
        CovenantFactory f = new CovenantFactory(v);
        bytes memory pk = new bytes(1952);
        pk[0] = 0x42;
        address[] memory a = new address[](2);
        (a[0], a[1]) = (address(uint160(0xBEE0)), address(uint160(0xBEE1)));
        uint16[] memory b = new uint16[](2);
        (b[0], b[1]) = (6000, 4000);
        cov = f.create(pk, a, b, 30 days, 2 days, bytes32(0));
        handler = new CovenantHandler(cov, v, pk);
        targetContract(address(handler));
    }

    /// @dev ETH is conserved: what came in = what is held + what the owner sent + what heirs claimed.
    function invariant_ethConserved() public view {
        assertEq(handler.deposited(), address(cov).balance + handler.ownerOut() + cov.totalReleased(address(0)));
    }

    /// @dev The per-heir ledger adds up, and no heir ever got more than its share of everything received.
    function invariant_noHeirOverpaid() public view {
        uint256 sum;
        uint256 received = address(cov).balance + cov.totalReleased(address(0));
        for (uint256 i = 0; i < 4; i++) {
            address h = handler.poolAt(i);
            uint256 r = cov.released(address(0), h);
            sum += r;
            assertLe(r, received * cov.shareOf(h) / 10_000);
        }
        assertEq(sum, cov.totalReleased(address(0)));
    }

    /// @dev Nothing is paid out before the vault opens.
    function invariant_noClaimsBeforeOpen() public view {
        if (!handler.everOpen()) assertEq(cov.totalReleased(address(0)), 0);
    }

    /// @dev Open is final: it stays open and no owner action runs after it.
    function invariant_openIsFinal() public view {
        if (handler.everOpen()) {
            assertEq(uint8(cov.state()), uint8(Covenant.State.Open));
            assertEq(cov.nonce(), handler.nonceAtOpen());
        }
    }

    /// @dev Shares always sum to 10,000 over 1-8 heirs.
    function invariant_sharesSumToTotal() public view {
        (address[] memory hs, uint16[] memory bs) = cov.heirs();
        assertGt(hs.length, 0);
        assertLe(hs.length, 8);
        uint256 s;
        for (uint256 i = 0; i < bs.length; i++) {
            s += bs[i];
        }
        assertEq(s, 10_000);
    }

    /// @dev State and claimStartedAt agree.
    function invariant_stateConsistent() public view {
        Covenant.State st = cov.state();
        if (st == Covenant.State.Active) assertEq(cov.claimStartedAt(), 0);
        else assertGt(cov.claimStartedAt(), 0);
    }
}
