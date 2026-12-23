# Blockchain-based ransomware negotiation: a laboratory study

This repo has the Solidity prototype and Hardhat 3 tests for our paper, "Blockchain-Based Ransomware Negotiation: An Experimental Study of Smart-Contract Reliability and Security" (under review).

The code is for studying smart-contract reliability. Don't deploy it or use it with real funds, and don't read it as advice to pay a ransom.

## What the paper argues

A contract that runs the same way every time isn't necessarily safe. The paper asks four separate questions. Is the intended behavior unambiguous (specification)? Does the recorded behavior match it (execution)? Is the evidence complete and traceable (observation)? Was the data or service actually recovered (external outcome)? Our measurements don't establish contract security, reset correctness, privacy or recovery.

## Files

| File | Contents |
| --- | --- |
| `contracts/RansomwareNegotiation.sol` | Escrow funded by the victim, with timed value adjustments, a Chainlink Automation interface and pull-payment withdrawals |
| `test/ConvergenceTest.js` | Iteration counts and gas for five synthetic configurations (r0 = 2, 4, 6, 8, 10) |
| `test/GasTest.js` | Gas for each phase, checking the contract state after most steps |

## How the contract works

Whoever deploys the contract is the victim, and the attacker's address is fixed at deployment. The states are `Created`, `Escrowed`, `Active`, `Converged` and `Settled`.

Every 4 hours, `performUpkeep` can be called to multiply `vMin` by 0.9 and `deltaOverTwo` by 1.1. If 48 hours have passed since the round began, it multiplies them by 0.8 and 1.2 instead and starts a new round. Anyone can call this function. The values converge when `vMin <= deltaOverTwo`.

## Known limitations

- The escrow only has to cover the initial `vMin`, but the final payout can be larger. With `vMin` = 10, `deltaOverTwo` = 9.9 and a 10 ETH deposit, the payout becomes 10.89 ETH. `settleRansom` then reverts and the deposit can't be withdrawn.
- The tests run on Hardhat's in-memory network, without Chainlink nodes or a public testnet.
- The tests don't check the values produced by a reset.
- We haven't done security tests or an audit.

## Running the tests

You need Node.js 22.13 or later.

```bash
npm install
npx hardhat test
```

To run one file:

```bash
npx hardhat test test/ConvergenceTest.js
npx hardhat test test/GasTest.js
```

## Results

We used Solidity 0.8.20 with the optimizer off. r0 is the initial `vMin` divided by `deltaOverTwo`.

| Configuration | r0 | Iterations (resets) | Lifecycle gas |
| --- | --- | --- | --- |
| C1 | 2 | 4 (0) | 1,808,858 |
| C2 | 4 | 7 (0) | 1,960,715 |
| C3 | 6 | 9 (0) | 2,061,945 |
| C4 | 8 | 11 (0) | 2,163,175 |
| C5 | 10 | 12 (1) | 2,216,737 |

Deployment costs 1,353,246 gas. Lifecycle gas covers deployment, deposit, all upkeep calls, settlement and both withdrawals. Other compiler settings give different figures.

The predicted iteration count, k*, assumes no reset. C5 matches it (12) even though its last step is a reset.

The test output is labelled "Table II". In the paper, lifecycle gas is in Table 3.

## License

We haven't granted an open-source license yet. All rights are reserved.
