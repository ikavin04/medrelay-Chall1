# MEDRELAY — Google Cloud Run & Secret Manager Deployment Guide

## 1. Prerequisites
- A Google Cloud project with billing enabled and **Cloud Run API**, **Artifact Registry API**, and **Secret Manager API** enabled (`gcloud services enable run.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com`).
- A provisioned **Neon PostgreSQL** database (or Cloud SQL PostgreSQL) with migrations applied:
  ```bash
  DATABASE_URL="postgresql://user:pass@ep-example.aws.neon.tech/medrelay?sslmode=require" npm run db:migrate
  DATABASE_URL="postgresql://user:pass@ep-example.aws.neon.tech/medrelay?sslmode=require" npm run db:seed
  ```

## 2. Configure Secrets in Google Secret Manager (Never Embed in Image)
Store sensitive configuration in Secret Manager instead of plain environment variables:
```bash
printf '%s' 'postgresql://user:pass@ep-example.aws.neon.tech/medrelay?sslmode=require' | gcloud secrets create medrelay-database-url --data-file=-
openssl rand -hex 32 | gcloud secrets create medrelay-session-secret --data-file=-

# Optional Google Integrations (app uses deterministic fallbacks if omitted)
printf '%s' 'YOUR_GEMINI_API_KEY' | gcloud secrets create medrelay-gemini-key --data-file=-
printf '%s' 'YOUR_GOOGLE_MAPS_API_KEY' | gcloud secrets create medrelay-maps-key --data-file=-
```

Grant the Cloud Run service account `roles/secretmanager.secretAccessor` on those secrets.

## 3. Build & Push Production Container
```bash
gcloud builds submit --tag gcr.io/YOUR_PROJECT_ID/medrelay:latest .
```
Or verify locally with Docker:
```bash
docker build -t medrelay:local .
docker run --rm -p 8080:8080 \
  -e DATABASE_URL="postgresql://..." \
  -e SESSION_SECRET="your_32_char_plus_secret" \
  medrelay:local
```

## 4. Deploy to Google Cloud Run
```bash
gcloud run deploy medrelay \
  --image gcr.io/YOUR_PROJECT_ID/medrelay:latest \
  --region asia-south1 \
  --platform managed \
  --allow-unauthenticated \
  --port 8080 \
  --min-instances 0 \
  --max-instances 5 \
  --memory 512Mi \
  --set-env-vars "NODE_ENV=production,DEFAULT_CURRENCY=INR,ALLOWED_ORIGIN=https://YOUR_CLOUD_RUN_URL" \
  --set-secrets "DATABASE_URL=medrelay-database-url:latest,SESSION_SECRET=medrelay-session-secret:latest,GEMINI_API_KEY=medrelay-gemini-key:latest,GOOGLE_MAPS_API_KEY=medrelay-maps-key:latest"
```

## 5. Readiness & Health Verification
After deployment, verify:
```bash
curl -s https://YOUR_CLOUD_RUN_URL/api/health
```
Expected fields:
- `"status": "healthy"`
- `"ready": true`
- `"seeded": true`
- `"configuration.integrations.database": "configured"`
- `"configuration.integrations.sessionAuth": "configured"`
