// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IMlDsa65Verifier} from "../../src/interfaces/IMlDsa65Verifier.sol";

/// @notice TEST ONLY. An IMlDsa65Verifier whose "signature" is a deterministic function of (pk, context, digest), so
/// logic, fuzz and invariant tests can sign as many actions as they like without ML-DSA. Unlike an accept-all mock it
/// still binds the signature: a signature made for another digest, key or context is rejected. Real ML-DSA binding is
/// covered by CovenantE2E.t.sol and MlDsa65Verifier.t.sol on the real verifier.
contract MockMlDsa is IMlDsa65Verifier {
    mapping(bytes32 pkHash => bool) internal _registered;

    function register(bytes calldata pk) external returns (bytes32 pkHash) {
        require(pk.length == 1952, "pk length");
        pkHash = keccak256(pk);
        _registered[pkHash] = true;
    }

    function isRegistered(bytes32 pkHash) external view returns (bool) {
        return _registered[pkHash];
    }

    function verify(bytes calldata pk, bytes32 digest, bytes calldata sig) external view returns (bool) {
        return _ok(pk, "", digest, sig);
    }

    function verifyWithContext(bytes calldata pk, bytes calldata ctx, bytes32 digest, bytes calldata sig)
        external
        view
        returns (bool)
    {
        return _ok(pk, ctx, digest, sig);
    }

    function _ok(bytes calldata pk, bytes memory ctx, bytes32 digest, bytes calldata sig) internal view returns (bool) {
        if (pk.length != 1952 || sig.length != 3309 || ctx.length > 255) return false;
        if (!_registered[keccak256(pk)]) return false;
        return keccak256(sig) == keccak256(mockSig(pk, ctx, digest));
    }

    /// @notice The only signature this mock accepts for (pk, ctx, digest): 3309 bytes starting with a keccak tag.
    function mockSig(bytes memory pk, bytes memory ctx, bytes32 digest) public pure returns (bytes memory s) {
        s = new bytes(3309);
        bytes32 tag = keccak256(abi.encode(keccak256(pk), keccak256(ctx), digest));
        assembly ("memory-safe") {
            mstore(add(s, 32), tag)
        }
    }
}
