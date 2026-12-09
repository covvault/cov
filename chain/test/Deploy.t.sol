// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {Deploy} from "../script/Deploy.s.sol";
import {CovenantFactory} from "../src/CovenantFactory.sol";

contract DeployTest is Test {
    /// @dev The script refuses any chain but anvil unless COV_ALLOW_LIVE=1 is set by the person deploying.
    function test_refusesLiveChainWithoutFlag() public {
        Deploy d = new Deploy();
        vm.chainId(4663);
        vm.expectRevert(abi.encodeWithSelector(Deploy.LiveDeployNotAllowed.selector, uint256(4663)));
        d.run();
    }

    function test_localDeployWiresFactoryToVerifier() public {
        Deploy d = new Deploy();
        (address verifier, address factory) = d.run();
        assertEq(address(CovenantFactory(factory).VERIFIER()), verifier);
        assertGt(verifier.code.length, 0);
    }
}
