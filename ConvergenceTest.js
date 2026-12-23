import { expect } from "chai";
import hre from "hardhat";

describe("RansomwareNegotiation Convergence Analysis", function () {
    // We only hardcode the ETH values; r0 is derived dynamically to guarantee mathematical integrity.
    const testScenarios = [
        { vMin: "10", deltaOverTwo: "5" },
        { vMin: "20", deltaOverTwo: "5" },
        { vMin: "30", deltaOverTwo: "5" },
        { vMin: "40", deltaOverTwo: "5" },
        { vMin: "50", deltaOverTwo: "5" }
    ];

    // Mathematically calculates expected iterations assuming continuous 10%/11% compounding
    function calculateTheoreticalK(vMin, deltaOverTwo) {
        const ratio = parseFloat(vMin) / parseFloat(deltaOverTwo);
        const k = Math.log(ratio) / Math.log(1.1 / 0.9);
        return Math.ceil(k);
    }

    it("Should execute convergence tests and print Table II data", async function () {
        // Flag to allow all rows to attempt execution, but still fail the Mocha test if any broke.
        let anyFailed = false;

        console.log("\n===============================================================================================================================================");
        console.log("                                                  TABLE II: EXPERIMENTAL CONVERGENCE RESULTS");
        console.log("===============================================================================================================================================");
        console.log("r0   | k* Normal Theory | Normal   | Resets  | Total  | Time(h) | Conv. Gas       | Lifecycle Gas   | Notes");
        console.log("-----------------------------------------------------------------------------------------------------------------------------------------------");

        for (const { vMin, deltaOverTwo } of testScenarios) {
            const r0 = (parseFloat(vMin) / parseFloat(deltaOverTwo)).toString();

            try {
                // hre.network.connect() gives a fresh, isolated in-memory network instance
                // per call in Hardhat 3 -- no separate hardhat_reset needed, and
                // hre.network.provider does not exist before this call anyway.
                const { ethers, networkHelpers } = await hre.network.connect();
                const [victim, attacker] = await ethers.getSigners();

                const vMinWei = ethers.parseEther(vMin);
                const deltaWei = ethers.parseEther(deltaOverTwo);

                let convergenceGas = 0n; // Gas specifically for the performUpkeep loop
                let lifecycleGas = 0n;   // Gas for deploy -> deposit -> upkeep -> settle -> withdraw

                const Factory = await ethers.getContractFactory("RansomwareNegotiation");
                const contract = await Factory.connect(victim).deploy(attacker.address, vMinWei, deltaWei);
                await contract.waitForDeployment();

                const deployReceipt = await contract.deploymentTransaction().wait();
                lifecycleGas += deployReceipt.gasUsed;

                const depositTx = await contract.connect(victim).depositEscrow({ value: vMinWei });
                const depositReceipt = await depositTx.wait();
                lifecycleGas += depositReceipt.gasUsed;

                let iterations = 0;
                let normalIterations = 0;
                let resetIterations = 0;
                let currentState = await contract.currentState();

                // Loop until the contract reaches the Settlement Ready state (3)
                while (currentState < 3n) {
                    // Advance time by Ts (4 hours) + 1 second to ensure EVM registers the interval
                    await networkHelpers.time.increase(4 * 3600 + 1);

                    const tx = await contract.performUpkeep("0x");
                    const receipt = await tx.wait();

                    convergenceGas += receipt.gasUsed;
                    lifecycleGas += receipt.gasUsed;
                    iterations++;

                    // Safely check for the reset event (Ethers v6 parseLog throws on unknown logs)
                    const resetEvent = receipt.logs.find(log => {
                        try {
                            return contract.interface.parseLog(log)?.name === "NegotiationReset";
                        } catch {
                            return false;
                        }
                    });

                    if (resetEvent) {
                        resetIterations++;
                    } else {
                        normalIterations++;
                    }

                    currentState = await contract.currentState();
                    if (iterations > 100) throw new Error("Failsafe: Did not converge within 100 iterations");
                }

                // Explicit validation: state must be 3, and attacker demand must have dropped at or below victim offer
                expect(currentState).to.equal(3n);
                const finalVMin = await contract.vMin();
                const finalDelta = await contract.deltaOverTwo();
                expect(finalVMin).to.be.lte(finalDelta);

                const settleTx = await contract.connect(victim).settleRansom();
                const settleReceipt = await settleTx.wait();
                lifecycleGas += settleReceipt.gasUsed;

                const withdrawTx1 = await contract.connect(victim).withdraw();
                lifecycleGas += (await withdrawTx1.wait()).gasUsed;

                const withdrawTx2 = await contract.connect(attacker).withdraw();
                lifecycleGas += (await withdrawTx2.wait()).gasUsed;

                // Format ETH values down to 2 decimals for the output notes
                const vMinStr = parseFloat(ethers.formatEther(finalVMin)).toFixed(2);
                const deltaStr = parseFloat(ethers.formatEther(finalDelta)).toFixed(2);

                const convergedStatus = resetIterations > 0
                    ? `Converged w/ Reset (${vMinStr} <= ${deltaStr})`
                    : `Clean (${vMinStr} <= ${deltaStr})`;

                const kTheory = calculateTheoreticalK(vMin, deltaOverTwo).toString();
                const timeElapsedHours = (iterations * 4).toString();

                const rowStr = `${r0.padEnd(4)} | ` +
                               `${kTheory.padEnd(16)} | ` +
                               `${normalIterations.toString().padEnd(8)} | ` +
                               `${resetIterations.toString().padEnd(7)} | ` +
                               `${iterations.toString().padEnd(6)} | ` +
                               `${timeElapsedHours.padEnd(7)} | ` +
                               `${convergenceGas.toString().padEnd(15)} | ` +
                               `${lifecycleGas.toString().padEnd(15)} | ` +
                               `${convergedStatus}`;

                console.log(rowStr);

            } catch (error) {
                anyFailed = true;
                console.log(`${r0.padEnd(4)} | ERROR            | N/A      | N/A     | N/A    | N/A     | N/A             | N/A             | Failed: ${error.message.split('\n')[0]}`);
            }
        }
        console.log("===============================================================================================================================================\n");

        // Assert that the script ran perfectly across all ratios
        expect(anyFailed).to.be.false;
    });
});