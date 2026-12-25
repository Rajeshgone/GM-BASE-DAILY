// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title BaseGM
/// @notice One GM check-in per wallet per UTC day. Callers pay their own gas.
/// @dev Build ranked leaderboards by indexing GMRecorded events off-chain.
contract BaseGM {
    struct UserStats {
        uint64 lastGMDay;
        uint64 currentStreak;
        uint64 totalGMs;
    }

    mapping(address => UserStats) private users;
    uint256 public totalUniqueUsers;
    uint256 public totalGMs;

    error AlreadyCheckedInToday();

    event GMRecorded(
        address indexed user,
        uint256 indexed utcDay,
        uint256 currentStreak,
        uint256 totalUserGMs,
        uint256 globalTotalGMs
    );

    function sayGM() external {
        uint64 today = uint64(block.timestamp / 1 days);
        UserStats storage stats = users[msg.sender];

        if (stats.lastGMDay == today) revert AlreadyCheckedInToday();

        if (stats.totalGMs == 0) {
            totalUniqueUsers += 1;
            stats.currentStreak = 1;
        } else if (stats.lastGMDay + 1 == today) {
            stats.currentStreak += 1;
        } else {
            stats.currentStreak = 1;
        }

        stats.lastGMDay = today;
        stats.totalGMs += 1;
        totalGMs += 1;

        emit GMRecorded(msg.sender, today, stats.currentStreak, stats.totalGMs, totalGMs);
    }

    /// @return userTotalGMs Lifetime successful check-ins.
    /// @return currentStreak Zero if the user missed the immediately preceding UTC day.
    /// @return lastGMDay UTC day number of the last successful check-in.
    function getUserStats(address user)
        external
        view
        returns (uint256 userTotalGMs, uint256 currentStreak, uint256 lastGMDay)
    {
        UserStats memory stats = users[user];
        userTotalGMs = stats.totalGMs;
        lastGMDay = stats.lastGMDay;
        if (stats.totalGMs == 0) return (0, 0, 0);

        uint256 today = block.timestamp / 1 days;
        if (stats.lastGMDay == today || uint256(stats.lastGMDay) + 1 == today) {
            currentStreak = stats.currentStreak;
        } else {
            currentStreak = 0;
        }
    }

    function hasCheckedInToday(address user) external view returns (bool) {
        return users[user].lastGMDay == block.timestamp / 1 days
            && users[user].totalGMs != 0;
    }

    function getGlobalStats()
        external
        view
        returns (uint256 uniqueUsers, uint256 allGMs)
    {
        return (totalUniqueUsers, totalGMs);
    }
}
