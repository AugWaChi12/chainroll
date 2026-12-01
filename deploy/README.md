# ChainRoll production deploy

## 1. Prepare host

```bash
mkdir -p /opt/chainroll && cd /opt/chainroll
git clone <repo> .
cp deploy/.env.example .env
chmod 600 .env
```

## 2. Set secrets (never commit)

```bash
./deploy/set-key.sh POSTGRES_PASSWORD
./deploy/set-key.sh SESSION_SECRET
./deploy/set-key.sh R2_ACCOUNT_ID
./deploy/set-key.sh R2_ACCESS_KEY_ID
./deploy/set-key.sh R2_SECRET_ACCESS_KEY
./deploy/set-key.sh R2_PUBLIC_BASE_URL
./deploy/set-key.sh GEMINI_API_KEY
./deploy/set-key.sh ADMIN_WALLETS
```

## 3. Edit non-secret config in .env

- DOMAIN=chainroll.art
- NEXT_PUBLIC_CHAIN=testnet (switch to mainnet after contract deploy)
- NEXT_PUBLIC_CHAINROLL_ADDRESS= (fill after chain 96 deploy)
- NEXT_PUBLIC_WC_PROJECT_ID, NEXT_PUBLIC_BITKUB_CLIENT_ID, NEXT_PUBLIC_BITKUB_SDK_ID
- R2_PUBLIC_BUCKET, R2_PRIVATE_BUCKET

## 4. Bring up

```bash
docker compose -f deploy/docker-compose.prod.yml --env-file .env up -d
```

## 5. Apply migrations (existing DB)

```bash
./deploy/migrate.sh
```

## 6. Backups (cron)

```bash
crontab deploy/crontab.example
```

## 7. Monitoring

See deploy/monitoring.md
