const fs = require("fs");
const path = require("path");
const express = require("express");
const cors = require("cors");
const jwt = require("jsonwebtoken");
const nodemailer = require("nodemailer");
const twilio = require("twilio");
const { ethers } = require("ethers");
require("dotenv").config();

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, "..", "client"), { index: false }));

const OTP_EXPIRY_SECONDS = Number(process.env.OTP_EXPIRY_SECONDS || 300);
const JWT_SECRET = process.env.JWT_SECRET || "change-me";
const ELECTION_ID = process.env.ELECTION_ID || "SAFEBALLOT-2026";
const GANACHE_RPC_URL = process.env.GANACHE_RPC_URL || "http://127.0.0.1:7545";
const CONTRACT_ADDRESS = process.env.CONTRACT_ADDRESS;
const AUTHORITY_PRIVATE_KEY = process.env.AUTHORITY_PRIVATE_KEY;
const ADMIN_USERNAME = process.env.ADMIN_USERNAME || "admin";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "admin123";
const ACCESS_KEY = process.env.ACCESS_KEY || "";

function hasValidAccessKey(key) {
  if (!ACCESS_KEY) return true;
  return key === ACCESS_KEY;
}

function pageAccessGuard(req, res, next) {
  if (hasValidAccessKey(req.query.k)) return next();
  return res.status(403).send("Access denied. Use the private link with access key.");
}

function apiAccessGuard(req, res, next) {
  const key = req.headers["x-access-key"] || req.query.k;
  if (hasValidAccessKey(key)) return next();
  return res.status(403).json({ error: "Access denied" });
}

app.use("/api", apiAccessGuard);

app.get("/", pageAccessGuard, (_, res) => {
  res.sendFile(path.join(__dirname, "..", "client", "home.html"));
});

app.get("/user", pageAccessGuard, (_, res) => {
  res.sendFile(path.join(__dirname, "..", "client", "index.html"));
});

app.get("/admin", pageAccessGuard, (_, res) => {
  res.sendFile(path.join(__dirname, "..", "client", "admin.html"));
});

if (!CONTRACT_ADDRESS || !AUTHORITY_PRIVATE_KEY) {
  console.warn("Missing CONTRACT_ADDRESS or AUTHORITY_PRIVATE_KEY in .env");
}

const provider = new ethers.JsonRpcProvider(GANACHE_RPC_URL);
const authorityWallet = AUTHORITY_PRIVATE_KEY
  ? new ethers.Wallet(AUTHORITY_PRIVATE_KEY, provider)
  : null;

const electionAbi = [
  "function candidateCount() view returns (uint256)",
  "function activeCandidateCount() view returns (uint256)",
  "function candidates(uint256) view returns (uint256 id, string name, uint256 voteCount, bool exists)",
  "function hasRegisterVoted(bytes32 registerHash) view returns (bool)",
  "function getResults() view returns ((uint256 id, string name, uint256 voteCount, bool exists)[] memory)",
  "function buildPermitDigest(address voter, bytes32 registerHash, uint256 nonce, uint256 expiry) view returns (bytes32)",
  "function votingOpen() view returns (bool)",
  "function setVotingOpen(bool _open)",
  "function addCandidate(string name)",
  "function removeCandidate(uint256 candidateId)",
  "function vote(uint256 candidateId, bytes32 registerHash, uint256 nonce, uint256 expiry, bytes signature)"
];

const contract = CONTRACT_ADDRESS
  ? new ethers.Contract(CONTRACT_ADDRESS, electionAbi, provider)
  : null;

const contractWithSigner = CONTRACT_ADDRESS && authorityWallet
  ? new ethers.Contract(CONTRACT_ADDRESS, electionAbi, authorityWallet)
  : null;

const votersPath = path.join(__dirname, "data", "voters.json");
let voters = JSON.parse(fs.readFileSync(votersPath, "utf8"));
let voterMap = new Map(voters.map((v) => [v.registerNumber, v]));
const otpStore = new Map();
const pendingVotersPath = path.join(__dirname, "data", "pending-voters.json");
let pendingVoters = [];
if (fs.existsSync(pendingVotersPath)) {
  pendingVoters = JSON.parse(fs.readFileSync(pendingVotersPath, "utf8"));
} else {
  fs.writeFileSync(pendingVotersPath, "[]");
}

function refreshVoterMap() {
  voterMap = new Map(voters.map((v) => [v.registerNumber, v]));
}

