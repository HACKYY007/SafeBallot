const config = window.SAFEBALLOT_CONFIG;
const ACCESS_KEY = new URLSearchParams(window.location.search).get("k") || "";

let adminToken = "";

const adminStatusEl = document.getElementById("adminStatus");
const adminStatsEl = document.getElementById("adminStats");
const adminLoginBoxEl = document.getElementById("adminLoginBox");
const adminDashboardEl = document.getElementById("adminDashboard");
const removeCandidateIdEl = document.getElementById("removeCandidateId");
const pendingRequestsEl = document.getElementById("pendingRequests");
const registeredVotersEl = document.getElementById("registeredVoters");
const adminViewButtons = document.querySelectorAll("[data-admin-view-btn]");
const adminViews = {
  overview: document.getElementById("adminViewOverview"),
  candidates: document.getElementById("adminViewCandidates"),
  requests: document.getElementById("adminViewRequests"),
  voters: document.getElementById("adminViewVoters"),
  voting: document.getElementById("adminViewVoting")
};

function setAdminStatus(msg) {
  adminStatusEl.textContent = msg;
}

function setAdminLoggedIn(loggedIn) {
  if (loggedIn) {
    adminLoginBoxEl.classList.add("hidden");
    adminDashboardEl.classList.remove("hidden");
  } else {
    adminDashboardEl.classList.add("hidden");
    adminLoginBoxEl.classList.remove("hidden");
    adminStatsEl.innerHTML = "";
  }
}

function setAdminView(viewName) {
  Object.entries(adminViews).forEach(([name, el]) => {
    if (!el) return;
    if (name === viewName) {
      el.classList.remove("hidden");
    } else {
      el.classList.add("hidden");
    }
  });

  adminViewButtons.forEach((btn) => {
    if (btn.getAttribute("data-admin-view-btn") === viewName) {
      btn.classList.add("active");
    } else {
      btn.classList.remove("active");
    }
  });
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
  removeCandidateIdEl.innerHTML = "";
  data.candidates.forEach((c, idx) => {
    const removeOpt = document.createElement("option");
    removeOpt.value = c.id;
    removeOpt.textContent = `${idx + 1}. ${c.name}`;
    removeCandidateIdEl.appendChild(removeOpt);
  });
}

async function loadAdminDashboard() {
  const data = await api("/api/admin/dashboard", "GET", undefined, adminToken);
  let leaderText = "Leader: <strong>Not shown while voting is closed</strong>";
  if (data.votingOpen) {
    if (!data.results.length || data.totalVotes === 0) {
      leaderText = "Leader: <strong>No votes cast yet</strong>";
    } else {
      const maxVotes = Math.max(...data.results.map((r) => r.voteCount));
      const leaders = data.results.filter((r) => r.voteCount === maxVotes);
      if (leaders.length === 1) {
        leaderText = `Leader: <strong>${leaders[0].name}</strong> (${leaders[0].voteCount} votes)`;
      } else {
        leaderText = `Leader: <strong>Tie</strong> (${leaders.map((l) => l.name).join(", ")} - ${maxVotes} votes each)`;
      }
    }
  }

  adminStatsEl.innerHTML = [
    `Voting: <strong>${data.votingOpen ? "OPEN" : "CLOSED"}</strong>`,
    `Active candidates: <strong>${data.activeCandidateCount}</strong>`,
    `Total votes: <strong>${data.totalVotes}</strong>`,
    `Registered voters: <strong>${data.totalVoters}</strong>`,
    `Pending requests: <strong>${data.pendingRequests}</strong>`,
    `Turnout: <strong>${data.turnoutPercent}%</strong>`,
    leaderText
  ].join("<br>");
}

async function loadPendingRequests() {
  const data = await api("/api/admin/voter-requests", "GET", undefined, adminToken);
  pendingRequestsEl.innerHTML = "";

  if (!data.pendingRequests.length) {
    pendingRequestsEl.textContent = "No pending requests.";
    return;
  }

  data.pendingRequests.forEach((r) => {
    const wrap = document.createElement("div");
    wrap.className = "request-item";
    wrap.innerHTML = `
      <div><strong>${r.registerNumber}</strong> - ${r.name}</div>
      <div>${r.email}${r.mobile ? ` | ${r.mobile}` : ""}</div>
      <div class="request-actions">
        <button data-action="approve" data-register="${r.registerNumber}">Approve</button>
        <button class="secondary" data-action="reject" data-register="${r.registerNumber}">Reject</button>
      </div>
    `;
    pendingRequestsEl.appendChild(wrap);
  });
}

async function loadRegisteredVoters() {
  const data = await api("/api/admin/voters", "GET", undefined, adminToken);
  registeredVotersEl.innerHTML = "";

  if (!data.voters.length) {
    registeredVotersEl.textContent = "No registered voters.";
    return;
  }

  data.voters.forEach((v) => {
    const wrap = document.createElement("div");
    wrap.className = "request-item";
    wrap.innerHTML = `
      <div><strong>${v.registerNumber}</strong> - ${v.name}</div>
      <div>${v.email}${v.mobile ? ` | ${v.mobile}` : ""}</div>
      <div class="request-actions">
        <button class="secondary" data-action="remove-approved" data-register="${v.registerNumber}">Remove Voter</button>
      </div>
    `;
    registeredVotersEl.appendChild(wrap);
  });
}

