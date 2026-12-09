// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Covenant} from "../src/Covenant.sol";
import {CovenantFactory} from "../src/CovenantFactory.sol";
import {CovenantBase} from "./utils/CovenantBase.sol";

contract CovenantFactoryTest is CovenantBase {
    function test_predictMatchesCreate() public {
        bytes memory pk2 = _pk(7);
        bytes32 salt = bytes32(uint256(42));
        address p = factory.predict(keccak256(pk2), _heirs(), _bps(), INACTIVITY, GRACE, salt);
        assertEq(p.code.length, 0);
        Covenant c = factory.create(pk2, _heirs(), _bps(), INACTIVITY, GRACE, salt);
        assertEq(address(c), p);
        assertTrue(factory.isCovenant(p));
        assertGt(p.code.length, 0);
    }

    function test_createRegistersKey() public {
        bytes memory pk2 = _pk(8);
        assertFalse(verifier.isRegistered(keccak256(pk2)));
        factory.create(pk2, _heirs(), _bps(), INACTIVITY, GRACE, bytes32(0));
        assertTrue(verifier.isRegistered(keccak256(pk2)));
    }

    function test_createEmitsEvent() public {
        bytes memory pk2 = _pk(9);
        address p = factory.predict(keccak256(pk2), _heirs(), _bps(), INACTIVITY, GRACE, bytes32(0));
        vm.expectEmit(true, true, false, true, address(factory));
        emit CovenantFactory.Created(p, keccak256(pk2), _heirs(), _bps(), INACTIVITY, GRACE);
        factory.create(pk2, _heirs(), _bps(), INACTIVITY, GRACE, bytes32(0));
    }

    /// @dev The address depends on every init parameter: a front-runner who copies your key hash and salt but names
    /// other heirs lands at another address, and yours stays free.
    function test_addressBindsEveryParameter() public view {
        bytes32 kh = keccak256(pk);
        address base = factory.predict(kh, _heirs(), _bps(), INACTIVITY, GRACE, bytes32(0));
        address[] memory other = _heirs();
        other[2] = stranger;
        uint16[] memory ob = _bps();
        (ob[0], ob[1]) = (3000, 5000);
        assertTrue(base != factory.predict(kh, other, _bps(), INACTIVITY, GRACE, bytes32(0)), "heirs");
        assertTrue(base != factory.predict(kh, _heirs(), ob, INACTIVITY, GRACE, bytes32(0)), "shares");
        assertTrue(base != factory.predict(kh, _heirs(), _bps(), INACTIVITY + 1, GRACE, bytes32(0)), "inactivity");
        assertTrue(base != factory.predict(kh, _heirs(), _bps(), INACTIVITY, GRACE + 1, bytes32(0)), "grace");
        assertTrue(base != factory.predict(keccak256(_pk(5)), _heirs(), _bps(), INACTIVITY, GRACE, bytes32(0)), "key");
        assertTrue(base != factory.predict(kh, _heirs(), _bps(), INACTIVITY, GRACE, bytes32(uint256(1))), "salt");
    }

    function test_sameParamsTwiceReverts() public {
        vm.expectRevert(CovenantFactory.DeployFailed.selector);
        factory.create(pk, _heirs(), _bps(), INACTIVITY, GRACE, bytes32(0));
    }

    function test_invalidParamsRevert() public {
        address[] memory none = new address[](0);
        uint16[] memory noBps = new uint16[](0);
        vm.expectRevert(CovenantFactory.DeployFailed.selector);
        factory.create(_pk(11), none, noBps, INACTIVITY, GRACE, bytes32(0));
    }

    function test_badPkLengthReverts() public {
        vm.expectRevert();
        factory.create(new bytes(100), _heirs(), _bps(), INACTIVITY, GRACE, bytes32(0));
    }

    function test_anyoneCanCreateForAnyone() public {
        vm.prank(stranger);
        Covenant c = factory.create(_pk(12), _heirs(), _bps(), INACTIVITY, GRACE, bytes32(0));
        assertEq(c.keyHash(), keccak256(_pk(12)), "the creator gets no power: only the key controls it");
    }

    function test_isCovenantFalseForOthers() public view {
        assertFalse(factory.isCovenant(stranger));
    }
}