function saveVoters() {
  fs.writeFileSync(votersPath, JSON.stringify(voters, null, 2));
  refreshVoterMap();
}

function savePendingVoters() {
  fs.writeFileSync(pendingVotersPath, JSON.stringify(pendingVoters, null, 2));
}

function findPendingByRegister(registerNumber) {
  return pendingVoters.find((v) => v.registerNumber === registerNumber);
}

function normalizeVoter(input) {
  const registerNumber = String(input.registerNumber || "").trim();
  const name = String(input.name || "").trim();
  const email = String(input.email || "").trim();
  const mobile = String(input.mobile || "").trim();
  return { registerNumber, name, email, mobile };
}

function parseVoterCsv(csvText) {
  const lines = String(csvText || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length === 0) return [];
  const hasHeader = /^register(number)?\s*,/i.test(lines[0]);
  const dataLines = hasHeader ? lines.slice(1) : lines;

  return dataLines.map((line, idx) => {
    const parts = line.split(",").map((x) => x.trim());
    if (parts.length < 2) {
      throw new Error(`Invalid CSV at line ${hasHeader ? idx + 2 : idx + 1}`);
    }
    return normalizeVoter({
      registerNumber: parts[0],
      name: parts[1],
      email: parts[2] || "",
      mobile: parts[3] || ""
    });
  });
}

const mailer = process.env.SMTP_HOST
  ? nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: false,
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS
      }
    })
  : null;

const smsClient = process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN
  ? twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN)
  : null;

function generateOtp() {
  return String(Math.floor(100000 + Math.random() * 900000));
}

function hashRegister(registerNumber) {
  return ethers.keccak256(ethers.solidityPacked(["string", "string"], [ELECTION_ID, registerNumber]));
}

function authRole(expectedRole) {
  return (req, res, next) => {
    const token = (req.headers.authorization || "").replace("Bearer ", "");
    if (!token) return res.status(401).json({ error: "Missing token" });

    try {
      const payload = jwt.verify(token, JWT_SECRET);
      if (payload.role !== expectedRole) {
        return res.status(403).json({ error: "Forbidden" });
      }
      req.user = payload;
      next();
    } catch {
      return res.status(401).json({ error: "Invalid token" });
    }
  };
}

app.get("/api/health", (_, res) => {
  res.json({ ok: true, timestamp: new Date().toISOString() });
});

app.get("/api/election/status", async (_, res) => {
  if (!contract) {
    return res.status(500).json({ error: "Server blockchain config missing" });
  }

  try {
    const votingOpen = await contract.votingOpen();
    return res.json({ votingOpen: Boolean(votingOpen) });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Failed to load voting status" });
  }
});

app.post("/api/public/register-request", (req, res) => {
  const voter = normalizeVoter(req.body || {});
  if (!voter.registerNumber || !voter.name || !voter.email) {
    return res.status(400).json({ error: "registerNumber, name and email are required" });
  }

  if (voterMap.has(voter.registerNumber)) {
    return res.status(409).json({ error: "Register number already exists as approved voter" });
  }

  if (findPendingByRegister(voter.registerNumber)) {
    return res.status(409).json({ error: "Registration request already pending" });
  }

  pendingVoters.push({
    ...voter,
    requestedAt: new Date().toISOString()
  });
  savePendingVoters();
  return res.json({ message: "Registration request submitted for admin approval" });
});