document.getElementById("adminLogin").onclick = async () => {
  try {
    const username = document.getElementById("adminUsername").value.trim();
    const password = document.getElementById("adminPassword").value;
    const data = await api("/api/admin/login", "POST", { username, password });
    adminToken = data.token;
    setAdminLoggedIn(true);
    setAdminView("overview");
    setAdminStatus(`Logged in as ${data.username}`);
    await Promise.all([loadAdminDashboard(), loadCandidates(), loadPendingRequests(), loadRegisteredVoters()]);
  } catch (e) {
    setAdminStatus(e.message);
  }
};

document.getElementById("adminLogout").onclick = () => {
  adminToken = "";
  setAdminLoggedIn(false);
  setAdminStatus("Logged out");
};

document.getElementById("addCandidate").onclick = async () => {
  try {
    if (!adminToken) throw new Error("Login as admin first");
    const name = document.getElementById("newCandidateName").value.trim();
    if (!name) throw new Error("Enter candidate name");

    const data = await api("/api/admin/candidates", "POST", { name }, adminToken);
    document.getElementById("newCandidateName").value = "";
    await Promise.all([loadCandidates(), loadAdminDashboard()]);
    setAdminStatus(`${data.message}. Tx: ${data.txHash}`);
  } catch (e) {
    setAdminStatus(e.message);
  }
};

document.getElementById("removeCandidate").onclick = async () => {
  try {
    if (!adminToken) throw new Error("Login as admin first");
    const candidateId = Number(removeCandidateIdEl.value);
    if (!candidateId) throw new Error("Select candidate to remove");

    const data = await api(`/api/admin/candidates/${candidateId}`, "DELETE", undefined, adminToken);
    await Promise.all([loadCandidates(), loadAdminDashboard()]);
    setAdminStatus(`${data.message}. Tx: ${data.txHash}`);
  } catch (e) {
    setAdminStatus(e.message);
  }
};

document.getElementById("refreshRequests").onclick = async () => {
  try {
    if (!adminToken) throw new Error("Login as admin first");
    await Promise.all([loadPendingRequests(), loadAdminDashboard()]);
    setAdminStatus("Requests refreshed");
  } catch (e) {
    setAdminStatus(e.message);
  }
};

document.getElementById("refreshRegisteredVoters").onclick = async () => {
  try {
    if (!adminToken) throw new Error("Login as admin first");
    await Promise.all([loadRegisteredVoters(), loadAdminDashboard()]);
    setAdminStatus("Registered voters refreshed");
  } catch (e) {
    setAdminStatus(e.message);
  }
};

pendingRequestsEl.onclick = async (event) => {
  const btn = event.target.closest("button[data-action]");
  if (!btn) return;

  try {
    if (!adminToken) throw new Error("Login as admin first");
    const action = btn.getAttribute("data-action");
    const registerNumber = btn.getAttribute("data-register");
    if (!registerNumber) throw new Error("Missing register number");

    const endpoint = action === "approve"
      ? `/api/admin/voter-requests/${registerNumber}/approve`
      : `/api/admin/voter-requests/${registerNumber}/reject`;

    const data = await api(endpoint, "POST", {}, adminToken);
    setAdminStatus(data.message);
    await Promise.all([loadPendingRequests(), loadAdminDashboard()]);
  } catch (e) {
    setAdminStatus(e.message);
  }
};

registeredVotersEl.onclick = async (event) => {
  const btn = event.target.closest("button[data-action='remove-approved']");
  if (!btn) return;

  try {
    if (!adminToken) throw new Error("Login as admin first");
    const registerNumber = btn.getAttribute("data-register");
    if (!registerNumber) throw new Error("Missing register number");

    const data = await api(`/api/admin/voters/${registerNumber}`, "DELETE", undefined, adminToken);
    setAdminStatus(data.message);
    await Promise.all([loadRegisteredVoters(), loadAdminDashboard()]);
  } catch (e) {
    setAdminStatus(e.message);
  }
};

async function updateVoting(open) {
  if (!adminToken) throw new Error("Login as admin first");
  const data = await api("/api/admin/voting-status", "POST", { open }, adminToken);
  setAdminStatus(`${data.message}. Tx: ${data.txHash}`);
  await Promise.all([loadAdminDashboard(), loadCandidates()]);
}

document.getElementById("openVoting").onclick = async () => {
  try {
    await updateVoting(true);
  } catch (e) {
    setAdminStatus(e.message);
  }
};

document.getElementById("closeVoting").onclick = async () => {
  try {
    await updateVoting(false);
  } catch (e) {
    setAdminStatus(e.message);
  }
};

document.getElementById("adminRefresh").onclick = async () => {
  try {
    if (!adminToken) throw new Error("Login as admin first");
    await Promise.all([loadAdminDashboard(), loadCandidates(), loadPendingRequests(), loadRegisteredVoters()]);
    setAdminStatus("Dashboard refreshed");
  } catch (e) {
    setAdminStatus(e.message);
  }
};

adminViewButtons.forEach((btn) => {
  btn.onclick = () => {
    const viewName = btn.getAttribute("data-admin-view-btn");
    setAdminView(viewName);
  };
});

(async function init() {
  setAdminLoggedIn(false);
  setAdminView("overview");
  setAdminStatus("Admin login required");
})();
