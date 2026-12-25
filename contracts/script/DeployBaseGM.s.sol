// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "../src/BaseGM.sol";

/// @notice Foundry deployment script for Base Mainnet only.
/// @dev Uses Foundry's configured signer/keystore; no private key is stored in this repository.
interface Vm {
    function envAddress(string calldata name) external view returns (address);
    function startBroadcast() external;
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
        require(msg.sender == expectedDeployer, "DeployBaseGM: unexpected deployer");

        deployed = new BaseGM();

        vm.stopBroadcast();
        require(address(deployed) != address(0), "DeployBaseGM: deployment failed");
    }
}