app.post("/api/auth/request-otp", async (req, res) => {
  const { registerNumber, channel = "email" } = req.body || {};
  const voter = voterMap.get(registerNumber);
  if (!voter) return res.status(404).json({ error: "Register number not found" });

  const otp = generateOtp();
  const expiresAt = Date.now() + OTP_EXPIRY_SECONDS * 1000;
  otpStore.set(registerNumber, { otp, expiresAt, attempts: 0 });

  try {
    if (channel === "email" && mailer && voter.email) {
      await mailer.sendMail({
        from: process.env.SMTP_FROM,
        to: voter.email,
        subject: "SafeBallot OTP",
        text: `Your OTP is ${otp}. It expires in ${OTP_EXPIRY_SECONDS} seconds.`
      });
    } else if (channel === "sms" && smsClient && voter.mobile) {
      await smsClient.messages.create({
        body: `SafeBallot OTP: ${otp}. Expires in ${OTP_EXPIRY_SECONDS} seconds.`,
        from: process.env.TWILIO_FROM,
        to: voter.mobile
      });
    } else {
      console.log(`[DEV OTP] ${registerNumber}: ${otp}`);
    }

    res.json({
      message: "OTP sent",
      channel,
      devOtp: process.env.NODE_ENV === "production" ? undefined : otp
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to send OTP" });
  }
});

app.post("/api/auth/verify-otp", (req, res) => {
  const { registerNumber, otp } = req.body || {};
  const voter = voterMap.get(registerNumber);
  if (!voter) return res.status(404).json({ error: "Register number not found" });

  const stored = otpStore.get(registerNumber);
  if (!stored) return res.status(400).json({ error: "OTP not requested" });
  if (Date.now() > stored.expiresAt) {
    otpStore.delete(registerNumber);
    return res.status(400).json({ error: "OTP expired" });
  }

  stored.attempts += 1;
  if (stored.attempts > 5) {
    otpStore.delete(registerNumber);
    return res.status(429).json({ error: "Too many attempts" });
  }

  if (stored.otp !== otp) {
    return res.status(400).json({ error: "Invalid OTP" });
  }

  otpStore.delete(registerNumber);
  const token = jwt.sign(
    { registerNumber, name: voter.name, role: "voter" },
    JWT_SECRET,
    { expiresIn: "20m" }
  );

  res.json({ message: "OTP verified", token, voter: { registerNumber, name: voter.name } });
});

app.post("/api/auth/issue-permit", authRole("voter"), async (req, res) => {
  if (!contract || !authorityWallet) {
    return res.status(500).json({ error: "Server blockchain config missing" });
  }

  const { walletAddress } = req.body || {};
  if (!walletAddress || !ethers.isAddress(walletAddress)) {
    return res.status(400).json({ error: "Invalid walletAddress" });
  }

  try {
    const votingOpen = await contract.votingOpen();
    if (!votingOpen) {
      return res.status(409).json({ error: "Voting is closed" });
    }

    const registerNumber = req.user.registerNumber;
    const registerHash = hashRegister(registerNumber);

    const alreadyVoted = await contract.hasRegisterVoted(registerHash);
    if (alreadyVoted) {
      return res.status(409).json({ error: "This register number has already voted" });
    }

    const nonce = BigInt(Math.floor(Math.random() * 1_000_000_000));
    const expiry = BigInt(Math.floor(Date.now() / 1000) + 15 * 60);

    const digest = await contract.buildPermitDigest(walletAddress, registerHash, nonce, expiry);
    const signature = await authorityWallet.signMessage(ethers.getBytes(digest));

    return res.json({ registerHash, nonce: nonce.toString(), expiry: expiry.toString(), signature });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Failed to issue permit" });
  }
});

app.post("/api/voter/cast-vote", authRole("voter"), async (req, res) => {
  if (!contract || !contractWithSigner || !authorityWallet) {
    return res.status(500).json({ error: "Server blockchain config missing" });
  }

  const { candidateId } = req.body || {};
  const id = Number(candidateId);
  if (!Number.isInteger(id) || id < 1) {
    return res.status(400).json({ error: "Invalid candidateId" });
  }

  try {
    const votingOpen = await contract.votingOpen();
    if (!votingOpen) {
      return res.status(409).json({ error: "Voting is closed" });
    }

    const registerNumber = req.user.registerNumber;
    const registerHash = hashRegister(registerNumber);
    const alreadyVoted = await contract.hasRegisterVoted(registerHash);
    if (alreadyVoted) {
      return res.status(409).json({ error: "This register number has already voted" });
    }

    const nonce = BigInt(Math.floor(Math.random() * 1_000_000_000));
    const expiry = BigInt(Math.floor(Date.now() / 1000) + 15 * 60);
    const digest = await contract.buildPermitDigest(authorityWallet.address, registerHash, nonce, expiry);
    const signature = await authorityWallet.signMessage(ethers.getBytes(digest));

    const tx = await contractWithSigner.vote(id, registerHash, nonce, expiry, signature);
    const receipt = await tx.wait();
    return res.json({ message: "Vote submitted", txHash: receipt.hash });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Failed to submit vote" });
  }
});

app.post("/api/admin/login", (req, res) => {
  const { username, password } = req.body || {};
  if (username !== ADMIN_USERNAME || password !== ADMIN_PASSWORD) {
    return res.status(401).json({ error: "Invalid admin credentials" });
  }

  const token = jwt.sign({ username, role: "admin" }, JWT_SECRET, { expiresIn: "8h" });
  return res.json({ token, username });
});

app.get("/api/admin/voter-requests", authRole("admin"), (_, res) => {
  return res.json({ pendingRequests: pendingVoters });
});

app.post("/api/admin/voter-requests/:registerNumber/approve", authRole("admin"), (req, res) => {
  const registerNumber = String(req.params.registerNumber || "").trim();
  const pending = findPendingByRegister(registerNumber);
  if (!pending) {
    return res.status(404).json({ error: "Pending request not found" });
  }

  if (voterMap.has(registerNumber)) {
    pendingVoters = pendingVoters.filter((v) => v.registerNumber !== registerNumber);
    savePendingVoters();
    return res.status(409).json({ error: "Voter already approved before" });
  }

  voters.push({
    registerNumber: pending.registerNumber,
    name: pending.name,
    email: pending.email,
    mobile: pending.mobile || ""
  });
  saveVoters();

  pendingVoters = pendingVoters.filter((v) => v.registerNumber !== registerNumber);
  savePendingVoters();

  return res.json({ message: "Voter approved and added", totalVoters: voters.length });
});

app.post("/api/admin/voter-requests/:registerNumber/reject", authRole("admin"), (req, res) => {
  const registerNumber = String(req.params.registerNumber || "").trim();
  const pending = findPendingByRegister(registerNumber);
  if (!pending) {
    return res.status(404).json({ error: "Pending request not found" });
  }

  pendingVoters = pendingVoters.filter((v) => v.registerNumber !== registerNumber);
  savePendingVoters();
  return res.json({ message: "Voter request rejected" });
});

app.get("/api/admin/voters/summary", authRole("admin"), (_, res) => {
  return res.json({ totalVoters: voters.length });
});

app.get("/api/admin/voters", authRole("admin"), (_, res) => {
  const rows = [...voters].sort((a, b) => a.registerNumber.localeCompare(b.registerNumber));
  return res.json({ voters: rows });
});

app.post("/api/admin/voters", authRole("admin"), (req, res) => {
  const voter = normalizeVoter(req.body || {});
  if (!voter.registerNumber || !voter.name) {
    return res.status(400).json({ error: "registerNumber and name are required" });
  }
  if (voterMap.has(voter.registerNumber)) {
    return res.status(409).json({ error: "Register number already exists" });
  }

  voters.push(voter);
  saveVoters();
  return res.json({ message: "Voter added", totalVoters: voters.length });
});

app.delete("/api/admin/voters/:registerNumber", authRole("admin"), async (req, res) => {
  const registerNumber = String(req.params.registerNumber || "").trim();
  const existing = voterMap.get(registerNumber);
  if (!existing) {
    return res.status(404).json({ error: "Voter not found" });
  }

  if (contract) {
    try {
      const registerHash = hashRegister(registerNumber);
      const alreadyVoted = await contract.hasRegisterVoted(registerHash);
      if (alreadyVoted) {
        return res.status(409).json({ error: "Cannot remove voter who has already voted" });
      }
    } catch (err) {
      console.error(err);
      return res.status(500).json({ error: "Failed to validate voter vote status" });
    }
  }

  voters = voters.filter((v) => v.registerNumber !== registerNumber);
  saveVoters();
  return res.json({ message: "Voter removed", totalVoters: voters.length });
});

app.post("/api/admin/voters/import-csv", authRole("admin"), (req, res) => {
  const { csv } = req.body || {};
  if (!csv || !String(csv).trim()) {
    return res.status(400).json({ error: "CSV content is required" });
  }

  let rows;
  try {
    rows = parseVoterCsv(csv);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }

  if (rows.length === 0) {
    return res.status(400).json({ error: "No voter rows found in CSV" });
  }

  const existing = new Set(voters.map((v) => v.registerNumber));
  const seenInBatch = new Set();
  const added = [];
  const skipped = [];

  for (const row of rows) {
    if (!row.registerNumber || !row.name) {
      skipped.push({ registerNumber: row.registerNumber || "", reason: "missing required fields" });
      continue;
    }

    if (existing.has(row.registerNumber) || seenInBatch.has(row.registerNumber)) {
      skipped.push({ registerNumber: row.registerNumber, reason: "duplicate register number" });
      continue;
    }

    voters.push(row);
    existing.add(row.registerNumber);
    seenInBatch.add(row.registerNumber);
    added.push(row.registerNumber);
  }

  saveVoters();
  return res.json({
    message: "Voter import completed",
    addedCount: added.length,
    skippedCount: skipped.length,
    totalVoters: voters.length,
    skipped
  });
});

app.get("/api/admin/dashboard", authRole("admin"), async (_, res) => {
  if (!contract) {
    return res.status(500).json({ error: "Server blockchain config missing" });
  }

  try {
    const votingOpen = Boolean(await contract.votingOpen());
    const totalCandidateIds = Number(await contract.candidateCount());
    const activeCandidateCount = Number(await contract.activeCandidateCount());
    const results = [];
    for (let i = 1; i <= totalCandidateIds; i++) {
      const c = await contract.candidates(i);
      if (!c.exists) continue;
      results.push({
        id: Number(c.id),
        name: c.name,
        voteCount: Number(c.voteCount)
      });
    }

    const totalVotes = results.reduce((sum, r) => sum + r.voteCount, 0);
    const totalVoters = voters.length;

    return res.json({
      votingOpen,
      activeCandidateCount,
      totalVotes,
      totalVoters,
      pendingRequests: pendingVoters.length,
      turnoutPercent: totalVoters ? ((totalVotes / totalVoters) * 100).toFixed(2) : "0.00",
      results
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Failed to load admin dashboard" });
  }
});

app.post("/api/admin/voting-status", authRole("admin"), async (req, res) => {
  if (!contractWithSigner) {
    return res.status(500).json({ error: "Server blockchain signer config missing" });
  }

  const { open } = req.body || {};
  if (typeof open !== "boolean") {
    return res.status(400).json({ error: "open must be boolean" });
  }

  try {
    const tx = await contractWithSigner.setVotingOpen(open);
    const receipt = await tx.wait();
    return res.json({ message: `Voting ${open ? "opened" : "closed"}`, txHash: receipt.hash });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Failed to update voting status" });
  }
});

app.post("/api/admin/candidates", authRole("admin"), async (req, res) => {
  if (!contractWithSigner) {
    return res.status(500).json({ error: "Server blockchain signer config missing" });
  }

  const { name } = req.body || {};
  const candidateName = String(name || "").trim();
  if (!candidateName) {
    return res.status(400).json({ error: "Candidate name is required" });
  }

  try {
    const tx = await contractWithSigner.addCandidate(candidateName);
    const receipt = await tx.wait();
    return res.json({ message: `Candidate ${candidateName} added`, txHash: receipt.hash });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Failed to add candidate" });
  }
});

app.delete("/api/admin/candidates/:id", authRole("admin"), async (req, res) => {
  if (!contractWithSigner) {
    return res.status(500).json({ error: "Server blockchain signer config missing" });
  }

  const candidateId = Number(req.params.id);
  if (!Number.isInteger(candidateId) || candidateId < 1) {
    return res.status(400).json({ error: "Invalid candidate id" });
  }

  try {
    const tx = await contractWithSigner.removeCandidate(candidateId);
    const receipt = await tx.wait();
    return res.json({ message: `Candidate ${candidateId} removed`, txHash: receipt.hash });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Failed to remove candidate" });
  }
});

app.get("/api/election/candidates", async (_, res) => {
  if (!contract) {
    return res.status(500).json({ error: "Server blockchain config missing" });
  }

  try {
    const count = Number(await contract.candidateCount());
    const candidates = [];
    for (let i = 1; i <= count; i++) {
      const c = await contract.candidates(i);
      if (!c.exists) continue;
      candidates.push({
        id: Number(c.id),
        name: c.name,
        voteCount: Number(c.voteCount)
      });
    }
    return res.json({ candidates });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Failed to load candidates" });
  }
});

app.get("/api/election/results", async (_, res) => {
  if (!contract) {
    return res.status(500).json({ error: "Server blockchain config missing" });
  }

  try {
    const rows = await contract.getResults();
    const results = rows.map((r) => ({
      id: Number(r.id),
      name: r.name,
      voteCount: Number(r.voteCount)
    }));
    return res.json({ results });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Failed to load results" });
  }
});

const port = process.env.PORT || 3000;
const host = process.env.HOST || "0.0.0.0";
app.listen(port, host, () => {
  console.log(`SafeBallot server running on http://localhost:${port}`);
  console.log(`LAN access: http://<your-pc-ip>:${port}`);
});
