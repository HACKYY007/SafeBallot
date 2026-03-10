const config = window.SAFEBALLOT_CONFIG;
const ACCESS_KEY = new URLSearchParams(window.location.search).get("k") || "";

let voterToken = "";
let votingOpen = true;
let activeRegisterNumber = "";

const userStatusEl = document.getElementById("userStatus");
const candidateEl = document.getElementById("candidate");
const votingStateEl = document.getElementById("votingState");
const userStepLoginEl = document.getElementById("userStepLogin");
const userStepOtpEl = document.getElementById("userStepOtp");
const userStepVoteEl = document.getElementById("userStepVote");

function setUserStatus(msg) {
  userStatusEl.textContent = msg;
}

function setUserStep(step) {
  userStepLoginEl.classList.add("hidden");
  userStepOtpEl.classList.add("hidden");
  userStepVoteEl.classList.add("hidden");

  if (step === "login") userStepLoginEl.classList.remove("hidden");
  if (step === "otp") userStepOtpEl.classList.remove("hidden");
  if (step === "vote") userStepVoteEl.classList.remove("hidden");

  if (step === "otp") {
    userStatusEl.classList.add("hidden");
  } else {
    userStatusEl.classList.remove("hidden");
  }
}

async function api(path, method = "GET", body, authToken = "") {
  const res = await fetch(`${config.backendBaseUrl}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(ACCESS_KEY ? { "x-access-key": ACCESS_KEY } : {}),
      ...(authToken ? { Authorization: `Bearer ${authToken}` } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });

  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Request failed");
  return data;
}

async function loadCandidates() {
  const data = await api("/api/election/candidates");
  candidateEl.innerHTML = "";
  data.candidates.forEach((c, idx) => {
    const opt = document.createElement("option");
    opt.value = c.id;
    opt.textContent = `${idx + 1}. ${c.name}`;
    candidateEl.appendChild(opt);
  });
}

async function loadVotingStatus() {
  const data = await api("/api/election/status");
  votingOpen = !!data.votingOpen;
  votingStateEl.textContent = `Voting status: ${votingOpen ? "OPEN" : "CLOSED"}`;
}

document.getElementById("sendOtp").onclick = async () => {
  try {
    const registerNumber = document.getElementById("registerNumber").value.trim();
    if (!registerNumber) throw new Error("Enter register number");

    const channel = document.getElementById("channel").value;
    const data = await api("/api/auth/request-otp", "POST", { registerNumber, channel });
    activeRegisterNumber = registerNumber;
    setUserStep("otp");
    setUserStatus(`OTP sent via ${channel}${data.devOtp ? ` (dev OTP: ${data.devOtp})` : ""}`);
  } catch (e) {
    setUserStatus(e.message);
  }
};

document.getElementById("submitRegistrationRequest").onclick = async () => {
  try {
    const registerNumber = document.getElementById("registerNumber").value.trim();
    const name = document.getElementById("requestName").value.trim();
    const email = document.getElementById("requestEmail").value.trim();
    const mobile = document.getElementById("requestMobile").value.trim();

    if (!registerNumber) throw new Error("Enter register number first");
    if (!name) throw new Error("Enter your name");
    if (!email) throw new Error("Enter your email");

    const data = await api("/api/public/register-request", "POST", {
      registerNumber,
      name,
      email,
      mobile
    });
    setUserStatus(data.message);
  } catch (e) {
    setUserStatus(e.message);
  }
};

document.getElementById("backToLogin").onclick = () => {
  setUserStep("login");
  setUserStatus("Back to login step");
};

document.getElementById("verifyOtp").onclick = async () => {
  try {
    const otp = document.getElementById("otp").value.trim();
    if (!activeRegisterNumber) throw new Error("Send OTP from login step first");

    const data = await api("/api/auth/verify-otp", "POST", { registerNumber: activeRegisterNumber, otp });
    voterToken = data.token;
    setUserStep("vote");
    setUserStatus(`OTP verified for ${data.voter.name}. Continue to voting area.`);
  } catch (e) {
    setUserStatus(e.message);
  }
};

document.getElementById("castVote").onclick = async () => {
  try {
    if (!voterToken) throw new Error("Verify OTP first");
    if (!votingOpen) throw new Error("Voting is currently closed by admin");

    const candidateId = Number(candidateEl.value);
    setUserStatus("Submitting vote...");
    const data = await api("/api/voter/cast-vote", "POST", { candidateId }, voterToken);
    setUserStatus(`Vote submitted. Tx hash: ${data.txHash}`);
    await loadVotingStatus();
  } catch (e) {
    setUserStatus(e.message || "Vote failed");
  }
};

document.getElementById("userLogout").onclick = () => {
  voterToken = "";
  activeRegisterNumber = "";
  document.getElementById("otp").value = "";
  setUserStep("login");
  setUserStatus("Logged out");
};

(async function init() {
  try {
    setUserStep("login");
    await Promise.all([loadCandidates(), loadVotingStatus()]);
    setUserStatus("Enter register number to start");
  } catch (e) {
    setUserStatus(`Startup warning: ${e.message}`);
  }
})();
