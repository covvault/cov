// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @notice A wallet that refuses ETH.
contract RejectEth {
    receive() external payable {
        revert("no eth");
    }

    function exec(address target, bytes calldata data) external returns (bool ok, bytes memory ret) {
        (ok, ret) = target.call(data);
    }
}

/// @notice A recipient that tries to re-enter the covenant when it receives ETH.
contract Reenter {
    address public target;
    bytes public data;
    bool public lastOk = true;

    function arm(address t, bytes calldata d) external {
        target = t;
        data = d;
    }

    function exec(address t, bytes calldata d) external returns (bool ok, bytes memory ret) {
        (ok, ret) = t.call(d);
    }

    receive() external payable {
        if (target != address(0)) {
            address t = target;
            target = address(0);
            (lastOk,) = t.call(data);
        }
    }
}
