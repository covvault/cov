// SPDX-License-Identifier: MIT
pragma solidity 0.8.37;

/// @notice ERC-20 helpers that tolerate tokens returning no bool (USDT style) and never revert themselves.
library SafeTransfer {
    /// @return ok True if `token` has code, the call succeeded and it returned nothing or true.
    function safeTransfer(address token, address to, uint256 amount) internal returns (bool ok) {
        if (token.code.length == 0) return false;
        bytes memory ret;
        (ok, ret) = token.call(abi.encodeWithSelector(0xa9059cbb, to, amount));
        if (!ok) return false;
        if (ret.length == 0) return true;
        if (ret.length < 32) return false;
        return abi.decode(ret, (uint256)) == 1;
    }

    /// @return bal balanceOf(address(this)), or 0 if the call fails or returns garbage.
    function balanceOfSelf(address token) internal view returns (uint256 bal) {
        if (token.code.length == 0) return 0;
        (bool ok, bytes memory ret) = token.staticcall(abi.encodeWithSelector(0x70a08231, address(this)));
        if (!ok || ret.length < 32) return 0;
        bal = abi.decode(ret, (uint256));
    }
}
