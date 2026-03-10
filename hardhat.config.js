require("@nomicfoundation/hardhat-toolbox");
require("dotenv").config();

function normalizedPrivateKey(raw) {
  if (!raw) return null;
  const trimmed = raw.trim();
  const noPrefix = trimmed.startsWith("0x") ? trimmed.slice(2) : trimmed;
  const is64Hex = /^[0-9a-fA-F]{64}$/.test(noPrefix);
  if (!is64Hex) return null;
  return `0x${noPrefix}`;
}

const account = normalizedPrivateKey(process.env.AUTHORITY_PRIVATE_KEY);

module.exports = {
  solidity: "0.8.24",
  networks: {
    ganache: {
      url: process.env.GANACHE_RPC_URL || "http://127.0.0.1:7545",
      accounts: account ? [account] : []
    }
  }
};
