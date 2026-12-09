// SPDX-License-Identifier: MIT
pragma solidity 0.8.37;

import {Covenant} from "./Covenant.sol";
import {IMlDsa65Verifier} from "./interfaces/IMlDsa65Verifier.sol";

/// @title CovenantFactory: deploys Covenants at predictable addresses
/// @notice `create` registers the owner's ML-DSA-65 key at the verifier (idempotent) and deploys the Covenant with
/// CREATE2. The address depends on every init parameter (they are in the init code) and on a salt, so anyone may
/// create a Covenant for anyone: whoever does gets no power over it, and nobody can occupy your predicted address with
/// other heirs or periods. No owner, no admin, no upgrade, no fee.
contract CovenantFactory {
    IMlDsa65Verifier public immutable VERIFIER;

    /// @notice Covenants this factory deployed.
    mapping(address => bool) public isCovenant;

    event Created(
        address indexed covenant, bytes32 indexed keyHash, address[] heirs, uint16[] bps, uint64 inactivity, uint64 grace
    );

    error DeployFailed();

    constructor(IMlDsa65Verifier verifier) {
        VERIFIER = verifier;
    }

    /// @notice Registers `pk` (1,952 bytes) and deploys a Covenant controlled by it.
    function create(
        bytes calldata pk,
        address[] calldata heirs,
        uint16[] calldata bps,
        uint64 inactivity,
        uint64 grace,
        bytes32 salt
    ) external returns (Covenant c) {
        bytes32 kh = VERIFIER.register(pk);
        bytes memory init = _initCode(kh, heirs, bps, inactivity, grace);
        bytes32 s = _salt(kh, salt);
        address a;
        assembly ("memory-safe") {
            a := create2(0, add(init, 32), mload(init), s)
        }
        if (a == address(0)) revert DeployFailed();
        isCovenant[a] = true;
        emit Created(a, kh, heirs, bps, inactivity, grace);
        return Covenant(payable(a));
    }

    /// @notice The address `create` deploys to for these parameters.
    function predict(
        bytes32 keyHash,
        address[] calldata heirs,
        uint16[] calldata bps,
        uint64 inactivity,
        uint64 grace,
        bytes32 salt
    ) external view returns (address) {
        bytes32 h = keccak256(
            abi.encodePacked(
                bytes1(0xff),
                address(this),
                _salt(keyHash, salt),
                keccak256(_initCode(keyHash, heirs, bps, inactivity, grace))
            )
        );
        return address(uint160(uint256(h)));
    }

    function _initCode(bytes32 kh, address[] calldata heirs, uint16[] calldata bps, uint64 inactivity, uint64 grace)
        internal
        view
        returns (bytes memory)
    {
        return abi.encodePacked(type(Covenant).creationCode, abi.encode(VERIFIER, kh, heirs, bps, inactivity, grace));
    }

    function _salt(bytes32 kh, bytes32 salt) internal pure returns (bytes32) {
        return keccak256(abi.encode(kh, salt));
    }
}
