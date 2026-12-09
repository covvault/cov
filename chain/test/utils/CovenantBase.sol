// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {Covenant} from "../../src/Covenant.sol";
import {CovenantFactory} from "../../src/CovenantFactory.sol";
import {MockMlDsa} from "./MockMlDsa.sol";

/// @notice Shared setup: a mock verifier, a factory, an owner key and a covenant with three heirs.
abstract contract CovenantBase is Test {
    uint64 internal constant DAY = 1 days;
    uint64 internal constant INACTIVITY = 180 days;
    uint64 internal constant GRACE = 14 days;
    bytes internal constant CTX = "COV_V1";

    MockMlDsa internal verifier;
    CovenantFactory internal factory;
    Covenant internal cov;

    bytes internal pk;
    address internal h1 = makeAddr("heir1");
    address internal h2 = makeAddr("heir2");
    address internal h3 = makeAddr("heir3");
    address internal stranger = makeAddr("stranger");
    address internal relayer = makeAddr("relayer");

    function setUp() public virtual {
        vm.warp(1_800_000_000);
        verifier = new MockMlDsa();
        factory = new CovenantFactory(verifier);
        pk = _pk(1);
        cov = factory.create(pk, _heirs(), _bps(), INACTIVITY, GRACE, bytes32(0));
    }

    function _pk(uint256 seed) internal pure returns (bytes memory p) {
        p = new bytes(1952);
        for (uint256 i = 0; i < 1952; i += 32) {
            bytes32 w = keccak256(abi.encode(seed, i));
            for (uint256 j = 0; j < 32 && i + j < 1952; j++) {
                p[i + j] = w[j];
            }
        }
    }

    function _heirs() internal view returns (address[] memory a) {
        a = new address[](3);
        (a[0], a[1], a[2]) = (h1, h2, h3);
    }

    function _bps() internal pure returns (uint16[] memory b) {
        b = new uint16[](3);
        (b[0], b[1], b[2]) = (5000, 3000, 2000);
    }

    function _until() internal view returns (uint64) {
        return uint64(block.timestamp + 1 hours);
    }

    /// @dev Signs (with the mock) and submits an owner action at the covenant's current nonce, from the relayer.
    function _exec(uint8 kind, bytes memory params) internal {
        _execAs(cov, pk, kind, params);
    }

    function _execAs(Covenant c, bytes memory key, uint8 kind, bytes memory params) internal {
        uint64 until = _until();
        bytes32 d = c.digest(kind, params, until);
        bytes memory sig = verifier.mockSig(key, CTX, d);
        vm.prank(relayer);
        c.execute(kind, params, until, key, sig);
    }

    function _sig(uint8 kind, bytes memory params, uint64 until) internal view returns (bytes memory) {
        return verifier.mockSig(pk, CTX, cov.digest(kind, params, until));
    }

    /// @dev Moves past the inactivity period, has `heir` start a claim, then moves past the grace period.
    function _open(address heir) internal {
        vm.warp(cov.lastProof() + cov.inactivity());
        vm.prank(heir);
        cov.startClaim();
        vm.warp(block.timestamp + cov.grace());
    }
}
