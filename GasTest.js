import { expect } from "chai";
import hre from "hardhat";

describe("RansomwareNegotiation Gas Profiling", function () {
    let contract;
    let victim, attacker;

    it("Should execute all protocol phases, verify states, and extract gas metrics", async function () {
        const { ethers, networkHelpers } = await hre.network.connect();

        const vMin = ethers.parseEther("10");
        const deltaOverTwo = ethers.parseEther("5");

        const signers = await ethers.getSigners();
        victim = signers[0];
        attacker = signers[1];

        console.log("\n========================================================");
        console.log("   TABLE II: GAS CONSUMPTION & STATE VERIFICATION DATA");
        console.log("========================================================\n");

        const Factory = await ethers.getContractFactory("RansomwareNegotiation");
        contract = await Factory.connect(victim).deploy(attacker.address, vMin, deltaOverTwo);
        await contract.waitForDeployment();
        const receiptDeploy = await contract.deploymentTransaction().wait();

        console.log(`[1] Contract Deployment:       ${receiptDeploy.gasUsed} gas`);
        expect(await contract.currentState()).to.equal(0);

        const txDeposit = await contract.connect(victim).depositEscrow({ value: vMin });
        const receiptDeposit = await txDeposit.wait();

        console.log(`[2] depositEscrow():           ${receiptDeposit.gasUsed} gas`);
        expect(await contract.currentState()).to.equal(1);

        await networkHelpers.time.increase(4 * 3600 + 1);

        const txAdjust = await contract.performUpkeep("0x");
        const receiptAdjust = await txAdjust.wait();

        console.log(`[3] performUpkeep() (Normal):  ${receiptAdjust.gasUsed} gas`);
        expect(await contract.currentState()).to.equal(2);

        await networkHelpers.time.increase(48 * 3600 + 1);

        const txReset = await contract.performUpkeep("0x");
        const receiptReset = await txReset.wait();

        console.log(`[4] performUpkeep() (Reset):   ${receiptReset.gasUsed} gas`);
        expect(await contract.currentState()).to.equal(2);

        await networkHelpers.time.increase(4 * 3600 + 1);

        const txFinal = await contract.performUpkeep("0x");
        const receiptFinal = await txFinal.wait();

        console.log(`[5] performUpkeep() (Final):   ${receiptFinal.gasUsed} gas`);
        expect(await contract.currentState()).to.equal(3);

        const txSettle = await contract.settleRansom();
        const receiptSettle = await txSettle.wait();

        console.log(`\n[6] settleRansom():            ${receiptSettle.gasUsed} gas`);
        expect(await contract.currentState()).to.equal(4);

        const txWithdrawAttacker = await contract.connect(attacker).withdraw();
        const receiptWithdrawAttacker = await txWithdrawAttacker.wait();
        console.log(`[7] withdraw() (Attacker):     ${receiptWithdrawAttacker.gasUsed} gas`);

        const txWithdrawVictim = await contract.connect(victim).withdraw();
        const receiptWithdrawVictim = await txWithdrawVictim.wait();
        console.log(`[8] withdraw() (Victim):       ${receiptWithdrawVictim.gasUsed} gas`);

        console.log("\n========================================================\n");
    });
});
