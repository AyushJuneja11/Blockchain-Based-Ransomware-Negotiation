// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

// Import the official Chainlink Automation interface
import {AutomationCompatibleInterface} from "@chainlink/contracts/src/v0.8/automation/interfaces/AutomationCompatibleInterface.sol";

/**
 * @title RansomwareNegotiation
 * @notice Enforces dynamic price convergence using escrow, timed adjustments, and Chainlink Automation.
 * Implements a pull-payment pattern to prevent Denial of Service (DoS) via reverted transfers.
 */
contract RansomwareNegotiation is AutomationCompatibleInterface {
    // --- Roles ---
    address payable public immutable victim;
    address payable public immutable attacker;

    // --- Negotiation State Variables ---
    uint256 public vMin;          // Attacker's minimum acceptable value
    uint256 public deltaOverTwo;  // Victim's current negotiation value (delta / 2)
    
    // --- Timers & Parameters ---
    uint256 public lastAdjustmentTime;
    uint256 public globalStartTime;
    uint256 public iterationCount;

    uint256 public constant ADJUSTMENT_INTERVAL = 4 hours;
    uint256 public constant ROUND_TIMEOUT = 48 hours;

    // --- Protocol State Machine ---
    enum State { Created, Escrowed, Active, Converged, Settled }
    State public currentState;

    // --- Pull-Payment State ---
    mapping(address => uint256) public pendingWithdrawals;

    // --- Events ---
    event EscrowDeposited(uint256 amount);
    event ValuesAdjusted(uint256 newVMin, uint256 newDeltaOverTwo, uint256 iteration);
    event NegotiationConverged(uint256 finalPrice);
    event NegotiationReset(uint256 newVMin, uint256 newDeltaOverTwo, uint256 iteration);
    event RansomSettled(uint256 attackerPayout, uint256 victimRefund);
    event WithdrawalCompleted(address indexed payee, uint256 amount);

    // --- Modifiers ---
    modifier onlyVictim() {
        require(msg.sender == victim, "Caller is not the victim");
        _;
    }

    modifier inState(State _state) {
        require(currentState == _state, "Invalid state for operation");
        _;
    }

    constructor(
        address payable _attacker,
        uint256 _initialVMin,
        uint256 _initialDeltaOverTwo
    ) {
        require(_attacker != address(0), "Invalid attacker address");
        require(_attacker != msg.sender, "Attacker cannot be victim");
        require(_initialVMin > _initialDeltaOverTwo, "Initial divergence condition (V_min > delta/2) required");

        victim = payable(msg.sender);
        attacker = _attacker;
        vMin = _initialVMin;
        deltaOverTwo = _initialDeltaOverTwo;

        currentState = State.Created;
    }

    /**
     * @notice Victim deposits initial funds into escrow to activate the protocol.
     * @dev Victim must escrow at least the initial attacker threshold for solvency.
     */
    function depositEscrow() external payable onlyVictim inState(State.Created) {
        require(msg.value >= vMin, "Deposit must cover initial attacker threshold");

        currentState = State.Escrowed;
        globalStartTime = block.timestamp;
        lastAdjustmentTime = block.timestamp;

        emit EscrowDeposited(msg.value);
        _checkConvergence();
    }

    // ================================================================
    // CHAINLINK AUTOMATION INTEGRATION
    // ================================================================

    /**
     * @notice Evaluated off-chain by Chainlink Nodes to see if 4 hours have passed.
     */
    function checkUpkeep(bytes calldata /* checkData */) 
        external 
        view 
        override 
        returns (bool upkeepNeeded, bytes memory /* performData */) 
    {
        bool isActive = (currentState == State.Escrowed || currentState == State.Active);
        bool timePassed = (block.timestamp >= lastAdjustmentTime + ADJUSTMENT_INTERVAL);
        upkeepNeeded = (isActive && timePassed);
        return (upkeepNeeded, "");
    }

    /**
     * @notice Executed on-chain by Chainlink Nodes when checkUpkeep returns true.
     * Intentionally permissionless so either party can manually trigger if Chainlink goes offline.
     */
    function performUpkeep(bytes calldata /* performData */) external override {
        require(
            currentState == State.Escrowed || currentState == State.Active,
            "Negotiation not active"
        );
        require(
            block.timestamp >= lastAdjustmentTime + ADJUSTMENT_INTERVAL,
            "Interval not reached"
        );

        if (block.timestamp >= globalStartTime + ROUND_TIMEOUT) {
            _applyResetPenalty();
            return;
        }

        currentState = State.Active;

        // Multiplicative adjustment: V_min * 0.9, Delta/2 * 1.1
        // Note for paper: Integer division truncates decimals. Safe for POC.
        vMin = (vMin * 90) / 100;
        deltaOverTwo = (deltaOverTwo * 110) / 100;

        iterationCount++;
        lastAdjustmentTime = block.timestamp;

        emit ValuesAdjusted(vMin, deltaOverTwo, iterationCount);
        _checkConvergence();
    }

    // ================================================================
    // INTERNAL LOGIC & SECURE SETTLEMENT
    // ================================================================

    function _checkConvergence() internal {
        if (vMin <= deltaOverTwo) {
            currentState = State.Converged;
            emit NegotiationConverged(deltaOverTwo);
        }
    }

    function _applyResetPenalty() internal {
        // Automatically push back to Active so Chainlink continues the next round
        currentState = State.Active;

        vMin = (vMin * 80) / 100;
        deltaOverTwo = (deltaOverTwo * 120) / 100;

        iterationCount++; // Tracked for data extraction/table generation
        globalStartTime = block.timestamp;
        lastAdjustmentTime = block.timestamp;

        emit NegotiationReset(vMin, deltaOverTwo, iterationCount);
        _checkConvergence();
    }

    /**
     * @notice Transitions state and allocates balances for individual withdrawal.
     * Intentionally permissionless.
     */
    function settleRansom() external inState(State.Converged) {
        uint256 attackerPayout = deltaOverTwo;
        
        // Enforce solvency at settlement
        require(address(this).balance >= attackerPayout, "Insufficient escrow for final payout");

        currentState = State.Settled;
        
        uint256 totalEscrow = address(this).balance;
        uint256 victimRefund = totalEscrow - attackerPayout;

        // Allocate funds to individual accounts
        pendingWithdrawals[attacker] = attackerPayout;
        pendingWithdrawals[victim] = victimRefund;

        emit RansomSettled(attackerPayout, victimRefund);
    }

    /**
     * @notice Allows parties to independently pull their allocated funds.
     * Follows strict Checks-Effects-Interactions pattern to prevent Reentrancy.
     */
    function withdraw() external {
        uint256 amount = pendingWithdrawals[msg.sender];
        require(amount > 0, "No funds to withdraw");
        
        // Zero the balance BEFORE the transfer (Effects)
        pendingWithdrawals[msg.sender] = 0;
        
        // Execute external transfer (Interactions)
        (bool success, ) = msg.sender.call{value: amount}("");
        require(success, "Transfer failed");

        emit WithdrawalCompleted(msg.sender, amount);
    }
}