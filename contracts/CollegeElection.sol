// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

contract CollegeElection {
    struct Candidate {
        uint256 id;
        string name;
        uint256 voteCount;
        bool exists;
    }

    uint256 public candidateCount;
    uint256 public activeCandidateCount;
    address public owner;
    address public permitSigner;
    bool public votingOpen;

    mapping(uint256 => Candidate) public candidates;
    mapping(bytes32 => bool) public registerVoted;
    mapping(bytes32 => bool) public usedPermit;

    event VoteCast(bytes32 indexed registerHash, uint256 indexed candidateId, address indexed voter);
    event VotingStatusChanged(bool votingOpen);
    event PermitSignerChanged(address indexed newSigner);
    event CandidateAdded(uint256 indexed candidateId, string name);
    event CandidateRemoved(uint256 indexed candidateId);

    modifier onlyOwner() {
        require(msg.sender == owner, "only owner");
        _;
    }

    constructor(address _permitSigner, string[] memory candidateNames) {
        require(_permitSigner != address(0), "invalid permit signer");
        require(candidateNames.length > 1, "add at least two candidates");

        owner = msg.sender;
        permitSigner = _permitSigner;
        votingOpen = false;

        for (uint256 i = 0; i < candidateNames.length; i++) {
            uint256 candidateId = i + 1;
            candidates[candidateId] = Candidate({
                id: candidateId,
                name: candidateNames[i],
                voteCount: 0,
                exists: true
            });
        }
        candidateCount = candidateNames.length;
        activeCandidateCount = candidateNames.length;
    }

    function buildPermitDigest(
        address voter,
        bytes32 registerHash,
        uint256 nonce,
        uint256 expiry
    ) public view returns (bytes32) {
        return keccak256(abi.encodePacked(block.chainid, address(this), voter, registerHash, nonce, expiry));
    }

    function vote(
        uint256 candidateId,
        bytes32 registerHash,
        uint256 nonce,
        uint256 expiry,
        bytes calldata signature
    ) external {
        require(votingOpen, "voting closed");
        require(block.timestamp <= expiry, "permit expired");
        require(candidates[candidateId].exists, "invalid candidate");
        require(!registerVoted[registerHash], "register already voted");

        bytes32 digest = buildPermitDigest(msg.sender, registerHash, nonce, expiry);
        require(!usedPermit[digest], "permit already used");

        bytes32 ethSigned = toEthSignedMessageHash(digest);
        address recovered = recoverSigner(ethSigned, signature);
        require(recovered == permitSigner, "invalid permit signer");

        usedPermit[digest] = true;
        registerVoted[registerHash] = true;
        candidates[candidateId].voteCount += 1;

        emit VoteCast(registerHash, candidateId, msg.sender);
    }

    function hasRegisterVoted(bytes32 registerHash) external view returns (bool) {
        return registerVoted[registerHash];
    }

    function setVotingOpen(bool _open) external onlyOwner {
        if (_open) {
            require(activeCandidateCount >= 2, "need at least two active candidates");
        }
        votingOpen = _open;
        emit VotingStatusChanged(_open);
    }

    function setPermitSigner(address _newSigner) external onlyOwner {
        require(_newSigner != address(0), "invalid signer");
        permitSigner = _newSigner;
        emit PermitSignerChanged(_newSigner);
    }

    function getResults() external view returns (Candidate[] memory) {
        Candidate[] memory result = new Candidate[](activeCandidateCount);
        uint256 idx = 0;
        for (uint256 i = 1; i <= candidateCount; i++) {
            if (candidates[i].exists) {
                result[idx] = candidates[i];
                idx += 1;
            }
        }
        return result;
    }

    function addCandidate(string calldata name) external onlyOwner {
        require(!votingOpen, "cannot add while voting open");
        require(bytes(name).length > 0, "name required");

        candidateCount += 1;
        uint256 candidateId = candidateCount;
        candidates[candidateId] = Candidate({
            id: candidateId,
            name: name,
            voteCount: 0,
            exists: true
        });
        activeCandidateCount += 1;
        emit CandidateAdded(candidateId, name);
    }

    function removeCandidate(uint256 candidateId) external onlyOwner {
        require(!votingOpen, "cannot remove while voting open");
        require(candidates[candidateId].exists, "candidate not active");
        require(activeCandidateCount > 2, "must keep at least two candidates");
        require(candidates[candidateId].voteCount == 0, "cannot remove candidate with votes");

        candidates[candidateId].exists = false;
        activeCandidateCount -= 1;
        emit CandidateRemoved(candidateId);
    }

    function toEthSignedMessageHash(bytes32 hash) internal pure returns (bytes32) {
        return keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", hash));
    }

    function recoverSigner(bytes32 digest, bytes memory sig) internal pure returns (address) {
        require(sig.length == 65, "invalid signature length");

        bytes32 r;
        bytes32 s;
        uint8 v;

        assembly {
            r := mload(add(sig, 32))
            s := mload(add(sig, 64))
            v := byte(0, mload(add(sig, 96)))
        }

        if (v < 27) {
            v += 27;
        }
        require(v == 27 || v == 28, "invalid v");

        address signer = ecrecover(digest, v, r, s);
        require(signer != address(0), "invalid signer");
        return signer;
    }
}
