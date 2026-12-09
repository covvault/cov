// SPDX-License-Identifier: MIT
pragma solidity 0.8.37;

import {Script, console} from "forge-std/Script.sol";
import {CovenantFactory} from "../src/CovenantFactory.sol";
import {MlDsa65Verifier} from "../src/verifiers/MlDsa65Verifier.sol";
import {IMlDsa65Verifier} from "../src/interfaces/IMlDsa65Verifier.sol";

/// @notice Deploys CovenantFactory (and, unless one is given, an MlDsa65Verifier) and writes deployments/<chainid>.json.
///
/// Local (anvil, chain 31337), no key needed:
///   forge script script/Deploy.s.sol --rpc-url http://127.0.0.1:8545 --broadcast --unlocked --sender <anvil account>
///
/// Any other chain refuses to run unless COV_ALLOW_LIVE=1. On a mainnet, reuse Vex's verifier (no admin, same code on
/// every chain) instead of paying for a new one:
///   MLDSA_VERIFIER=0x1Cebe732cDD9349A269ed90F22E0e03Fc6D79AdF COV_ALLOW_LIVE=1 forge script ... --broadcast --account <keystore>
/// The script checks that address's code hash against MLDSA_VERIFIER_CODEHASH (default: the hash of Vex's deployment).
/// Keys: use a foundry keystore (--account) or a hardware wallet (--ledger). Never put a private key in a file.
contract Deploy is Script {
    bytes32 constant VEX_VERIFIER_CODEHASH = 0x980fa8833a1b4c59b017f1a4be47601d8a0bf26a09fa398356f0ec9374f9ff03;

    error LiveDeployNotAllowed(uint256 chainId);
    error VerifierCodeHashMismatch(address verifier, bytes32 got, bytes32 expected);

    function run() external returns (address verifier, address factory) {
        if (block.chainid != 31337 && !vm.envOr("COV_ALLOW_LIVE", false)) revert LiveDeployNotAllowed(block.chainid);

        verifier = vm.envOr("MLDSA_VERIFIER", address(0));
        if (verifier != address(0)) {
            bytes32 expected = vm.envOr("MLDSA_VERIFIER_CODEHASH", VEX_VERIFIER_CODEHASH);
            if (verifier.codehash != expected) revert VerifierCodeHashMismatch(verifier, verifier.codehash, expected);
        }

        vm.startBroadcast();
        if (verifier == address(0)) verifier = address(new MlDsa65Verifier());
        factory = address(new CovenantFactory(IMlDsa65Verifier(verifier)));
        vm.stopBroadcast();

        console.log("mlDsaVerifier ", verifier);
        console.log("factory       ", factory);

        string memory o = "deployment";
        vm.serializeUint(o, "chainId", block.chainid);
        vm.serializeAddress(o, "mlDsaVerifier", verifier);
        vm.serializeBytes32(o, "mlDsaVerifierCodeHash", verifier.codehash);
        vm.serializeAddress(o, "factory", factory);
        string memory json = vm.serializeBytes32(o, "factoryCodeHash", factory.codehash);
        vm.writeJson(json, string.concat("./deployments/", vm.toString(block.chainid), ".json"));
    }
}
