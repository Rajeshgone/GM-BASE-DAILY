// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "../src/BaseGM.sol";

/// @notice Foundry deployment script for Base Mainnet only.
/// @dev Uses Foundry's configured signer/keystore; no private key is stored in this repository.
interface Vm {
    enum CallerMode {
        None,
        Broadcast,
        RecurrentBroadcast,
        Prank,
        RecurrentPrank
    }

    function envAddress(string calldata name) external view returns (address);
    function startBroadcast() external;
    function readCallers()
        external
        view
        returns (CallerMode callerMode, address msgSender, address txOrigin);
    function stopBroadcast() external;
}

contract DeployBaseGM {
    Vm private constant vm =
        Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    function run() external returns (BaseGM deployed) {
        require(block.chainid == 8453, "DeployBaseGM: Base Mainnet only");

        address expectedDeployer = vm.envAddress("EXPECTED_DEPLOYER");
        require(expectedDeployer != address(0), "DeployBaseGM: missing EXPECTED_DEPLOYER");

        vm.startBroadcast();

        (Vm.CallerMode callerMode, address broadcastSender, address broadcastOrigin) =
            vm.readCallers();
        require(
            callerMode == Vm.CallerMode.RecurrentBroadcast,
            "DeployBaseGM: broadcast not active"
        );
        require(
            broadcastSender == expectedDeployer && broadcastOrigin == expectedDeployer,
            "DeployBaseGM: unexpected broadcast signer"
        );

        deployed = new BaseGM();

        vm.stopBroadcast();
        require(address(deployed) != address(0), "DeployBaseGM: deployment failed");
    }
}
