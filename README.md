# SafeBallot (Mini Project)

Secure college election demo using:
- Register Number as unique voter ID
- OTP verification (email/SMS or console fallback)
- Blockchain vote storage on Ganache
- Server-submitted blockchain transactions after OTP verification (Easy Mode)
- Smart contract checks for duplicate vote prevention

## Architecture

1. User enters register number.
2. Backend sends OTP to registered email/SMS (or logs OTP in dev mode).
3. After OTP verification, backend issues a short-lived signed permit.
4. Backend submits the vote transaction to smart contract.
5. Contract verifies permit signer and marks that hashed register number as voted.
6. Vote count is updated on-chain.

Register number is never written on-chain in plaintext. A deterministic `registerHash` is used instead.

## Prerequisites

- Node.js 16+
- Ganache running at `http://127.0.0.1:7545`

## Setup

1. Install dependencies:

```bash
npm install
```

2. Create `.env`:

```bash
copy .env.example .env
```

3. Update `.env` values:
- `AUTHORITY_PRIVATE_KEY`: private key of one Ganache account
- `JWT_SECRET`: any long random string
- keep `GANACHE_RPC_URL=http://127.0.0.1:7545`

4. Compile contract:

```bash
npm run compile
```

5. Deploy contract:

```bash
npm run deploy
```

Copy deployed contract address.

6. Set contract addresses:
- in `.env`: `CONTRACT_ADDRESS=<deployed_address>`
- in `client/config.js`: `contractAddress: "<deployed_address>"`

7. Start server:

```bash
npm run server
```

8. Open apps:
- User app: `http://localhost:3000`
- Admin app: `http://localhost:3000/admin`

Optional private-link gate:
- Set `ACCESS_KEY` in `.env`
- Open with:
  - User app: `http://localhost:3000/?k=YOUR_KEY`
  - Admin app: `http://localhost:3000/admin?k=YOUR_KEY`

9. Admin setup flow (admin page):
- Login in `Admin Panel`
- Add/remove candidates (only while voting is closed)
- Import voters in bulk using CSV paste
- Review and approve/reject self-registration requests
- Open voting after candidate setup

## Demo Voters

Use sample voters in `server/data/voters.json`:
- `23CSE001`
- `23CSE002`
- `23CSE003`

Without SMTP/Twilio setup, OTP is printed in backend console and returned as `devOtp` for testing.

Bulk voter CSV format in Admin page:
`registerNumber,name,email,mobile`

Self-registration approval flow:
- User page has `Not Registered?` request form
- Requests go to `server/data/pending-voters.json`
- Admin approves/rejects from `Pending Registration Requests`

## Security Notes

- This is a mini-project demo, not production-ready.
- Improve with HTTPS, database-backed OTP/session storage, rate limiting, audit logging, stronger key management, and formal smart-contract testing.
- For stronger anonymity, separate authentication authority from election authority and use blind-signature or zero-knowledge schemes.

## Notes After Recent Update

- Voting starts as `CLOSED` by default after deployment.
- Admin can manage candidates from the admin panel.
- Voting can be opened only when at least 2 active candidates exist.

## Admin Credentials

Set these in `.env`:

```env
ADMIN_USERNAME=admin
ADMIN_PASSWORD=admin123
```

