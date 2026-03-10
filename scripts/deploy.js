const hre = require("hardhat");
require("dotenv").config();

function normalizePrivateKey(raw) {
  if (!raw) return null;
  const trimmed = raw.trim();
  const noPrefix = trimmed.startsWith("0x") ? trimmed.slice(2) : trimmed;
  if (!/^[0-9a-fA-F]{64}$/.test(noPrefix)) return null;
  return `0x${noPrefix}`;
}

async function main() {
  const pk = normalizePrivateKey(process.env.AUTHORITY_PRIVATE_KEY);
  let deployer;

  if (pk) {
    deployer = new hre.ethers.Wallet(pk, hre.ethers.provider);
  } else {
    const signers = await hre.ethers.getSigners();
    deployer = signers[0];
    if (!deployer) {
      throw new Error("No signer found. Set a valid AUTHORITY_PRIVATE_KEY in .env");
    }
  }

  const deployerAddress = await deployer.getAddress();
  const candidateNames = ["Alice", "Bob", "Charlie"];

  const Election = await hre.ethers.getContractFactory("CollegeElection", deployer);
  const election = await Election.deploy(deployerAddress, candidateNames);
  await election.waitForDeployment();

  const address = await election.getAddress();
  console.log("CollegeElection deployed to:", address);
  console.log("Permit signer:", deployerAddress);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
