// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test, console} from "forge-std/Test.sol";
import {Covenant} from "../src/Covenant.sol";
import {CovenantFactory} from "../src/CovenantFactory.sol";
import {MlDsa65Verifier} from "../src/verifiers/MlDsa65Verifier.sol";
import {GasMeter, TxGas} from "./utils/TxGas.sol";

/// @notice End to end on the REAL ML-DSA-65 verifier, with signatures made by the SDK (sdk/scripts/make-fixtures.mjs).
/// Each case first checks covenant.digest(...) == the SDK's digest, so the SDK and the contract agree byte for byte.
contract CovenantE2ETest is Test, TxGas {
    string constant FIX = "test/vectors/cov-fixtures.json";
    address constant COVENANT = 0xC0FE000000000000000000000000000000000001;
    address constant ALICE = address(0xA11CE);
    address constant BOB = address(0xB0B);
    address constant H1 = address(0x4E1);
    address constant H2 = address(0x4E2);

    string j;
    MlDsa65Verifier verifier;
    Covenant cov;
    bytes ownerPk;
    bytes secondPk;
    uint64 until;
    GasMeter meter;

    function setUp() public {
        j = vm.readFile(FIX);
        assertEq(vm.parseJsonUint(j, ".chainId"), block.chainid, "fixtures signed for this chain");
        assertEq(vm.parseJsonAddress(j, ".covenant"), COVENANT);
        until = uint64(vm.parseJsonUint(j, ".validUntil"));
        ownerPk = vm.parseJsonBytes(j, ".keys.owner.pk");
        secondPk = vm.parseJsonBytes(j, ".keys.second.pk");
        assertEq(keccak256(ownerPk), vm.parseJsonBytes32(j, ".keys.owner.keyHash"), "SDK keyHash");

        vm.warp(1_800_000_000);
        verifier = new MlDsa65Verifier();
        verifier.register(ownerPk);
        verifier.register(secondPk);
        address[] memory hs = new address[](2);
        (hs[0], hs[1]) = (H1, H2);
        uint16[] memory bs = new uint16[](2);
        (bs[0], bs[1]) = (5000, 5000);
        deployCodeTo("Covenant.sol:Covenant", abi.encode(verifier, keccak256(ownerPk), hs, bs, uint64(180 days), uint64(14 days)), COVENANT);
        cov = Covenant(payable(COVENANT));
        vm.deal(COVENANT, 5 ether);
        meter = new GasMeter();
    }

    function _case(string memory name) internal view returns (uint8 kind, bytes memory params, bytes memory sig) {
        string memory p = string.concat(".cases.", name);
        assertEq(vm.parseJsonUint(j, string.concat(p, ".nonce")), cov.nonce(), string.concat(name, ": nonce"));
        kind = uint8(vm.parseJsonUint(j, string.concat(p, ".kind")));
        params = vm.parseJsonBytes(j, string.concat(p, ".params"));
        sig = vm.parseJsonBytes(j, string.concat(p, ".sig"));
        assertEq(cov.digest(kind, params, until), vm.parseJsonBytes32(j, string.concat(p, ".digest")), string.concat(name, ": digest SDK == contract"));
    }

    function _run(string memory name, bytes memory pk) internal {
        (uint8 kind, bytes memory params, bytes memory sig) = _case(name);
        cov.execute(kind, params, until, pk, sig);
    }

    function test_fullLifecycleWithRealSignatures() public {
        _run("ping", ownerPk);
        assertEq(cov.nonce(), 1);

        _run("transfer_eth", ownerPk);
        assertEq(ALICE.balance, 1 ether);

        _run("set_heirs", ownerPk);
        assertEq(cov.shareOf(ALICE), 7000);
        assertEq(cov.shareOf(BOB), 3000);
        assertEq(cov.shareOf(H1), 0);

        _run("set_periods", ownerPk);
        assertEq(cov.inactivity(), 365 days);
        assertEq(cov.grace(), 30 days);

        _run("rotate_key", ownerPk);
        assertEq(cov.keyHash(), keccak256(secondPk));

        _run("ping_new_key", secondPk);
        assertEq(cov.nonce(), 6);

        // heirs inherit after silence + grace
        vm.warp(block.timestamp + 365 days);
        vm.prank(BOB);
        cov.startClaim();
        vm.warp(block.timestamp + 30 days);
        vm.prank(ALICE);
        cov.claim(address(0), ALICE);
        vm.prank(BOB);
        cov.claim(address(0), BOB);
        assertEq(ALICE.balance, 1 ether + 2.8 ether);
        assertEq(BOB.balance, 1.2 ether);
    }

    function test_rejectsEmptyContextSignature() public {
        (uint8 kind, bytes memory params,) = _case("ping");
        bytes memory bad = vm.parseJsonBytes(j, ".negatives.empty_context");
        vm.expectRevert(Covenant.BadSignature.selector);
        cov.execute(kind, params, until, ownerPk, bad);
    }

    function test_rejectsVexContextSignature() public {
        (uint8 kind, bytes memory params,) = _case("ping");
        bytes memory bad = vm.parseJsonBytes(j, ".negatives.vex_context");
        vm.expectRevert(Covenant.BadSignature.selector);
        cov.execute(kind, params, until, ownerPk, bad);
    }

    function test_rejectsOtherKeyEvenIfRegistered() public {
        (uint8 kind, bytes memory params,) = _case("ping");
        bytes memory bad = vm.parseJsonBytes(j, ".negatives.second_key");
        vm.expectRevert(Covenant.WrongKey.selector);
        cov.execute(kind, params, until, secondPk, bad);
        vm.expectRevert(Covenant.BadSignature.selector);
        cov.execute(kind, params, until, ownerPk, bad);
    }

    function test_rejectsTamperedSignature() public {
        (uint8 kind, bytes memory params, bytes memory sig) = _case("ping");
        sig[1000] = bytes1(uint8(sig[1000]) ^ 0x01);
        vm.expectRevert(Covenant.BadSignature.selector);
        cov.execute(kind, params, until, ownerPk, sig);
    }

    function test_rejectsOutOfOrder() public {
        bytes memory params = vm.parseJsonBytes(j, ".cases.transfer_eth.params");
        bytes memory sig = vm.parseJsonBytes(j, ".cases.transfer_eth.sig");
        vm.expectRevert(Covenant.BadSignature.selector);
        cov.execute(1, params, until, ownerPk, sig);
    }

    /// @dev Gas of an owner action with a real ML-DSA-65 signature, and that it fits one transaction (EIP-7825 cap).
    function test_gasExecuteRealSignature() public {
        (uint8 kind, bytes memory params, bytes memory sig) = _case("ping");
        bytes memory cd = abi.encodeCall(Covenant.execute, (kind, params, until, ownerPk, sig));
        (bool ok,, uint256 used) = meter.run(COVENANT, cd, TX_GAS_CAP);
        assertTrue(ok);
        uint256 txGas = _txGas(used, cd);
        console.log("execute(ping) exec gas:", used);
        console.log("execute(ping) tx gas  :", txGas);
        assertLt(txGas, TX_GAS_CAP);
    }

    /// @dev Gas of creating a Covenant through the factory with a fresh key (includes key registration).
    function test_gasCreateWithFreshKey() public {
        CovenantFactory f = new CovenantFactory(verifier);
        bytes memory freshPk = ownerPk;
        freshPk[5] = bytes1(uint8(freshPk[5]) ^ 0xff); // a different (well-formed length) key, not yet registered
        address[] memory hs = new address[](2);
        (hs[0], hs[1]) = (H1, H2);
        uint16[] memory bs = new uint16[](2);
        (bs[0], bs[1]) = (5000, 5000);
        bytes memory cd = abi.encodeCall(CovenantFactory.create, (freshPk, hs, bs, uint64(180 days), uint64(14 days), bytes32(0)));
        (bool ok,, uint256 used) = meter.run(address(f), cd, TX_GAS_CAP);
        assertTrue(ok, "create with registration fits one capped transaction");
        console.log("create (fresh key) exec gas:", used);
        console.log("create (fresh key) tx gas  :", _txGas(used, cd));
        // with an already registered key
        bytes memory cd2 = abi.encodeCall(CovenantFactory.create, (ownerPk, hs, bs, uint64(180 days), uint64(14 days), bytes32(uint256(1))));
        (bool ok2,, uint256 used2) = meter.run(address(f), cd2, TX_GAS_CAP);
        assertTrue(ok2);
        console.log("create (known key) tx gas  :", _txGas(used2, cd2));
    }
}
