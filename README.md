# SafeHaven Module

Standalone NestJS module for integrating with the [SafeHaven](https://safehavenmfb.com) API — a Nigerian microfinance bank payment gateway.

## Features

- **OAuth2 Authentication** — Automatic token generation and refresh
- **Transfers** — Name enquiry, single transfers with auto-debit
- **Virtual Accounts** — Create dynamic NGN virtual accounts for payment collection
- **Sub-accounts** — Create and manage user sub-accounts with identity verification (BVN, NIN, vNIN)
- **Identity Verification** — Initiate and validate BVN/NIN verification
- **Account Management** — Create settlement accounts, list sub-accounts
- **Webhook Handler** — Process SafeHaven webhooks for transfers, inflows, and virtual account payments
- **OTC Subaccount Inflow** — Auto-settle OTC trades when funds arrive in user sub-accounts

## Endpoints

| Method | Path | Description |
|--------|------|-------------|
| POST | `/safehaven/sub-account` | Create sub-account |
| GET | `/safehaven/banks` | List supported banks |
| POST | `/safehaven/name-enquiry` | Resolve bank account name |
| POST | `/safehaven/transfer` | Initiate funds transfer |
| POST | `/safehaven/virtual-account` | Create dynamic virtual account |
| POST | `/safehaven/account` | Create settlement account |
| POST | `/safehaven/verify-identity` | Initiate identity verification |
| POST | `/safehaven/validate-identity` | Validate OTP verification |
| GET | `/safehaven/transfers` | Get transfer history |
| GET | `/safehaven/accounts` | Get sub-accounts |

## Environment Variables

| Variable | Description |
|----------|-------------|
| `SAFEHAVEN_BASE_URL` | SafeHaven API base URL |
| `SAFEHAVEN_CLIENT_ID` | OAuth2 client ID |
| `SAFEHAVEN_IBS_CLIENT_ID` | IBS client ID for request headers |
| `SAFEHAVEN_DEBIT_ACCOUNT_NUMBER` | Default debit account for transfers |
| `SAFEHAVEN_BANK_CODE` | Default bank code for settlements |

## Dependencies

- `@nestjs/common`, `@nestjs/axios`, `@nestjs/config`, `@nestjs/jwt`
- `@nestjs/swagger`, `class-validator`, `class-transformer`
- `rxjs`
