// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {BaseGM} from "../src/BaseGM.sol";

contract BaseGMTest is Test {
    BaseGM gm;
    address alice = makeAddr("alice");
    address bob = makeAddr("bob");

    function setUp() public {
        gm = new BaseGM();
        vm.warp(1_800_000_000);
    }

    function testFirstCheckIn() public {
        vm.prank(alice);
        gm.sayGM();
        (uint256 total, uint256 streak, uint256 day) = gm.getUserStats(alice);
        assertEq(total, 1);
        assertEq(streak, 1);
        assertEq(day, block.timestamp / 1 days);
        assertTrue(gm.hasCheckedInToday(alice));
        assertEq(gm.totalUniqueUsers(), 1);
        assertEq(gm.totalGMs(), 1);
    }

    function testRejectsDuplicateSameUtcDay() public {
        vm.prank(alice);
        gm.sayGM();
        vm.expectRevert(BaseGM.AlreadyCheckedInToday.selector);
        vm.prank(alice);
        gm.sayGM();
    }

    function testConsecutiveDayIncrementsStreak() public {
        vm.prank(alice);
        gm.sayGM();
        vm.warp(block.timestamp + 1 days);
        vm.prank(alice);
        gm.sayGM();
        (, uint256 streak,) = gm.getUserStats(alice);
        assertEq(streak, 2);
    }

    function testMissedDayResetsStreakOnNextCheckIn() public {
        vm.prank(alice);
        gm.sayGM();
        vm.warp(block.timestamp + 2 days);
        (, uint256 staleStreak,) = gm.getUserStats(alice);
        assertEq(staleStreak, 0);
        vm.prank(alice);
        gm.sayGM();
        (, uint256 streak,) = gm.getUserStats(alice);
        assertEq(streak, 1);
    }

    function testUsersHaveIndependentStats() public {
        vm.prank(alice);
        gm.sayGM();
        vm.prank(bob);
        gm.sayGM();
        assertEq(gm.totalUniqueUsers(), 2);
        assertEq(gm.totalGMs(), 2);
    }

    function testEmitsEvent() public {
        uint256 day = block.timestamp / 1 days;
        vm.expectEmit(true, true, false, true);
        emit BaseGM.GMRecorded(alice, day, 1, 1, 1);
        vm.prank(alice);
        gm.sayGM();
    }

    function testCheckInFlagClearsAtNextUtcDay() public {
        vm.prank(alice);
        gm.sayGM();
        vm.warp(block.timestamp + 1 days);
        assertFalse(gm.hasCheckedInToday(alice));
    }
    function testCheckInImmediatelyAcrossUtcMidnight() public {
        uint256 dayStart = (block.timestamp / 1 days) * 1 days;
        vm.warp(dayStart + 1 days - 1);
        vm.prank(alice);
        gm.sayGM();
        assertTrue(gm.hasCheckedInToday(alice));

        vm.warp(dayStart + 1 days);
        assertFalse(gm.hasCheckedInToday(alice));
        vm.prank(alice);
        gm.sayGM();

        (, uint256 streak,) = gm.getUserStats(alice);
        assertEq(streak, 2);
        assertEq(gm.totalGMs(), 2);
    }

    function testGlobalStatsMatchSuccessfulCheckIns() public {
        vm.prank(alice);
        gm.sayGM();
        vm.prank(bob);
        gm.sayGM();

        (uint256 users, uint256 allGMs) = gm.getGlobalStats();
        assertEq(users, 2);
        assertEq(allGMs, 2);
    }

}
