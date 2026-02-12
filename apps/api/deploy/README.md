# API Production Deployment

This project ships as a monorepo. The API runtime reads `process.env` values directly.

## 1) Build a production image

From repo root:

`docker build -f apps/api/Dockerfile -t autostock-api:latest .`

## 2) Required environment variables

Set these in your host platform (Render/Railway/Fly/Kubernetes):

- `NODE_ENV=production`
- `PORT=3000`
- `JWT_SECRET=<strong-random-secret>`
- `DB_HOST=<postgres-host>`
- `DB_PORT=5432`
- `DB_USER=<postgres-user>`
- `DB_PASSWORD=<postgres-password>`
- `DB_NAME=<postgres-db-name>`

Template: `apps/api/.env.production.example`

## 3) Start command

Container default command:

`node apps/api/dist/main.js`

## 4) Health and smoke checks

- `POST /auth/register/owner`
- `POST /auth/login`
- `POST /sync` with bearer token

## 5) Platform notes

- Railway/Render/Fly: deploy from Git repo using Dockerfile path `apps/api/Dockerfile` and context `.`
- Ensure platform exposes internal `PORT` to public service port.
- Use managed PostgreSQL with automated backups.
